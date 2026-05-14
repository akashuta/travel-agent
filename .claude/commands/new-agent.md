---
description: Scaffold a new LangGraph agent file with a pure-function shape, a Vitest test stub, and graph wiring.
argument-hint: <agent-name-kebab-case>
---

Scaffold a new LangGraph agent named `$1`.

Steps:

1. Validate `$1` is kebab-case (`/^[a-z]+(-[a-z]+)*$/`). If not, stop and explain.
2. If `src/agents/$1.ts` already exists, stop and report — do not overwrite.
3. Create `src/agents/$1.ts` with this shape (pure function, no class, no mutations, ≤200 lines):
   ````ts
   import type { BookingState, AgentResult } from '../graph/state.js';

   export const $1Agent = async (state: BookingState): Promise<Partial<BookingState>> => {
     return {};
   };
   ````
4. Create `tests/agents/$1.test.ts` with a Vitest skeleton: one smoke test (`expect(typeof $1Agent).toBe('function')`) and a TODO per documented behavior from the relevant TBA task in `Travel_Booking_Agent_Epic_v3.md`.
5. Register the agent in `src/graph/builder.ts` as a node. Add a routing branch in `src/agents/orchestrator.ts` if the agent participates in the status flow.
6. Run `pnpm typecheck` and report the result.
7. Reminder to user: do NOT mutate `state`. Return a partial state delta. No inline comments. No classes. File ≤200 lines.
8. If this agent transitions booking status, suggest the user run the `state-machine-reviewer` subagent.
