# Visa Rules & Daily Refresh — Agent Guide (TBA-39)

> Audience: engineers and LLM coding agents working on the travel-booking agent.
> This documents the **visa requirements subsystem** as it exists after TBA-39, how the
> **daily refresh** works, the invariants you must not break, and the **future work** that is
> deliberately out of scope today. Read this before touching anything under
> `src/services/visa-ingest/`, `src/cli/visa-refresh*`, `src/db/visa-*`, `src/integrations/sherpa.ts`,
> or the visa job in `src/jobs/`.

## Why this exists

`checkVisa()` (in `src/integrations/sherpa.ts` — despite the name, a **local SQLite reader**, not
an external API; the Sherpa HTTP client and static JSON fallback were removed in TBA-35) reads
**only** from the SQLite `visa_rules` / `transit_rules` tables. If `visa_rules` is empty,
`checkVisa()` returns `missingOutcome` (`requirement: 'visa_required', confidence: 'unknown'`),
which makes the compliance agent (`src/agents/compliance/check.ts → runVisaStep`) escalate
**every** booking to the coordinator. So the table **must** be populated and kept fresh.

TBA-39 makes that happen automatically: it schedules the **already-existing** Wikipedia
ingestion pipeline as a daily, unattended, low-cost job.

## Data model (SQLite, migrations `0004` + `0005`)

| Table | Key | Purpose |
|---|---|---|
| `country_meta` | `iso2` | ISO-3166 name/region lookup. Seeded at boot (`seedCountryMeta`). |
| `visa_rules` | `(passport_country, destination_country)` | Visa requirement per passport×destination. Both ISO-2. `requirement ∈ {visa_free, visa_on_arrival, e_visa, visa_required, no_entry}`. |
| `transit_rules` | `(passport_country, transit_country)` | Transit-visa rules. **Schema + read path exist; no automated ingestion yet** — see Future Work. |
| `visa_ingest_pages` | `passport_iso2` | Per-passport Wikipedia fetch fingerprint (`etag`, `content_hash`, `last_run_at`) used for incremental skipping. New in TBA-39. |

**Provenance (`source` column on `visa_rules`)** — precedence matters:
- `wikipedia` — automated ingest (`verified_by_human = 0`).
- `group_rule:<bloc>` — intra-bloc `visa_free` backfill from `src/config/visa-groups.yaml` (Schengen/EU/EAEU/ECOWAS/Mercosur/GCC/ASEAN).
- `manual:<slackUserId>` — human verification (`verified_by_human = 1`), set via the verify flow.

**Invariant — never overwrite human-verified rows.** `verified_by_human = 1` rows are skipped by
`writeRows` (ingest), `touchPassportRules` (only touches `source='wikipedia'`), `expandGroupRules`,
and the refresh diff. Any new write path MUST preserve this.

## The pipeline (producer)

`src/services/visa-ingest/` — unchanged in spirit, extended for incrementality:
1. `fetch.ts` — GET `https://en.wikipedia.org/wiki/Visa_requirements_for_<Demonym>_citizens`
   with a `User-Agent`, 1s rate-limit sleep. **Conditional GET** via stored `ETag`
   (`If-None-Match`); returns `{ rows, sourceUrl, etag, contentHash, notModified }` where
   `contentHash = sha256(JSON.stringify(extractedRows))`.
2. `extract.ts` — regex wikitable parser (no DOM lib). First table whose header has
   `country` + `visa`; caps 250 rows.
3. `normalize.ts` + `src/integrations/llm/intents/visa-rule.ts` — **one Anthropic tool-call per
   row**, `temperature 0`, forced tool `visa_rule`, strict `normalizedRowSchema`. **All external
   content is sanitized (`sanitizeText`) and XML/CDATA-wrapped (`wrapForLlm`) before the LLM
   call** — this is a hard PII/injection rule; do not bypass it.
4. `write.ts → upsertVisaRuleAutomated` — transactional upsert, `source='wikipedia'`,
   `verified_by_human=0`, skips human rows.
5. `quarantine.ts` — rows the LLM can't map go to `data/quarantine/visa-rules-<runId>.jsonl`.
6. `expand-group-rules.ts` — `expandGroupRules` backfills intra-bloc `visa_free` pairs **only
   where Wikipedia left a gap** (skips existing non-group and human rows).

## The daily job (TBA-39, the new part)

- **Schedule:** BullMQ repeatable job `visa-refresh`, cron `VISA_REFRESH_CRON` (default
  `0 4 * * *`) with `tz: 'UTC'`, registered in `src/jobs/scheduler.ts` (`upsertVisaRefresh`),
  mirroring `sheet-sync`. Gated by `WORKERS_ENABLED` + `REDIS_URL`.
- **Handler:** `src/jobs/handlers/visa-refresh.ts → makeVisaRefreshHandler`. It calls the
  existing `runRefresh({ apply: true, notify: true, llmModel })` (writes live DB, posts a diff
  card to Slack), then `expandGroupRules`.
- **Low-cost model:** `VISA_INGEST_MODEL` (default `claude-haiku-4-5`) is threaded
  CLI/handler → `runIngestion` deps → `buildNormalizeRows(client, model)` → the LLM call. The
  default `DEFAULT_MODEL` (Sonnet) is **not** used for ingestion.
- **Incremental (cost control):** per passport, if the page is unchanged (`304` or equal
  `content_hash`) the job makes **zero LLM calls** and only bumps `last_verified_at` for that
  passport's `wikipedia` rows. First-ever run (empty `visa_ingest_pages`) is a full ingest.
- **Resilience:** each passport runs in `safeProcess` (try/catch). One passport's failure
  (bad demonym 404, transient 5xx) logs `visa_ingest.passport_failed` and is recorded in
  `failedPassports` — it does **not** abort the run. `visaRefreshJobOptions` uses `attempts: 1`
  (no retry-storm of thousands of LLM calls; the job self-heals next day).
- **Monitoring (fail loud):** a Slack alert goes to `VISA_REFRESH_NOTIFY_CHANNEL` when
  `failedPassports`/`zeroRowPassports` is non-empty or `rowsQuarantined ≥ 25` (`shouldAlert`),
  and a distinct `:rotating_light:` alert when the run hard-fails (`runRefresh` threw → report
  is null). `IngestCounts` carries `pagesSkipped`, `zeroRowPassports`, `failedPassports`.

### Manual operation

```bash
pnpm visa:refresh                 # dry-run on an in-memory clone, prints a diff
pnpm visa:refresh --apply         # writes the live DB (cold-start / one-off)
pnpm visa:refresh --apply --notify --passports=UA,DE   # subset, with Slack diff
pnpm visa:verify                  # post unverified rows for human sign-off (Slack)
```

## Passport coverage

The team's **18 HR nationalities** live in `src/cli/visa-refresh/passports.ts`
(`PASSPORT_DEMONYMS`): `RU, MX, BY, US, CO, RO, AR, MA, EC, BR, UA, AM, BG, NG, CA, DE, RS, VE`.
`DEFAULT_PASSPORT_ISO2` derives from its keys.

**To add a passport:** add `ISO2: 'Demonym'` to `PASSPORT_DEMONYMS`, keep
`REQUIRED_PASSPORT_COUNTRIES` in `tests/db/country-meta.test.ts` in sync, and **verify the
Wikipedia page title** `Visa_requirements_for_<Demonym>_citizens` actually resolves (a wrong
demonym 404s and that passport silently yields no rows — e.g. it is `Argentine`, not
"Argentinian"). The destination side is whatever each passport's Wikipedia page lists.

## Environment variables

| Var | Default | Role |
|---|---|---|
| `VISA_INGEST_MODEL` | `claude-haiku-4-5` | Low-cost model for row normalization. |
| `VISA_REFRESH_CRON` | `0 4 * * *` | Daily job cron (UTC). |
| `VISA_REFRESH_NOTIFY_CHANNEL` | (unset) | Slack channel for the diff card + alerts. If unset, notify is skipped. |
| `WORKERS_ENABLED` | `true` | Gates the whole scheduler (incl. this job). |
| `REDIS_URL`, `DB_PATH`, `ANTHROPIC_API_KEY` | — | Required infra/secrets. |

## Invariants for agents (do not break)

1. **No passport data beyond ISO-2 country code.** Tables store only 2-char codes. No passport
   numbers, MRZ, DOB, names.
2. **No payment-card data anywhere.**
3. **External Wikipedia content is untrusted** — sanitize + XML-wrap before any LLM call
   (`src/integrations/llm/intents/visa-rule.ts`). Never log raw HTML or secrets; pino redaction
   covers `ANTHROPIC_API_KEY`.
4. **Human-verified rows are immutable to automation** (see provenance above).
5. **Booking-status changes still go through `src/services/state-machine.ts`** — visa writes do
   not touch booking status, so direct SQL on `visa_rules` is fine, but `checkVisa` results feed
   `runVisaStep`, which DOES transition bookings via the state machine.
6. **Adding a BullMQ queue** requires three coordinated edits: `QUEUE` + `ALL_MAIN_QUEUES`
   (`src/jobs/queue-names.ts`) and `HANDLER_FACTORIES` (`src/jobs/handlers/index.ts`). Tests
   `tests/jobs/queue-names.test.ts` and `tests/jobs/scheduler.redis.test.ts` assert queue counts —
   update them too.

## Key files

| Path | Role |
|---|---|
| `src/jobs/handlers/visa-refresh.ts` | Daily job handler (`visaRefreshRunDeps`, `shouldAlert`, `alertBlocks`, `failureBlocks`, `makeVisaRefreshHandler`). |
| `src/jobs/scheduler.ts` | `upsertVisaRefresh` cron registration + `slackPost` wiring. |
| `src/services/visa-ingest/{fetch,extract,normalize,write,index,expand-group-rules,quarantine}.ts` | The ingestion pipeline. |
| `src/db/visa-ingest-pages.ts` + `migrations/0005_visa_ingest_pages.sql` | Incremental fingerprint store + `touchPassportRules`. |
| `src/db/visa-rules.ts`, `visa-rules-ingest.ts`, `country-meta.ts` | Queries, upsert, seed. |
| `src/cli/visa-refresh*.ts` | `pnpm visa:refresh` (refresh) and `pnpm visa:verify` (human sign-off). |
| `src/integrations/sherpa.ts` | `checkVisa` consumer (local SQLite reader). |
| `src/config/visa-groups.yaml` | Regional-bloc definitions for `expandGroupRules`. |
| `docs/specs/2026-05-31-visa-daily-refresh-design.md`, `docs/plans/tba-39-visa-daily-refresh.md` | Design + step-by-step plan. |

## Seed snapshot & restore (avoid re-ingesting)

A full ingest is ~95 min and costs LLM calls, so a populated snapshot is kept as a
backup (gitignored binary, not committed). 2026-05-31 snapshot:
`/Users/izual/travel-agent/data/visa-rules-seed-2026-05-31.sqlite` — 18 passports,
`visa_rules` = 3153 Wikipedia + 1212 intra-bloc group rows, `country_meta` = 247,
`visa_ingest_pages` = 18 (Canada/CA pending — its Wikipedia table didn't match the
extractor). It is a complete, migrated, drop-in DB.

To restore (skip re-ingestion): copy the snapshot over the target `DB_PATH`, e.g.
`cp data/visa-rules-seed-<date>.sqlite "$DB_PATH"`. Because `visa_ingest_pages` is
included, the next scheduled/CLI refresh will incrementally skip unchanged pages and
only re-normalize what actually changed on Wikipedia. To produce a fresh snapshot
after a run: `sqlite3`-style `VACUUM INTO '<dest>.sqlite'` against the live DB (clean
single-file, WAL-safe).

## Future work (intentionally NOT in TBA-39)

These are out of scope today and left for a later iteration. If you pick one up, write a spec
first and respect the invariants above.

1. **Transit-rule ingestion.** `transit_rules` has a schema, a read path (`sherpa.ts
   getTransitRule`), diff support, and CRUD helpers — but **nothing populates it from
   Wikipedia**. The Wikipedia pipeline produces only `visa_rules`. Also, the compliance agent
   currently calls `checkVisa(passport, destination, [])` with an **empty** transit list, so
   transit promotion is effectively dead in the booking flow. A future feature would: (a) add a
   transit data source + ingestion (Wikipedia "transit visa" sections are inconsistent — may
   need a different source or curated data), and (b) make the compliance agent pass real transit
   countries derived from the chosen itinerary's layovers.

2. **City-level granularity in the visa table.** The visa model is strictly **country-level**
   (`destination_country` ISO-2). City/airport input is resolved to a country at query time via
   `resolveDestinationCountry` → `airport-resolver` (≈66 countries today). A future feature could
   add city/port-of-entry nuances (e.g. visa-on-arrival only at specific airports, or
   region-specific rules). This would mean schema changes (a city/port dimension), a richer
   data source, and updates to `checkVisa`/compliance. Until then, improving match reliability is
   about expanding `AIRPORT_CATALOGUE` coverage, **not** the visa table.

3. **Row-level incremental caching.** Skipping is currently **page-level**: a changed Wikipedia
   page re-normalizes **all** of that page's rows (one LLM call each), not just the changed rows.
   A per-row hash cache would cut cost further. Acceptable today because Wikipedia visa pages
   change rarely and Haiku is cheap; revisit if cost telemetry says otherwise.

4. **Disclaimer copy** (`src/config/visa-disclaimer.ts`) is bilingual but marked **pending
   HR/legal sign-off** — must not ship employee-facing visa text without an approved revision.

5. **Verify-button wiring.** `registerVisaActionHandlers` (Slack Verify/Wrong buttons that call
   `markVisaRuleVerified`) had no observed call site in the running app at the time of TBA-39 —
   confirm it is wired before relying on coordinator one-click verification.
