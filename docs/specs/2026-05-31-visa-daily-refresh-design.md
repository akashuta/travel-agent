# Design: TBA-39 — Daily Visa-Rules Refresh Agent (Wikipedia + low-cost LLM)

**Date:** 2026-05-31
**Status:** Approved 2026-05-31 — proceeding to implementation plan
**Branch / worktree:** `worktree-tba-39-visa-daily-refresh`

## Problem

`checkVisa()` (in `src/integrations/sherpa.ts`, a local SQLite reader — the Sherpa HTTP
client and static JSON fallback were removed in TBA-35) reads exclusively from the
`visa_rules` / `transit_rules` tables. In the live DB (`data/travel.sqlite`) those tables —
and `country_meta` — have **zero rows**. On a missing row `checkVisa()` returns
`missingOutcome` (`requirement: 'visa_required', confidence: 'unknown'`), which makes
`runVisaStep` (`src/agents/compliance/check.ts`) escalate **every** booking to the
coordinator. That is the user-reported "nothing works".

The cause is **not** missing code. A complete, tested Wikipedia ingestion pipeline already
exists (`src/services/visa-ingest/` + CLI `pnpm visa:refresh`). It is simply (a) never
scheduled, (b) never run with `--apply` against the live DB, and (c) two helpers needed for
complete data — `seedCountryMeta()` and `expandGroupRules()` — have no production caller.

## Goal

Make the existing pipeline run **daily and unattended**, on a **low-cost model**, with
**incremental** page processing to control LLM cost, and wire the missing bootstrap +
monitoring. Reuse the existing ingestion/normalize/upsert/diff machinery; do **not** rebuild
the parser.

## Decisions (confirmed with user)

1. **Approach:** reuse `runIngestion`/`runRefresh`, add a daily BullMQ job. No new parser.
2. **Write policy:** auto-`apply` to the live DB + post the diff to `VISA_REFRESH_NOTIFY_CHANNEL`.
   Human-verified rows (`verified_by_human=1`) are already protected by `write.ts`.
3. **Model + cost:** low-cost model (`claude-haiku-4-5`) via a new env var, plus **incremental
   skip** of unchanged Wikipedia pages (conditional GET + content hash) so daily runs make
   near-zero LLM calls when nothing changed.
4. **Passport coverage:** the canonical HR list of **18 employee nationalities** (88 people)
   — this **replaces** the current `PASSPORT_DEMONYMS` default (the previous PT/ES/FR/NO/TR/PL
   entries are dropped; no employees hold those passports):

   | ISO | Country | Demonym (Wikipedia slug — verify) | Headcount |
   |-----|---------|-----------------------------------|-----------|
   | RU | Russia | Russian | 47 |
   | MX | Mexico | Mexican | 10 |
   | BY | Belarus | Belarusian | 5 |
   | US | United States | American | 3 |
   | CO | Colombia | Colombian | 3 |
   | RO | Romania | Romanian | 2 |
   | AR | Argentina | Argentine | 2 |
   | MA | Morocco | Moroccan | 2 |
   | EC | Ecuador | Ecuadorian | 2 |
   | BR | Brazil | Brazilian | 2 |
   | UA | Ukraine | Ukrainian | 2 |
   | AM | Armenia | Armenian | 2 |
   | BG | Bulgaria | Bulgarian | 1 |
   | NG | Nigeria | Nigerian | 1 |
   | CA | Canada | Canadian | 1 |
   | DE | Germany | German | 1 |
   | RS | Serbia | Serbian | 1 |
   | VE | Venezuela | Venezuelan | 1 |

5. **Schedule:** daily at `0 4 * * *` (cron) with `tz: 'UTC'`. **Cold first run** auto-`apply`s
   directly to the live DB (only populates; never harmful).

## Scope guards (out of scope)

- **`transit_rules`** ingestion — the Wikipedia pipeline produces only `visa_rules`; transit
  data stays manual. Compliance already passes an empty transit list. Not touched.
- **Cities in the visa table** — destination granularity is country-ISO2 by design;
  `resolveDestinationCountry()` already maps city/IATA → country. No schema change there.
- **Visa disclaimer copy** (`src/config/visa-disclaimer.ts`) — pending HR/legal sign-off;
  orthogonal to ingestion. Not touched.
- No change to `checkVisa()` / state machine (no booking-status transitions involved).

## Architecture

Producer (existing, extended): `src/services/visa-ingest/` → `runIngestion` → per-passport
`fetch → extract → normalize(LLM) → write(upsert)`. Reused by both the CLI and the new job.

New daily trigger: a BullMQ repeatable job (mirrors the only existing recurring job,
`sheet-sync`) whose handler calls `runRefresh({ apply: true, notify: true, model: <haiku> })`
and then `expandGroupRules`.

```
scheduler.ts (upsertVisaRefresh, cron)
   └─> queue 'visa-refresh'  ──> worker ──> makeVisaRefreshHandler
                                                 ├─ new Anthropic({ ANTHROPIC_API_KEY })
                                                 ├─ runRefresh({ apply, notify, llmModel })  [incremental]
                                                 └─ expandGroupRules(deps)                   [intra-bloc backfill]
boot (src/index.ts)
   └─ after runMigrations: seedCountryMeta(db)   [idempotent]
```

### Incremental processing (the main cost lever)

New table `visa_ingest_pages` records, per passport, the last-seen page fingerprint:

```sql
-- migration src/db/migrations/0005_visa_ingest_pages.sql
CREATE TABLE visa_ingest_pages (
  passport_iso2  TEXT PRIMARY KEY CHECK (length(passport_iso2) = 2),
  source_url     TEXT NOT NULL,
  etag           TEXT,
  content_hash   TEXT NOT NULL,
  last_run_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
```

Per-passport flow in `processPassport`:
1. Conditional GET with `If-None-Match: <stored etag>`. HTTP `304` ⇒ page unchanged.
2. Otherwise compute a hash of the **extracted wikitable** (not the whole page — Wikipedia
   mutates unrelated markup constantly). Equal to stored `content_hash` ⇒ unchanged.
3. **Unchanged** ⇒ skip normalize + write (zero LLM calls); bump `last_verified_at` for that
   passport's `source='wikipedia'` rows via a cheap SQL touch (reflects "re-checked today,
   still valid"); refresh `visa_ingest_pages.last_run_at` (and `etag` on a 200).
4. **Changed** ⇒ normalize + write as today; upsert `visa_ingest_pages` with new etag + hash.

First run on an empty DB normalizes everything once (thousands of Haiku calls); subsequent
days are near-free unless a page actually changed.

### Bootstrap

- `seedCountryMeta(db)` at boot (idempotent `INSERT OR IGNORE`) so `country_meta` is populated.
- `expandGroupRules` runs **after** Wikipedia upsert in the daily job: it backfills intra-bloc
  `visa_free` pairs (Schengen/EU/EAEU/ECOWAS/Mercosur/GCC/ASEAN) only where Wikipedia left a
  gap (it skips existing non-group and human-verified rows).
- `PASSPORT_DEMONYMS` in `src/cli/visa-refresh/passports.ts` is **replaced** by the 18
  canonical nationalities in the Decisions table; keep `REQUIRED_PASSPORT_COUNTRIES` in
  `tests/db/country-meta.test.ts` in sync. Each demonym slug must be verified against the live
  Wikipedia URL (`Visa_requirements_for_<Demonym>_citizens`) as the first implementation task —
  a wrong slug 404s and silently yields no rows for that passport. `AR → Argentine` (not
  "Argentinian") is the most error-prone; the rest are standard.

### Monitoring (unattended job)

After a run, post a warning to `VISA_REFRESH_NOTIFY_CHANNEL` when a passport page extracted
**0 rows** (likely a Wikipedia layout change) or when `rowsQuarantined` exceeds a threshold.
`IngestCounts` already exposes these counters.

## Files to create / modify

All files ≤200 LOC, FP-only, no inline comments, exact-version deps.

**Create**
- `src/db/migrations/0005_visa_ingest_pages.sql` — page-fingerprint table.
- `src/db/visa-ingest-pages.ts` — `getIngestPage` / `upsertIngestPage` / `touchPassportRules`.
- `src/jobs/handlers/visa-refresh.ts` — `makeVisaRefreshHandler` (Anthropic client from env,
  `runRefresh({apply:true, notify:true, llmModel})`, then `expandGroupRules`, then monitoring).
- Tests: `tests/services/visa-ingest/incremental.test.ts`,
  `tests/db/visa-ingest-pages.test.ts`, `tests/jobs/handlers/visa-refresh.test.ts`,
  `tests/jobs/scheduler.visa.test.ts` (mirror existing job tests).

**Modify**
- `src/config/env.ts` — add `VISA_INGEST_MODEL` (default `'claude-haiku-4-5'`) and
  `VISA_REFRESH_CRON` (default `'0 4 * * *'`), reusing existing zod helpers. The scheduler
  pins `tz: 'UTC'` so the cron is UTC regardless of host timezone.
- `src/services/visa-ingest/fetch.ts` — conditional GET (`If-None-Match`), return
  `{ rows, etag, contentHash, notModified }`.
- `src/services/visa-ingest/index.ts` — incremental skip logic in `processPassport`; thread
  `llmModel`; surface per-passport `rowsExtracted` for monitoring.
- `src/jobs/queue-names.ts` — add `visaRefresh: 'visa-refresh'` to `QUEUE` + `ALL_MAIN_QUEUES`.
- `src/jobs/handlers/index.ts` — register `makeVisaRefreshHandler` in `HANDLER_FACTORIES`.
- `src/jobs/scheduler.ts` — add `upsertVisaRefresh(queues, env)` after `upsertSheetSync`,
  using `upsertJobScheduler('visa-refresh', { pattern: env.VISA_REFRESH_CRON, tz: 'UTC' }, …)`.
- `src/jobs/options.ts` — `visaRefreshJobOptions` if backoff/retention differs from default.
- `src/index.ts` — call `seedCountryMeta(db)` after `runMigrations(db)`.
- `src/cli/visa-refresh/passports.ts` + `tests/db/country-meta.test.ts` — extend to 24 passports.
- `src/cli/visa-refresh.ts` — pass `llmModel: env.VISA_INGEST_MODEL` so the manual CLI also
  uses the cheap model (keeps CLI and job consistent).
- `src/cli/visa-refresh/snapshot.ts` — `cloneToScratch` must also copy `visa_ingest_pages`
  so manual dry-runs stay incremental (otherwise a dry-run re-normalizes every row).
- `.env.example` — document the two new vars.

## Key data shapes (existing, unchanged)

- `visa_rules` PK `(passport_country, destination_country)`, both ISO-2; `requirement ∈
  {visa_free, visa_on_arrival, e_visa, visa_required, no_entry}`; `source`, `verified_by_human`.
- `IngestionDeps { db, logger, now, fetchImpl, llmClient, userAgent, sleepMs?, quarantineDir?,
  llmModel? }` — `llmModel` is the existing hook for the cheap model.
- `IngestCounts { passportsProcessed, rowsInserted, rowsChanged, rowsUnchanged,
  rowsSkippedHumanVerified, rowsQuarantined, durationMs }` — extend with per-passport
  `rowsExtracted` / `pagesSkipped` for monitoring.

## Testing (TDD)

- env parsing of `VISA_INGEST_MODEL` / `VISA_REFRESH_CRON` (defaults + overrides).
- `visa-ingest-pages` helpers: round-trip, touch only `source='wikipedia'` rows.
- incremental: `304` ⇒ 0 LLM calls + `last_verified_at` bumped; equal hash ⇒ 0 LLM calls;
  changed hash ⇒ normalize runs; verified-human rows never touched.
- handler: builds client, calls `runRefresh` with `apply+notify+llmModel`, then
  `expandGroupRules`; emits monitoring alert on 0 extracted rows / high quarantine.
- scheduler registration mirrors `scheduler.redis.test.ts` (skips cleanly without Redis).
- Run `secrets-and-pii-auditor` before PR (touches integrations + external Wikipedia content).
- `state-machine-reviewer` not required (no booking-status changes).
- Run `gitnexus_impact` on each modified symbol before editing; warn on HIGH/CRITICAL.

## Risks

- **Cost on first run / on coverage growth:** one LLM call per changed destination row per
  passport. Mitigated by incremental skip + Haiku; first cold run is a one-time cost.
- **Brittle regex extractor:** a Wikipedia layout change can yield 0 rows silently → monitoring
  alert covers it.
- **Cron is a new convention** (repo only used `{every: ms}`); chosen for true daily-at-time
  semantics, supported by BullMQ `upsertJobScheduler`. Timezone = server TZ (note in `.env`).
- **Passport demonym slugs** must be verified against real Wikipedia URLs before relying on a
  passport (a wrong slug 404s → silent zero rows). `AR → Argentine` is the most error-prone.

## Resolved at review (2026-05-31)

1. Passport list: the **18 canonical HR nationalities** in the Decisions table (replaces the
   default `PASSPORT_DEMONYMS`).
2. Schedule: **`0 4 * * *`, `tz: 'UTC'`**.
3. Cold first run: **auto-`apply`** directly to the live DB.
