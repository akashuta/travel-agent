# Spec: Coordinator Prompt config tab (HR web)

> **Status:** Design approved 2026-06-01 · **Owner:** Artem · **Scope source:** this spec.
> Companion plan: `docs/plans/2026-06-01-coordinator-prompt-config-tab.md` (written after this spec is approved).

## 1. Summary

Add a **"Config" tab to the HR web app** (`web/`) that lets any authenticated user **view and
edit the coordinator prompt** — the free-text "trip rules / global constraints" the travel
coordinator sets for an offsite. The prompt is stored under the `config` key
`coordinator_prompt` (constant `TRIP_PROMPT_CONFIG_KEY`) and is injected into the flight-search
recommendation LLM call (`safeRecommendation` → `generateRecommendation`,
`src/integrations/llm/intents/recommendation.ts`) as binding trip rules.

Today this text can only be edited in the **Google Sheet** Config tab; it is read into SQLite
once at startup (`src/index.ts:136`) and re-read from SQLite on every search
(`src/integrations/wire-agents.ts:74`). This feature adds an in-app editor with **two-way sync**:
saving from the UI writes both SQLite and the Google Sheet so a restart (which re-reads the Sheet)
does not clobber the edit.

## 2. Goals

- Any authenticated HR user can **read** the current coordinator prompt in the web app.
- Any authenticated HR user can **edit and save** it.
- A save persists to **SQLite** (`config.coordinator_prompt`) **and** back to the **Google Sheet**
  Config tab (two-way sync), so the value survives an app restart.
- Consistent with the repo stack and rules: functional style, no classes/mutations, exact-pinned
  deps, ≤200 lines/file, TDD.

## 3. Non-goals / out of scope (YAGNI)

- **Editing the other config keys** (`budget_cap_usd`, `candidate_destinations`) — this tab is the
  coordinator prompt only.
- **Roles / RBAC** — any logged-in user can edit (same guard as the rest of `/api/*`).
- **Prompt history / versioning / audit** — single current value, overwrite on save.
- **Touching the compliance "coordinator" agent** (`src/agents/compliance/coordinator.ts`) — that is
  a different concept (approve/decline, escalations) and is unaffected.
- **Live re-read of the Sheet while running** — startup-read behavior is unchanged.

## 4. Confirmed decisions (2026-06-01)

| Decision | Choice |
|---|---|
| Source-of-truth conflict with the Sheet | **Two-way sync** — UI save writes SQLite **and** the Google Sheet |
| Who can edit | **Any authenticated user** (existing `requireSession` guard) |
| Sheet write mechanism | Targeted upsert of the `coordinator_prompt` row only (do not rewrite the whole Config tab) |
| Length limit | **1000 chars**, matching `sanitizeText(coordinatorPrompt, 1000)` actually applied at use-time |
| Sheet-write failure (when Sheet is configured) | **Fail loud** — return an error; do not silently leave the Sheet stale |

## 5. Architecture

No new service. The existing Fastify app gains one guarded route module; the existing React SPA
gains one page + route. The `SheetsClient` (already built in `src/index.ts` for `readConfig`) gains
a `writeConfig` method and is passed into `buildServer`.

```
Browser (React SPA, web/)
   │  GET/PUT /api/config/coordinator-prompt  (cookie session)
   ▼
Fastify (existing service)
   ├── GET  → getConfig(db, "coordinator_prompt")
   └── PUT  → setConfig(db, ...)  ─┬─► SQLite config table
                                   └─► sheetsClient.writeConfig("coordinator_prompt", value)  → Google Sheet
```

Read path at runtime is **unchanged**: search reads `coordinator_prompt` fresh from SQLite via
`getConfig` on every recommendation.

## 6. Components

All backend code functional, pure where possible, ≤200 lines/file, exact-pinned deps.

### Backend
- **`src/server/api/config.ts`** (new) — `registerConfigRoutes(app, { db, guard, sheetsClient })`:
  - `GET /api/config/coordinator-prompt` → `{ prompt: string }` via `getConfig(db, TRIP_PROMPT_CONFIG_KEY)`,
    defaulting to `''` when absent.
  - `PUT /api/config/coordinator-prompt` body `{ prompt: string }`:
    1. Zod-validate: `prompt` is a string, `trim().length <= 1000` → else `400`.
    2. `setConfig(db, TRIP_PROMPT_CONFIG_KEY, prompt)`.
    3. If `sheetsClient` is present → `await sheetsClient.writeConfig('coordinator_prompt', prompt)`;
       on failure return `502` (DB saved, Sheet not). If `sheetsClient` is absent (Sheet not
       configured, e.g. dev/`SKIP`) → DB-only, `200`.
    4. Return `{ prompt }`.
  - Both routes behind `guard` (`requireSession`).
- **`src/server.ts`** — register the module: `registerConfigRoutes(app, { db, guard, sheetsClient })`.
  Add optional `sheetsClient?` to `ServerDeps`.
- **`src/index.ts`** — pass the already-constructed `buildSheetsClient(sheetsApi, sheetId)` (when
  Sheets is configured) through to `buildServer` as `sheetsClient`.

### Sheets
- **`src/integrations/sheets.ts`** — add `writeConfig(key, value)` to the `SheetsClient`:
  read `Config!A2:A`, find the 1-based row whose trimmed/lower-cased key matches; if found,
  `spreadsheets.values.update` on `Config!B{row}` (`RAW`); if not found, `values.append` a
  `[key, value]` row. Add `writeConfig` to the `SheetsClient` type. (This is on the lower-level
  `SheetsClient`, not the agent-facing `SheetsPort`.)

### Frontend (`web/`)
- **`web/src/api.ts`** — add `getCoordinatorPrompt()` → `{ prompt }` and
  `setCoordinatorPrompt(prompt)` → `{ prompt }` (PUT), following the existing `json<T>` helper.
- **`web/src/pages/Config.tsx`** (new) — `useState`-based page in the `NewBooking.tsx` style:
  loads the prompt on mount, `<textarea>` bound to state, a `N/1000` char counter, a **Save**
  button, and a "Saved" / error status line. Disable Save when over the limit.
- **`web/src/router.tsx`** — add a `/config` route (under `Protected`) and a
  `<Link to="/config">Config</Link>` in the nav bar.

## 7. API contract

| Method | Route | Purpose | Notes |
|---|---|---|---|
| `GET` | `/api/config/coordinator-prompt` | read current prompt | guarded; `{ prompt: string }`, `''` default |
| `PUT` | `/api/config/coordinator-prompt` | save prompt to DB + Sheet | guarded; zod-validated; body `{ prompt: string }`; returns `{ prompt }` |

## 8. Data flow

1. HR opens `/config` → `GET /api/config/coordinator-prompt` → `getConfig(db, "coordinator_prompt")`.
2. HR edits the textarea and clicks Save → `PUT /api/config/coordinator-prompt`.
3. Server validates, `setConfig(db, ...)`, then `sheetsClient.writeConfig("coordinator_prompt", …)`.
4. Next flight search reads the new value fresh from SQLite (`wire-agents.ts:74`) and the
   recommendation LLM call uses it.
5. On the next app restart, the startup Sheet read (`index.ts:136`) re-loads the **same** value
   (because step 3 wrote it back), so the edit is preserved.

## 9. Error handling

- **Validation** (missing/oversized `prompt`) → `400`, structured message (same shape as
  `dev-bookings.ts`).
- **Unauthenticated** → `401`; the React app redirects to `/login`.
- **Sheet write fails while the Sheet is configured** → `502`; response states DB was saved but the
  Sheet was not (so the operator knows the value would be lost on restart). *Fail loud over quiet
  success.* The DB write (step 2) is already committed.
- **Sheet not configured** (dev / `SKIP_SLACK` etc.) → DB-only write, `200`; no error.
- **DB / unexpected** → `500`, logged via pino (redaction unchanged).

## 10. Security & domain rules

- The prompt is **free text, no PII** — no payment-card or passport data involved; the hard PII
  rules are unaffected.
- Stored under the existing `config` key; **no booking-status writes**, so `state-machine.ts`
  invariants are untouched.
- The prompt is already treated as **untrusted input** at use-time: `recommendation.ts` runs it
  through `sanitizeText(..., 1000)` before the LLM call. Server-side validation caps length to the
  same 1000 chars so what is stored matches what is used.
- Guarded by the existing session guard; same exposure as the other `/api/*` routes.

## 11. Testing strategy (TDD per CLAUDE.md)

- **Backend route (Vitest):** `GET` returns `''` default and a previously-saved value; `PUT` writes
  the DB (`getConfig` reflects it) and calls `writeConfig` with the right key/value; oversized body
  → `400`; missing session → `401`; `writeConfig` rejection → `502` while the DB value is still set.
- **Sheets (`writeConfig`):** updates the existing `coordinator_prompt` row's column B; appends a
  new row when the key is absent; matches keys case-insensitively/trimmed (mirror `parseConfigRows`).
- **Frontend (`web/src/pages/Config.test.tsx`):** renders the loaded prompt; Save calls
  `setCoordinatorPrompt`; over-limit disables Save / shows the counter (mirror `NewBooking.test.tsx`).
- Use `superpowers:test-driven-development` per unit and `superpowers:verification-before-completion`
  before claiming pass. `state-machine-reviewer` is **not** needed (no status changes);
  `secrets-and-pii-auditor` should review the new route + Sheets code.

## 12. File layout & dependencies

- **New files:** `src/server/api/config.ts`, `web/src/pages/Config.tsx`, `web/src/pages/Config.test.tsx`.
- **Edited:** `src/server.ts` (register + `ServerDeps.sheetsClient`), `src/index.ts` (pass
  `sheetsClient`), `src/integrations/sheets.ts` (+`writeConfig` + type), `web/src/api.ts`,
  `web/src/router.tsx`.
- **No new dependencies.** Reuses Fastify, zod, `getConfig`/`setConfig`, the Sheets client, and the
  existing React/Tailwind/TanStack Router stack.

## 13. Open items / follow-ups

- If editing the other Config keys (`budget_cap_usd`, `candidate_destinations`) is later wanted, this
  tab generalizes to a small key/value config editor reusing `getConfig`/`setConfig` + `writeConfig`.
- Optional later: surface "last saved at" using the `config.updated_at` column already maintained by
  `setConfig`.
