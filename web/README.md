# HR Web App

An authenticated React (Vite + TanStack) frontend for HR staff, served by the existing
Fastify service. It reads live data from SQLite and creates booking requests through the
**same agent flow** the Google Sheet intake uses. Scope is **reporting + intake only** —
real ticket purchase (`orders.create`) and any booking-status changes are out of scope
(status writes stay in `src/services/state-machine.ts`). See
`docs/specs/2026-05-31-hr-frontend-mvp.md` §3.

## Routes

| Path | Page |
|---|---|
| `/login` | Email + password sign-in (invite-only) |
| `/` | Dashboard — totals, by-status, awaiting-employee/coordinator, escalations, purchased |
| `/bookings` | Bookings table (filter by status / employee) |
| `/bookings/$id` | Booking detail + audit timeline |
| `/new` | New booking request (kicks off the agent graph) |

## Prerequisites

1. A working backend `.env` (see the root `.env.example` and `PROJECT_STATUS.md` §5).
2. Set **`BETTER_AUTH_SECRET`** in `.env` — auth boot fails without it. Generate one:
   ```bash
   openssl rand -base64 32
   ```
3. Signup is disabled (invite-only). Provision an HR user from the repo root:
   ```bash
   pnpm web:seed-user hr@example.com 'pw-12345678' 'HR'   # <email> <password> [name]
   ```

## Run in development (two processes)

```bash
pnpm dev                 # backend on http://localhost:3000
pnpm --filter web dev    # frontend on http://localhost:5173 (proxies /api → :3000)
```

Open <http://localhost:5173> and log in. `WEB_ORIGIN` (default `http://localhost:5173`)
must match the dev origin so auth cookies and CORS line up.

## Run as a single served app (production-style)

```bash
pnpm --filter web build  # emits web/dist
pnpm dev                 # backend serves web/dist at WEB_DIST_PATH (default ./web/dist)
```

Open the backend origin (<http://localhost:3000>) — the SPA is served from there.

## Manual smoke checklist

1. Visit the app unauthenticated → redirected to `/login`.
2. Log in with the seeded HR user → land on the dashboard with metric cards.
3. Create a booking on `/new` (real employee Slack id — a fake id fails
   `conversations.open` with `user_not_found`; see `PROJECT_STATUS.md` §5).
4. The new booking appears in the `/bookings` table and the dashboard counts update.
5. The employee receives the Slack DM — identical to the Google Sheet intake path.
