# Plan: TBA-35 — `checkVisa()` Backed by SQLite + Sherpa Removal

## Goal

Rewrite `src/integrations/sherpa.ts` so `checkVisa()` reads from the TBA-32 `visa_rules` and `transit_rules` tables, extend `VisaCheckOutcome` with a `confidence` field (`'human-verified' | 'auto' | 'unknown'`), promote any transit-visa requirement to escalation, and delete the Sherpa SDK client + static `visa-requirements.json` fallback. Update the compliance agent so escalation triggers on `confidence === 'unknown'` in addition to dangerous requirements (`visa_required` / `no_entry`). Remove the `SHERPA_ENABLED` env var. Refresh CLAUDE.md and the epic to drop the static-JSON fallback and Sherpa references that no longer apply.

## Files to create / modify / delete

### Modify

| File | Change |
|---|---|
| `src/integrations/sherpa.ts` | Replace body. New shape: `{ requirement, notes, source, sourceUrl, confidence }`. New `buildVisaChecker({ db })`. Drop Sherpa HTTP client, `checkStatic`, static rule index, `VisaStatus`, `VisaSource`, `SHERPA_*` env. File becomes ≤80 LOC. |
| `src/agents/compliance/check.ts` | Switch on `outcome.requirement` (`visa_required`/`no_entry` → `Visa escalation`) and `outcome.confidence === 'unknown'` → `Escalated`. Coordinator block uses `outcome.requirement` and `outcome.sourceUrl`. |
| `src/agents/compliance/visa-status.ts` | Rewrite `toVisaCheckResult` for the new outcome shape. Output `{ required, source, notes, status }` where `status` is a legacy `VisaStatus` derived from `requirement` (`visa_free → no_visa`, `visa_required`/`no_entry → full_visa`, others passthrough; `unknown` when `confidence === 'unknown'`). |
| `src/graph/state.ts` | `VisaCheckResult.source` union becomes `'sqlite' | 'unknown'` (legacy `'sherpa' | 'static-mapping'` removed). `VisaStatus` import path stays (re-exported from `sherpa.ts`). |
| `src/integrations/ports.ts` | No shape change to `SherpaPort` (still `checkVisa(passport, destination, transitCountries?)`). Stays. |
| `src/integrations/wire.ts` | No call-site change — `buildSherpaPort(checker)` still wraps the `VisaChecker`. |
| `src/config/env.ts` | Remove `SHERPA_API_KEY`, `SHERPA_ENABLED`, and the `superRefine` that pairs them. |
| `.env.example` | Drop the two `SHERPA_*` lines. |
| `CLAUDE.md` | Domain-rule #5: drop "Sherpa" from the example. "Where things live" table: drop "visa fallback" from the `src/config/` row. |
| `Travel_Booking_Agent_Epic_v3.md` | Append a note to the TBA-29 section pointing out that TBA-32–35 supersede the static-JSON fallback. |
| `tests/_fakes/sherpa.ts` | Update default outcome to new shape: `{ requirement: 'visa_free', source: 'manual:seed', sourceUrl: null, notes: null, confidence: 'human-verified' }`. |
| `tests/agents/compliance.test.ts` | Update `buildOutcome` helper to new shape. Update all `mockResolvedValueOnce` calls. Add an `unknown`-confidence case asserting escalation. Existing tests checking source `'sherpa'` / `'static-mapping'` on the state delta switch to `'sqlite'`. |
| `tests/_fakes/fakes.test.ts` | No change required — still asserts `vi.isMockFunction(ports.sherpa.checkVisa)`. |
| `tests/graph/state.test.ts` | Update VisaCheckResult fixture source values to the new union. |
| `tests/agents/presentation.test.ts` | Update visa fixture source from `'sherpa'` → `'sqlite'`. |
| `tests/integrations/wire.test.ts` | No change. |
| `tests/config/env.test.ts` | Drop `SHERPA_*` baseline and the "requires SHERPA_API_KEY when SHERPA_ENABLED=true" case. |
| `tests/integrations/sherpa.test.ts` | Full rewrite as a SQLite-backed integration test using `:memory:` + the TBA-32 helpers. Cover the three confidence tiers, transit promotion, missing row. |

### Delete

| File | Reason |
|---|---|
| `src/config/visa-requirements.json` | Replaced by `visa_rules` table. |

### Create

| File | Purpose |
|---|---|
| `docs/plans/tba-35-checkvisa-sqlite.md` | This plan. |

## New `VisaCheckOutcome` shape

```ts
export type VisaConfidence = 'human-verified' | 'auto' | 'unknown';

export type VisaCheckOutcome = Readonly<{
  requirement: VisaRequirement;  // 'visa_free' | 'visa_on_arrival' | 'e_visa' | 'visa_required' | 'no_entry'
  notes: string | null;
  source: string;                // pass-through from row.source ('wikipedia', 'manual:U123', 'group_rule:schengen', …) or 'unknown' when missing
  sourceUrl: string | null;
  confidence: VisaConfidence;
}>;
```

`VisaRequirement` is the existing zod enum from `src/db/visa-rules.ts`.

A missing-row outcome is the constant:

```ts
{
  requirement: 'visa_required',
  notes: 'no visa rule on record',
  source: 'unknown',
  sourceUrl: null,
  confidence: 'unknown',
}
```

(`requirement: 'visa_required'` is the safe default — the compliance agent escalates on `confidence === 'unknown'` regardless, but the requirement value still flows downstream.)

## Resolution algorithm (`buildVisaChecker({ db }).checkVisa(passport, dest, transit)`)

1. Normalize all ISO codes to upper-case 2-letter.
2. `row = getVisaRule(db, passport, dest)`.
3. If `row` is missing → return the missing-row constant above (after step 5's transit check).
4. Build base outcome:
   - `requirement: row.requirement`
   - `notes: row.notes`
   - `source: row.source`
   - `sourceUrl: row.source_url`
   - `confidence: row.verified_by_human === 1 ? 'human-verified' : 'auto'`
5. For each `transitCountry`, look up `getTransitRule(db, passport, transit)`. If any returned row has `transit_visa_required === 1`, override the outcome's `requirement` to `'visa_required'` and append `notes`: `"transit visa required in <CC>"`. (Missing transit rows are ignored — transit defaults to permissive.)
6. Return the frozen outcome.

Compliance agent escalation contract (updated):
- `requirement ∈ {visa_required, no_entry}` → `'Visa escalation'` (existing path).
- `confidence === 'unknown'` (independent of requirement) → `'Escalated'` (existing path on `unknown`).
- Otherwise → `'Awaiting employee'`.

Compliance does **not** need to know the confidence tier beyond the `'unknown'` branch — the disclaimer footer / tier-aware messaging is TBA-38's scope.

## TDD plan

Strict TDD. One red → green per commit. Commit prefix: `TBA-35:`.

1. **Plan committed.** `docs/plans/tba-35-checkvisa-sqlite.md`.
2. **`sherpa.test.ts` rewrite (RED).** New file: build an in-memory SQLite seeded with `visa_rules` + `transit_rules` rows; assert each tier + transit + missing.
3. **Implement SQLite-backed `checkVisa` (GREEN).** Rewrite `sherpa.ts` to ≤80 LOC. Keep `SherpaPort` shape; expose new outcome.
4. **Update compliance agent + `visa-status.ts` (GREEN existing tests).** Switch on `requirement` + `confidence`. Adjust coordinator blocks to use `requirement`/`sourceUrl`.
5. **Update compliance tests** for the new outcome shape and add an `unknown`-confidence escalation case.
6. **State + presentation downstream.** Update `VisaCheckResult.source` union; fix `state.test.ts`, `presentation.test.ts`, `_fakes/sherpa.ts`.
7. **Env removal.** Drop `SHERPA_*` from `env.ts`, `.env.example`, `env.test.ts`. Drop `Pick<Env, 'SHERPA_*'>` from sherpa.ts.
8. **File deletion.** `src/config/visa-requirements.json`.
9. **CLAUDE.md + epic doc updates.**
10. **Verification.** `pnpm typecheck` + `pnpm test:run` + `git status` clean.

## Test cases

`tests/integrations/sherpa.test.ts` — full rewrite:

- T1 (human-verified visa-free) — seed `verified_by_human=1`, `requirement='visa_free'` → outcome `confidence='human-verified'`, `requirement='visa_free'`.
- T2 (auto visa-on-arrival) — seed `verified_by_human=0`, `requirement='visa_on_arrival'` → `confidence='auto'`.
- T2 (auto e_visa) → `confidence='auto'`.
- T3-via-requirement (visa_required) — seed `verified_by_human=0`, `requirement='visa_required'` → outcome `confidence='auto'`, requirement passes through to the compliance escalation logic (asserted in compliance tests).
- T3-via-missing — no row → outcome `confidence='unknown'`, `requirement='visa_required'`, `source='unknown'`.
- transit promotion — seed visa-free entry rule + transit row with `transit_visa_required=1` → outcome `requirement='visa_required'` with appended note.
- transit missing rows are ignored.
- ISO normalization — lowercase inputs upper-cased.

`tests/agents/compliance.test.ts` — new/updated:

- visa-free outcome → `Awaiting employee`.
- e_visa / visa_on_arrival outcome → `Awaiting employee`.
- visa_required outcome → `Visa escalation` (existing test, repurposed).
- no_entry outcome → `Visa escalation`.
- `confidence='unknown'` outcome (whatever requirement) → `Escalated`.

## Removal scope

- File `src/config/visa-requirements.json` deleted.
- Symbol removal in `sherpa.ts`: `checkStatic`, `VisaStatus`, `VisaSource`, `SEVERITY`, `RULE_INDEX`, `AIRPORT_INDEX`, `resolveCountry`, `ruleFor`, `maxStatus`, `SHERPA_BASE_URL`, `SherpaApiResponse`, `callSherpa`, `SherpaDeps`.
- Re-export of `VisaStatus` from `graph/state.ts` removed.
- `SHERPA_API_KEY`, `SHERPA_ENABLED` removed from env.
- No new abstractions. No backwards-compat shim — the Sherpa branch had a single-process callsite (the port wiring) and is replaced atomically.

## Out of scope

- Tier-aware messaging / disclaimer footer (TBA-38).
- T1 verification CLI (TBA-36).
- Refresh CLI (TBA-37).
- Wikipedia ingest changes (TBA-33's territory).

## Risks / open questions

1. **`source` enum widening.** New outcome `source` is a free-form string per the row (`'wikipedia'`, `'manual:U123'`, `'group_rule:schengen'`, `'unknown'`). Downstream `VisaCheckResult.source` is currently a small union. Narrowing to `'sqlite' | 'unknown'` keeps the contract finite and lets coordinator messages display the raw `outcome.source` separately. Documented in the file.
2. **Missing-row default `requirement`.** Set to `'visa_required'` so any downstream consumer that switches on requirement still treats it as the conservative case. Confidence drives the escalation.
3. **`gitnexus_impact` for `checkVisa` reports LOW.** Impact analysis only sees the function symbol, not the port-mediated callsite in the compliance agent. Grep + tests are the authority.
