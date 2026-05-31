# Spec: HR Frontend MVP (reporting + intake)

> **Status:** Design approved 2026-05-31 · **Owner:** Artem · **Scope source:** this spec.
> Companion plan: `docs/plans/2026-05-31-hr-frontend-mvp.md` (written after this spec is approved).

## 1. Summary

An internal, authenticated **React web app for HR** that lets HR staff log in, create/fill
booking requests, browse bookings in a table, and view reporting dashboards (counts of
bookings, planned reservations, employees who haven't responded, escalations, etc.).

It is served by the **existing Fastify service** — no new backend service. The app reads
live data from **SQLite** and creates bookings through the **same agent flow** the Google
Sheet intake uses today. Slack (Bolt socket mode) remains the **coordinator** UI; this web
app is strictly the **HR** intake + reporting surface. The Google Sheet stays in parallel.

## 2. Goals

- HR can authenticate (email + password, invite-only) and reach an HR-only UI.
- HR can **create a booking request** via a form; it kicks off the existing agent graph
  (same effect as a `trigger=start` row or `POST /dev/bookings`).
- HR can **list/filter/search** bookings and open a **detail view** with the audit timeline.
- HR can **edit a small set of non-status fields** on a booking (notes, assigned coordinator).
- HR can view **dashboards**: totals, by-status, planned reservations, "awaiting employee",
  "awaiting coordinator", escalations, purchased.
- All of this on a **minimal, functional stack** consistent with the repo (Node 22, TS strict,
  functional style, exact-version deps, ≤200 lines/file).

## 3. Non-goals / out of scope (YAGNI for the MVP)

- **Real ticket purchase via Duffel (`orders.create`)** — separate future track; gated on the
  "no payment-card data" decision (see `docs/how-to-run-local-ru.md` §8 and the prior analysis).
- **Changing booking status from the UI** — status writes stay exclusively in `state-machine.ts`.
- **Roles / RBAC / multi-tenant** — one HR role; everyone who logs in sees the same UI.
- **Self-service password reset by email / magic-link** — needs SMTP; admin resets for now.
- **Open self-signup** — signup is disabled; users are provisioned by an admin.
- **Real-time push (websockets)** — freshness via TanStack Query refetch/polling.
- **Retiring the Google Sheet** — it remains a parallel intake/reporting surface.

## 4. Confirmed decisions (2026-05-31)

| Decision | Choice |
|---|---|
| MVP scope | Reporting + intake only (no real booking) |
| Reporting data source | SQLite (the app DB) |
| Auth | Better Auth, email + password, **invite-only** (admin-provisioned) |
| Topology | Reuse the existing Fastify service; serve the React static build from it |

## 5. Architecture

Single Fastify service (`src/server.ts` + `boot()` in `src/index.ts`) gains:

1. **Better Auth** mounted at a catch-all `/api/auth/*` route. It owns its **own** SQLite
   tables (`user`, `session`, `account`, `verification`) via a dedicated migration in
   `src/db/migrations/`. These are **not** entangled with the bookings schema or
   `state-machine.ts`.
2. **`/api/*` application routes** (read + intake), each behind a `preHandler` session guard.
   `/health` stays public; the old dev-only `/dev/bookings` is unchanged (still dev-only).
3. **Static serving** of the built React SPA (`@fastify/static` from `web/dist`), with an
   SPA fallback so client-side routes resolve to `index.html`. API routes take precedence.

Frontend lives in a new pnpm workspace package **`web/`**: React 19 + TypeScript strict +
Vite + TanStack Query + TanStack Router + Tailwind. Sessions are cookie-based; the client
sends `credentials: 'include'`.

```
Browser (React SPA, web/)
   │  cookie session
   ▼
Fastify (existing service)
   ├── /api/auth/*        → Better Auth handler  → auth tables (SQLite)
   ├── /api/*  (guarded)  → reporting/intake     → bookings + audit (SQLite)
   ├── /health (public)
   └── static web/dist    → SPA fallback
```

## 6. Components

All backend code is functional (no classes), pure where possible, ≤200 lines/file, exact-version deps.

### Backend
- **`src/db/reporting.ts`** — read/aggregate query helpers over better-sqlite3:
  `listBookings(db, filters)`, `getBookingDetail(db, id)`, `countByStatus(db)`,
  `listAwaitingAction(db)`, `getAuditLog(db, bookingId)`, `listEmployees(db)`.
  Read-only; no status writes.
- **`src/integrations/auth.ts`** — `buildAuth(db, env)` returning a `betterAuth({...})`
  instance configured with the better-sqlite3 database, `emailAndPassword.enabled = true`,
  signup disabled, `trustedOrigins` from env, `secret = env.BETTER_AUTH_SECRET`.
- **`src/server/auth-guard.ts`** — a Fastify `preHandler` that calls
  `auth.api.getSession({ headers: fromNodeHeaders(req.headers) })` and replies 401 when absent;
  attaches the user to the request otherwise.
- **`src/server/api/bookings.ts`** — `GET /api/bookings`, `GET /api/bookings/:id`,
  `POST /api/bookings`, `PATCH /api/bookings/:id`.
- **`src/server/api/dashboard.ts`** — `GET /api/dashboard/summary`, `/bookings-by-status`,
  `/awaiting-action`.
- **`src/server/api/audit.ts`** — `GET /api/audit-log?bookingId=`, `GET /api/employees`.
- **Wiring** — `buildServer` registers `@fastify/cors` (locked origin, credentials), the
  `/api/auth/*` catch-all, the guarded `/api/*` modules, and `@fastify/static`. `boot()`
  passes `auth` + `runBooking` into the server. A small **seed script**
  (`src/cli/seed-hr-user.ts`, `pnpm web:seed-user`) provisions HR users.
- **Zod schemas** for request/response validation, colocated with each route module
  (reuse the existing zod patterns from `src/server/dev-bookings.ts` and `src/config/env.ts`).

### Frontend (`web/`)
- **Pages:** `Login`, `Dashboard`, `Bookings` (table + filters + search), `BookingDetail`
  (summary + audit timeline), `NewBooking` (intake form).
- **Data layer:** one TanStack Query hook per endpoint; Better Auth React client
  (`better-auth/react`) for session/login/logout.
- **Routing:** TanStack Router with an auth guard that redirects to `/login` when no session.
- **UI:** Tailwind; minimal accessible components (headless primitives), no heavy framework.

## 7. API contract (MVP)

| Method | Route | Purpose | Notes |
|---|---|---|---|
| `GET`/`POST` | `/api/auth/*` | Better Auth (sign-in, sign-out, get-session) | public (auth handler) |
| `GET` | `/api/bookings` | list with filters `status`, `employeeId`, `from`, `to`, `q` | guarded |
| `GET` | `/api/bookings/:id` | single booking detail | guarded |
| `POST` | `/api/bookings` | create booking → `insertBooking` + `runBooking` | guarded; zod-validated |
| `PATCH` | `/api/bookings/:id` | edit **non-status** fields only (`notes`, `assignedCoordinator`) | guarded; via `updateBookingFields` |
| `GET` | `/api/dashboard/summary` | headline counts | guarded |
| `GET` | `/api/dashboard/bookings-by-status` | count per status | guarded |
| `GET` | `/api/dashboard/awaiting-action` | bookings needing employee/coordinator action | guarded |
| `GET` | `/api/audit-log?bookingId=` | audit trail for a booking | guarded |
| `GET` | `/api/employees` | distinct employees with ≥1 booking (filter dropdown) | guarded |
| `GET` | `/health` | health check | public (unchanged) |

`POST /api/bookings` request body mirrors `src/server/dev-bookings.ts` (employeeSlackId,
departureCity, destination, dateFrom, optional dateTo/returnDate, passportCountry `length 2`,
baggageOutbound enum, baggageReturn default `none`) plus optional intake fields already in the
booking schema (returnCity, airport prefs, plus1, ppApproved, notes, assignedCoordinator).
It returns `{ bookingId, status }`.

## 8. Dashboard metric → status mapping

| Metric | Statuses |
|---|---|
| Total bookings | all 15 statuses |
| Planned reservations (in-flight / non-terminal) | Pending, PP approval pending, Awaiting confirmation, Searching, +1 — manual handling, Price flag — awaiting coordinator, Visa escalation, Awaiting employee, Self-purchase — awaiting receipt, Self-purchased — awaiting reimbursement, Awaiting purchase, Escalated |
| Employees who haven't responded | Awaiting confirmation, Awaiting employee |
| Awaiting coordinator action | PP approval pending, Price flag — awaiting coordinator, Visa escalation, Awaiting purchase |
| Escalated / needs attention | Escalated, Visa escalation, +1 — manual handling |
| Purchased | Purchased |
| Cancelled | Cancelled |
| Declined by employee | Declined by employee |

The status set is the source of truth in `src/services/state-machine.transitions.ts`; the
mapping above lives in one shared constant on the backend so the dashboard and any later
consumer agree.

## 9. Data flow

1. HR opens the app → React (served by Fastify) checks the session (`/api/auth/get-session`).
   No session → redirect to `/login`.
2. Login → `POST /api/auth/sign-in/email` → Better Auth sets the session cookie.
3. Dashboard → `GET /api/dashboard/summary` → `reporting.ts` aggregates from SQLite.
4. New booking → `POST /api/bookings` → zod-validate → `insertBooking` + `runBooking`
   (`graph.invoke(initialBookingState(booking))`, exactly like the dev endpoint), which
   advances the agent flow (Slack DM to the employee, etc.). Returns `{ bookingId, status }`.
5. Booking detail → `GET /api/bookings/:id` + `GET /api/audit-log?bookingId=`.
6. Edit → `PATCH /api/bookings/:id` → `updateBookingFields` (status field is absent from
   the patch map, so the state-machine invariant holds).

## 10. Error handling

- **Validation** → 400 with a structured message (same shape as `dev-bookings.ts`).
- **Unauthenticated** → 401; the React app redirects to `/login`.
- **Not found** → 404.
- **DB / unexpected** → 500, logged via pino (with redaction, see §11).
- `POST /api/bookings` **awaits** the synchronous portion of the graph (like the dev
  endpoint). Downstream/async agent failures surface as booking **status / escalation**, not
  as a failed POST. (A later improvement could enqueue via BullMQ and return immediately.)

## 11. Security & domain rules

- **No payment-card data, no passport data beyond the 2-letter ISO code.** The intake form
  collects only existing booking columns; `passportCountry` is validated `length 2`.
- **Better Auth stores only** email + password hash + sessions — no card or passport data;
  the hard PII rules are unaffected.
- **pino redaction** is extended to cover auth headers, the session cookie, and
  `BETTER_AUTH_SECRET`. The secret is loaded via `src/config/env.ts` (zod) and never logged.
- **CORS / `trustedOrigins`** are locked to the React app origin; cookies are
  `httpOnly`, `secure` (in production), `sameSite`.
- **Status changes go only through `state-machine.ts`.** The UI cannot set status; `PATCH`
  is restricted to non-status fields via `updateBookingFields`.
- **Auth is invite-only:** public signup is disabled; HR users are seeded/provisioned by an
  admin via `pnpm web:seed-user`.

## 12. Testing strategy (TDD per CLAUDE.md)

- **Backend (Vitest):** `reporting.ts` against a seeded in-memory/temp SQLite (counts and
  filters); route tests for the auth guard (401 without a session), validation (400 on bad
  body), and the create path (insert + `runBooking` with a stubbed graph); a Better Auth
  sign-in/get-session smoke test.
- **Frontend (Vitest + Testing Library):** page/component tests with the API mocked
  (login redirect, dashboard render, bookings table filters, intake form submit).
- Use `superpowers:test-driven-development` for each unit and
  `superpowers:verification-before-completion` before claiming anything passes.

## 13. File layout & dependencies

- **Workspace:** add a root pnpm workspace (`pnpm-workspace.yaml`) with `web/`. The backend
  stays at the repo root; built frontend assets land in `web/dist` and are served by Fastify.
- **New backend deps (exact-pinned):** `better-auth`, `@fastify/static`, `@fastify/cors`.
  Confirm `better-sqlite3` is allowlisted in `pnpm.onlyBuiltDependencies` so the Better Auth
  CLI's native build works (it already runs in this repo; this is the same class of
  pnpm native-rebuild friction to watch for).
- **New frontend deps (exact-pinned):** `react`, `react-dom`, `@tanstack/react-query`,
  `@tanstack/react-router`, `better-auth` (client), `tailwindcss`, `vite`, plus dev/test deps.
- **New env keys** (via `src/config/env.ts`, zod; documented in `.env.example`):
  `BETTER_AUTH_SECRET` (required), `WEB_ORIGIN` / trusted origin(s), optional `WEB_DIST_PATH`.

## 14. Open items / follow-ups (post-MVP)

- Real Duffel booking track (`orders.create`) and the card-data-rule decision.
- Enqueue booking creation via BullMQ instead of awaiting the graph in the request.
- Password reset / magic-link once SMTP is available.
- Roles/RBAC if non-HR users ever need scoped access.
- Decide the long-term fate of the Google Sheet (parallel vs retire).
