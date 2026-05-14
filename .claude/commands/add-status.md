---
description: Walk through adding a BookingStatus value with valid transitions, timeout job, audit-log constant, tests, and Sheets dropdown sync.
argument-hint: <status-name>
---

Add booking status `$1` to the state machine.

Steps:

1. Open `src/services/state-machine.ts`. If adding `$1` would push the file over 200 lines, propose a split first (e.g., move the transition map to `src/services/state-machine-transitions.ts`).
2. Add `$1` to the `BookingStatus` union/enum.
3. Ask the user: which existing statuses can transition INTO `$1`, and which statuses can `$1` transition OUT to? Cross-reference the documented machine in `Travel_Booking_Agent_Epic_v3.md` lines 134–189.
4. Update the transition map. Reject invalid suggestions with a one-line reason.
5. If `$1` has a timeout, register a BullMQ delayed job in `src/jobs/schedulers.ts` following the pattern of other timeout statuses. Ask the user for: timeout duration, target status on timeout, reminder cadence (if any).
6. Add a matching audit-log action constant in `src/services/audit.ts`. Verify `transition()` writes the audit event automatically — no manual audit calls in agents.
7. Add tests in `tests/services/state-machine.test.ts`: every valid transition INTO `$1`, every valid transition OUT, and at least one rejected invalid transition.
8. Run `pnpm test:run -- state-machine` and report.
9. Report to the user the new dropdown value to add to the Google Sheet's Status column (manual sheet config step, not in code).
10. Suggest the user run the `state-machine-reviewer` subagent.
