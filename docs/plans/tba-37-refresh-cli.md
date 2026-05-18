# Plan: TBA-37 — Ad-hoc Refresh CLI

## Goal

Ship `pnpm visa:refresh`: a tiny CLI that re-runs the TBA-33 ingestion pipeline, computes an in-memory diff against the live `visa_rules` and `transit_rules` tables, prints `add / change / remove` per passport country to stdout, and optionally posts the same summary to Slack. Default is dry-run. `--apply` writes; rows with `verified_by_human = 1` are never overwritten (already enforced by `writeRows`). No scheduler, no shadow table, no async approval flow.

Satisfies all six AC bullets under TBA-37 in `docs/specs/2026-05-18-visa-rules-dataset.md` lines 268–280.

## Scope (and non-scope)

In:

- `src/cli/visa-refresh.ts` — entry, `argv` parsing, deps wiring.
- `src/cli/visa-refresh/diff.ts` — pure diff: live rows × new rows → add/change/remove.
- `src/cli/visa-refresh/format.ts` — pure stdout/Slack formatters.
- `src/cli/visa-refresh/passports.ts` — seed list with iso2 → demonym map.
- `src/cli/visa-refresh/snapshot.ts` — open scratch `:memory:` DB, run migrations, clone live visa_rules + transit_rules in.
- `src/cli/visa-refresh/notify.ts` — best-effort Slack post; logs and skips if channel unset.
- `package.json` script: add only `"visa:refresh": "tsx src/cli/visa-refresh.ts"`.
- Tests under `tests/cli/visa-refresh/` for diff, format, snapshot, end-to-end (in-process, with stubbed fetch + LLM, against `:memory:` DB).

Out:

- Touching `src/agents/compliance/*` (TBA-38).
- Touching `src/cli/visa-verify.ts` (TBA-36).
- Touching `src/services/visa-ingest/*` source files (TBA-33).
- Any persistent shadow table.
- Any new env vars *except* `VISA_REFRESH_NOTIFY_CHANNEL` (optional) — added to `src/config/env.ts` + `.env.example`.
- Retry / progress / fancy CLI library.

## CLI flag surface

`process.argv` parsing, no `commander` / `yargs`. Long flags only.

| Flag | Behaviour |
|---|---|
| `--apply` | Writes changes to live DB via the same `runIngestion` (which uses `writeRows` → idempotent + human-verified-safe). Without it, default is dry-run. |
| `--notify` | Best-effort Slack post to `VISA_REFRESH_NOTIFY_CHANNEL`. If the env var is missing/empty, log a warning and skip. Slack failures log + skip; never fail the CLI. |
| `--passports=US,UA,DE` | Optional comma-separated iso2 override. Defaults to the company seed list. |
| `--run-id=<id>` | Optional override; default `refresh-<ISO-timestamp>`. |
| `--help`, `-h` | Print usage and exit 0. |
| Unknown flag | Print usage and exit 2. |

Exit codes: `0` success, `1` ingestion / DB error, `2` argv error.

## Diff algorithm (pure)

Inputs: `live: ReadonlyArray<VisaRuleRow>`, `next: ReadonlyArray<VisaRuleRow>` (both keyed by `(passport, destination)`). Same shape for transit, keyed by `(passport, transit)`.

Output:

```ts
type VisaDiff = Readonly<{
  added:   readonly VisaRuleRow[];
  changed: readonly { before: VisaRuleRow; after: VisaRuleRow }[];
  removed: readonly VisaRuleRow[];
}>;
```

Steps (functional, no mutation):

1. Build `Map<string, Row>` keyed by `${passport}|${destination}` for `live` and `next`.
2. `added` = `next` entries whose key is missing in `live`.
3. `removed` = `live` entries whose key is missing in `next` **and** `verified_by_human === 0` (human rows are never "removed" — they stay forever unless a coordinator deletes manually).
4. `changed` = intersect keys where `fieldEquals(before, after) === false`. Compared fields: `requirement, max_stay_days, passport_validity_months, return_ticket_required, onward_travel_required, source, source_url, notes`. **`last_verified_at` excluded** — a fresh `last_verified_at` alone is not a meaningful change (otherwise every re-run = full diff).
5. `removed` is informational only; `--apply` does not delete anything (TBA-33's `writeRows` is upsert-only — additions/changes get persisted, "removals" stay live so coordinator notices).

Output is sorted: `added`/`changed`/`removed` each sorted by `(passport, destination)`. Stable for snapshot tests.

## Snapshot algorithm (scratch DB for dry-run)

For dry-run, ingestion still writes — but to a `:memory:` SQLite, not the live file. Algorithm:

1. Open `:memory:` DB, run migrations.
2. `INSERT INTO scratch.visa_rules SELECT * FROM live.visa_rules` (and same for `transit_rules`, `country_meta`).
3. Run `runIngestion` against the scratch DB.
4. `SELECT * FROM scratch.visa_rules` and feed to `diffVisaRules(live, next)`.
5. Discard scratch DB.

For `--apply`, run `runIngestion` against the live DB directly — `writeRows` is idempotent and already skips human-verified rows. We *also* snapshot the live state into a frozen array **before** writing, so we can compute and print the realized diff. (Reads happen via the same DB but on a frozen pre-write snapshot held in memory — no second connection needed.)

## Stdout shape

```
visa:refresh — runId=refresh-2026-05-18T13:42:00.000Z mode=dry-run

passport=UA  added=2  changed=1  removed(unverified)=0
  + UA→GE   visa_free        max_stay=365  source=wikipedia
  + UA→TR   visa_free        max_stay=90   source=wikipedia
  ~ UA→DE   max_stay: 90 → 30
passport=US  added=0  changed=0  removed(unverified)=0
...

totals: added=2 changed=1 removed=0 unchanged=12345 skippedHumanVerified=4 quarantined=0  durationMs=12345
```

Sorting: passports alphabetical by iso2. Within a passport, rows alphabetical by destination. `removed` rendered with a leading `-`.

## Slack message shape (`--notify`)

Single `chat.postMessage` to `VISA_REFRESH_NOTIFY_CHANNEL`. Three Block Kit sections:

1. Header — `*visa:refresh* (dry-run|apply) — runId=…`
2. Totals — added / changed / removed-unverified / skipped-human / quarantined / durationMs.
3. Per-passport summary — bullet list, only passports with non-zero changes. Truncated at 30 lines with a "+N more" trailer to stay under 4 000 chars.

Uses `sendBlocks` from `src/integrations/slack.ts`. Best-effort: `try { … } catch (err) { logger.warn(...) }`. CLI exit code unaffected.

## Files

All files ≤ 200 LOC, strict FP, no inline comments.

### Created

| Path | Purpose | Approx LOC |
|---|---|---|
| `src/cli/visa-refresh.ts` | argv parse, wire deps, orchestrate | ~130 |
| `src/cli/visa-refresh/diff.ts` | `diffVisaRules`, `diffTransitRules`, pure | ~90 |
| `src/cli/visa-refresh/format.ts` | stdout + Slack block formatters | ~120 |
| `src/cli/visa-refresh/passports.ts` | seed list + iso2 → demonym map | ~50 |
| `src/cli/visa-refresh/snapshot.ts` | scratch DB + clone rows + list-all helpers | ~90 |
| `src/cli/visa-refresh/notify.ts` | Slack post helper, no-op on missing channel | ~50 |
| `tests/cli/visa-refresh/diff.test.ts` | pure diff cases | ~100 |
| `tests/cli/visa-refresh/format.test.ts` | format snapshots | ~80 |
| `tests/cli/visa-refresh/snapshot.test.ts` | clone correctness | ~60 |
| `tests/cli/visa-refresh/end-to-end.test.ts` | dry-run + apply idempotency | ~150 |
| `docs/plans/tba-37-refresh-cli.md` | this plan | — |

### Modified

| Path | Change |
|---|---|
| `package.json` | Add one script line: `"visa:refresh": "tsx src/cli/visa-refresh.ts"`. |
| `src/config/env.ts` | Add `VISA_REFRESH_NOTIFY_CHANNEL: z.string().min(1).optional()`. |
| `.env.example` | Document `VISA_REFRESH_NOTIFY_CHANNEL` under "Optional". |

No other file in the repo is touched.

### Passport seed list

Per spec line 11 and the worker brief: `US, MX, PT, ES, FR, DE, NO, TR, UA, PL, BY, RS`. Demonym map (used to build Wikipedia URL):

```
US → American         MX → Mexican        PT → Portuguese
ES → Spanish          FR → French         DE → German
NO → Norwegian        TR → Turkish        UA → Ukrainian
PL → Polish           BY → Belarusian     RS → Serbian
```

Lives in `src/cli/visa-refresh/passports.ts` as a frozen `Record<string, string>`. CLI errors if `--passports=` includes an iso2 outside the map (forces explicit additions vs. silent typos).

## Tests

Strict TDD. Each test file fails on first commit, then implementation makes it green.

### `tests/cli/visa-refresh/diff.test.ts`

- empty live, empty next → empty diff.
- empty live, N next → N added, 0 changed, 0 removed.
- identical live & next → 0 added, 0 changed, 0 removed.
- one field differs → in `changed`, with `before`/`after`.
- `last_verified_at` differs only → NOT changed.
- live row missing in next + `verified_by_human=0` → removed.
- live row missing in next + `verified_by_human=1` → NOT removed.
- result is sorted by `(passport, destination)`.
- transit diff: covered analogously, one test.

### `tests/cli/visa-refresh/format.test.ts`

- empty diff → totals line shows zeros; no per-passport block.
- mixed adds/changes → output sorted, headers grouped by passport.
- block builder returns blocks under 4 000 chars even with > 100 changes; truncation marker present.

### `tests/cli/visa-refresh/snapshot.test.ts`

- `cloneToScratch(live)` returns a DB whose `visa_rules` and `transit_rules` row counts and contents equal the live ones.
- Mutations on the scratch DB do not affect the live DB (fresh `:memory:`).

### `tests/cli/visa-refresh/end-to-end.test.ts`

Drives the CLI's exported `runRefresh()` function (not a subprocess — keeps test fast, lets us inject deps).

- **dry-run:** seeds live with one human-verified row + one stale auto row; stubbed `fetchImpl` returns Wikipedia HTML fixture; stubbed LLM returns a deterministic normalized row. Asserts:
  - Live row counts unchanged before and after.
  - Returned diff has expected `added` / `changed` / `removed`.
  - Stdout (captured via injected writer) matches snapshot.
  - `notify` not called when `--notify` absent.

- **`--apply` idempotency:** same setup, but with `apply: true`. Asserts:
  - First run inserts/updates expected rows.
  - Second run with identical fetch/LLM input → `inserted=0, changed=0`, `unchanged > 0`.
  - Human-verified row untouched in both runs (`source` and `last_verified_at` unchanged).

- **`--notify`:** stubbed Slack `chat.postMessage`; assert called once with the configured channel and a non-empty block payload. Test the "no channel configured → log + skip" path.

## TDD order

1. `passports.ts` const + tiny unit assertion ("seed contains all expected iso2"). Green.
2. `diff.ts` — red tests, then implementation. Green.
3. `format.ts` — red tests, then formatter. Green.
4. `snapshot.ts` — red tests, then clone. Green.
5. `notify.ts` — red test for "no channel → log + skip"; implement. Green.
6. `visa-refresh.ts` orchestrator — end-to-end tests; implement argv parser + `runRefresh()`. Green.
7. `pnpm typecheck` + `pnpm test:run`. Both green.
8. Update `package.json` + `.env.example`. Re-run.

## Verification

- `pnpm typecheck` clean.
- `pnpm test:run` all green.
- `git status` clean.
- Smoke: not run (would hit real Wikipedia + real DB); covered by end-to-end test with fixtures.

## Risks / open questions

1. **Coupled to TBA-35's `checkVisa` rewrite for `confidence` field?** No — the CLI talks to the schema, not the read API. Stacking on `tba-35-checkvisa-sqlite` is for the test fixtures and `.env.example` shape.
2. **Concurrent writes during `--apply`.** Coordinator runs ad-hoc; no other writer for `visa_rules` exists at this load. WAL handles single-writer concurrency cleanly; no extra locking.
3. **Wikipedia rate limit.** Inherited from TBA-33's `fetchPassportTable`; 1 rps × 12 seed passports = 12 s. No change here.
4. **Slack rate / API errors on `--notify`.** Best-effort. Logged, swallowed. CLI exit untouched.

## Out of scope

- Monthly cron / scheduler — explicitly rejected in spec line 130.
- BullMQ wiring.
- Removing rows from `visa_rules` on `--apply` — `writeRows` doesn't support it and the spec doesn't ask for it. Removals are informational only.
- Coordinator UI for approving individual diffs — TBA-36 is the verification flow.
- Tier-aware messaging — TBA-38.
