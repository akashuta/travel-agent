# Plan: TBA-38 — Compliance-Agent Disclaimer & Tier-Aware Messaging

## Goal

Stack on top of TBA-35. Make the compliance agent tier-aware:

- Read the new `confidence` field on `VisaCheckOutcome`.
- Append a bilingual disclaimer footer (EN + RU) to employee-facing Slack Block Kit visa messages whenever `confidence !== 'human-verified'`. T1 (human-verified) gets no disclaimer; T3 (visa_required / no_entry / unknown) goes to the coordinator, not the employee.
- Coordinator escalation block (`Visa escalation` and unknown → `Escalated`) includes the tier label (T1 / T2 / T3) and the `sourceUrl` line (omitted if null).
- Disclaimer copy lives in `src/config/visa-disclaimer.ts`, marked "PENDING HR/legal sign-off" in a doc-comment.

Out of scope: i18n framework, template engine, employee-side disclaimer rendering in `src/agents/presentation/*`, refactoring the compliance flow.

## Tier mapping (from spec)

| Tier | Condition | Compliance action |
|---|---|---|
| **T1** | `confidence === 'human-verified'` | Authoritative — no disclaimer on employee message. |
| **T2** | `confidence === 'auto'` AND requirement in {visa_free, visa_on_arrival, e_visa} | Employee gets visa-info DM with bilingual disclaimer footer. |
| **T3** | `confidence === 'unknown'` OR requirement in {visa_required, no_entry} | Escalate to coordinator. No employee message. Coordinator message includes tier + sourceUrl. |

`tierOf(outcome)` is a pure function over `VisaCheckOutcome`. Used in both employee-info and coordinator-escalation blocks.

## Files

### Create

| File | Purpose |
|---|---|
| `docs/plans/tba-38-tier-aware-messaging.md` | This plan. |
| `src/config/visa-disclaimer.ts` | Bilingual disclaimer constant + `tierOf()` + helpers. ≤60 LOC. |
| `src/agents/compliance/employee-visa.ts` | Builds the employee-facing visa-info Block Kit message. ≤80 LOC. |
| `tests/agents/compliance/employee-visa.test.ts` | Unit tests for the employee block builder (T1/T2 + with/without transit). |
| `tests/agents/compliance/coordinator-visa.test.ts` | Unit tests for the coordinator escalation block (T3 + with/without transit). |
| `tests/config/visa-disclaimer.test.ts` | Sanity tests on `tierOf()` + disclaimer constant shape. |

### Modify

| File | Change |
|---|---|
| `src/agents/compliance/check.ts` | (a) In `runVisaStep` T1/T2 happy path, send an employee visa-info DM via `deps.slack.sendEmployeeDm`. (b) `coordinatorVisaBlocks` rewritten to include tier label + sourceUrl line. (c) File stays ≤200 LOC. |
| `tests/agents/compliance.test.ts` | Update "visa-OK" cases (visa_free human-verified, e_visa auto, visa_on_arrival auto) to assert `sendEmployeeDm` calls + disclaimer presence/absence. Update T3 cases to assert tier label + sourceUrl in coordinator block. |

### Do NOT touch

- `src/cli/*` — TBA-36 / TBA-37 domain.
- `src/services/visa-ingest/*` — TBA-33's domain.
- `src/agents/presentation/*` — out of scope.
- `package.json` scripts.
- `src/integrations/sherpa.ts` — TBA-35's domain.

## `src/config/visa-disclaimer.ts` (shape)

- `VISA_DISCLAIMER_EN` / `VISA_DISCLAIMER_RU` string constants from spec/ticket.
- `VisaTier = 'T1' | 'T2' | 'T3'`.
- `tierOf({ requirement, confidence }) -> VisaTier`.
- `needsDisclaimer({ confidence }) -> boolean` — `confidence !== 'human-verified'`.
- `disclaimerLine() -> string` — `EN\nRU`.

Doc-comment marks copy as PENDING HR/legal sign-off.

## `src/agents/compliance/employee-visa.ts`

Pure builder, no I/O. `buildEmployeeVisaBlocks(booking, outcome) -> readonly SlackBlock[]`.

- Headline section: `*Visa info* — booking <id> to *<destination>*`.
- Body section: requirement, notes (if any), sourceUrl (if any).
- Footer section: bilingual disclaimer when `needsDisclaimer(outcome)`.

Uses plain Block Kit `section` objects directly (no helper from `slack-blocks.ts` — that file is for confirmation/options card patterns and would couple unrelated concerns).

## `src/agents/compliance/check.ts` changes

### Coordinator visa block (T3)

Update `coordinatorVisaBlocks` to include tier + sourceUrl. Sample output:

```
*Visa required* — booking `b123` (employee `U_emp`)
• Tier: *T3*
• Passport: *UA* → *KZ*
• Requirement: *visa_required*
• Notes: embassy visit required
• Source: https://en.wikipedia.org/wiki/Visa_requirements_for_Ukrainian_citizens
```

`Source:` line omitted when `sourceUrl` is null. `Notes:` line omitted when `notes` is null.

### Employee message in happy path

In `runVisaStep`, after the `'Awaiting employee'` transition (T1 / T2):

```
await deps.slack.sendEmployeeDm(b.employeeId, buildEmployeeVisaBlocks(b, outcome), `Visa info for booking ${b.bookingId}`);
```

A new informational employee touchpoint introduced by this ticket — short visa-info DM before the presentation step shows flight options. The disclaimer footer satisfies the spec's "all employee-facing Slack messages with visa info include a bilingual disclaimer footer".

### Unchanged paths

- `handlePpFail`, `handlePriceFlag`, `handleMissingSearch` — no visa info, no change.
- T3 escalation paths — only the coordinator block changes.

## Tests

### `tests/config/visa-disclaimer.test.ts`

- `tierOf` table-driven matrix:
  - `human-verified` × every requirement → `T1`.
  - `auto` × {visa_free, visa_on_arrival, e_visa} → `T2`.
  - `auto` × {visa_required, no_entry} → `T3`.
  - `unknown` × every requirement → `T3`.
- `needsDisclaimer` returns `false` only for `human-verified`.
- `disclaimerLine` includes both EN and RU phrases.

### `tests/agents/compliance/employee-visa.test.ts`

- T1 (human-verified, visa_free) → no disclaimer text in blocks.
- T1 with transit-mentioned notes → still no disclaimer; notes line is present.
- T2 (auto, e_visa, no transit) → disclaimer footer present; EN and RU substrings.
- T2 (auto, visa_on_arrival, with transit-mentioned notes) → disclaimer present; notes line includes the transit substring.
- Helper-level: returns ≥1 block; headline includes booking id and destination.

### `tests/agents/compliance/coordinator-visa.test.ts`

- T3 from `visa_required` + auto, sourceUrl set → tier line says `T3`; `Source:` line present.
- T3 from `visa_required` + auto, sourceUrl null → no `Source:` line.
- T3 from `no_entry` + auto → tier `T3`.
- T3 from confidence `unknown` → tier `T3`.
- T3 with transit-mentioned notes → notes line carries the transit substring.

### `tests/agents/compliance.test.ts` updates

- visa_free + human-verified (T1): `sendEmployeeDm` called; blocks DO NOT contain disclaimer EN.
- e_visa + auto (T2): `sendEmployeeDm` called; blocks DO contain disclaimer EN.
- visa_on_arrival + auto (T2): same as e_visa.
- visa_required (T3): `sendEmployeeDm` NOT called; `sendCoordinatorDm` blocks contain `T3` and the sourceUrl when set.
- no_entry (T3): same coordinator assertion.
- unknown (T3): `sendEmployeeDm` NOT called.

## TDD order

1. `tests/config/visa-disclaimer.test.ts` → implement `src/config/visa-disclaimer.ts`. Green.
2. `tests/agents/compliance/employee-visa.test.ts` → implement `src/agents/compliance/employee-visa.ts`. Green.
3. `tests/agents/compliance/coordinator-visa.test.ts` → modify `coordinatorVisaBlocks` in `check.ts` (tier + sourceUrl). Green.
4. Update `tests/agents/compliance.test.ts` → add `sendEmployeeDm` assertions; modify `runVisaStep` in `check.ts`. Green.
5. `pnpm typecheck`, `pnpm test:run` — both clean.

## Verification

- `pnpm typecheck` clean.
- `pnpm test:run` all green.
- `git status` clean.
- File size cap (`wc -l`) ≤ 200 on every modified/created file.

## Risks / open questions

1. **Compliance now sends an employee DM in the happy path.** Existing visa-OK tests need updating, not just additive assertions. Mechanical.
2. **Presentation also shows visa notes** in `src/agents/presentation/blocks.ts`. Per file boundary, this ticket does not touch it. Follow-up ticket if needed.
3. **Disclaimer copy is placeholder.** HR/legal sign-off is a prerequisite for sunsetting TBA-29.
4. **Transit semantics in the message.** Compliance calls `checkVisa(passport, destination, [])` with empty transit list; transit signal arrives only via `notes` (TBA-35 promotes the outcome). Tests cover both notes-shapes; runtime unchanged.

## Out of scope

- Disclaimer rendering in presentation/options card.
- i18n framework.
- HR/legal sign-off itself.
- Slack interaction handler for the disclaimer link.
