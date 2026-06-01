# Spec: New-booking autocomplete (Slack users + cities/airports)

> **Status:** Design approved 2026-06-01 · **Owner:** Artem · **Scope source:** this spec.
> Companion plan: `docs/plans/2026-06-01-newbooking-autocomplete.md`.

## 1. Summary

Replace the three free-text inputs on the HR web **New booking** form
(`web/src/pages/NewBooking.tsx`) — **employee**, **departure city**, **destination** — with
**filter-as-you-type comboboxes**:

- **Employee** — a dropdown of real Slack workspace members (name shown, Slack ID submitted),
  fetched from a new `GET /api/slack/users` backed by a new `SlackPort.listUsers()` (`users.list`).
- **Departure city / Destination** — a dropdown of the in-app airport catalogue
  (`AIRPORT_CATALOGUE`, 94 cities), fetched from a new `GET /api/airports`. The **canonical city
  name is submitted** (e.g. `Kyiv`), so the existing backend airport resolver is unchanged.

Both lists are small, so the frontend fetches each once (TanStack Query) and filters client-side.

## 2. Goals

- HR picks an employee by **name** instead of pasting a Slack ID.
- HR picks departure/destination from a **known city list**, with the value still being the
  canonical city name the resolver already understands.
- One reusable `<Combobox>` component, no new dependencies, functional style, ≤200 lines/file, TDD.

## 3. Non-goals / out of scope (YAGNI)

- **No server-side search** — lists are small; filter on the client.
- **No backend cache** for `users.list` — TanStack Query caches per session; revisit only if slow.
- **No change to the airport resolver or the booking pipeline** — the city field still submits a
  canonical name string.
- **No free-text fallback** for the employee field (see §4) — the field is disabled when the Slack
  list is unavailable.
- **No cascading queries** (destination list does not depend on departure).

## 4. Confirmed decisions (2026-06-01)

| Decision | Choice |
|---|---|
| Slack user source | **All active workspace members** via `users.list` (exclude bots, deactivated, `USLACKBOT`) |
| Slack scope | `users:read` — **already granted** on the Slack app |
| When Slack is unavailable (dev/`SKIP_SLACK`) | **Require Slack** — `GET /api/slack/users` returns **503**; the employee combobox renders **disabled** with a hint |
| City field submit value | **Canonical city name** (resolver unchanged) |
| Filtering | **Client-side**, list fetched once per field |
| Combobox component | **Custom lightweight** component, no new dependency |

## 5. Architecture

No new service. The existing Fastify app gains two guarded GET routes and one new `SlackPort`
method; the existing Slack port is threaded into `buildServer` from `boot()` (mirroring how
`sheetsClient?` is already threaded). The React app gains one reusable component and swaps three
inputs.

```
Browser (New booking form)
  │  on mount: GET /api/airports        (always available, static catalogue)
  │            GET /api/slack/users      (200 when Slack wired, else 503)
  ▼
Fastify
  ├── GET /api/airports     → AIRPORT_CATALOGUE → [{ city, country, iata }]
  └── GET /api/slack/users  → slackPort.listUsers() → [{ id, name }]   (503 if slackPort absent)
           │
           └── SlackPort.listUsers() → app.client.users.list (cursor-paginated, filtered)
```

Read path for the booking itself is unchanged: the form still POSTs `employeeSlackId`,
`departureCity`, `destination` strings to `POST /api/bookings`.

## 6. Components

All backend functional (no classes/mutations), ≤200 lines/file, exact-pinned deps.

### Backend
- **`SlackPort.listUsers()`** in `src/integrations/ports.ts` + `src/integrations/wire.ts`:
  `listUsers(): Promise<readonly { id: string; name: string }[]>`. Implemented over
  `deps.app.client.users.list` with **recursive cursor pagination** (no `let`/`push`), filtering
  `is_bot`, `deleted`, `id === 'USLACKBOT'`, name = `profile.display_name || real_name || name`.
  On failure: `logger.warn` + return `[]` (mirrors `getUserProfile`'s try/catch fallback).
- **`src/server/api/airports.ts`** — `registerAirportsRoutes(app, { guard })`:
  `GET /api/airports` → `{ airports: [{ city, country, iata }] }` from `AIRPORT_CATALOGUE`
  (pure map). Guarded. (Stateless — intentionally takes no `db`.)
- **`src/server/api/slack-users.ts`** — `registerSlackUsersRoutes(app, { guard, slackPort? })`:
  `GET /api/slack/users` → if `slackPort` present, `{ users: await slackPort.listUsers() }` (200);
  else **503** `{ error: 'slack not connected' }`. Guarded. (Stateless — no `db`.)
- **Wiring** — `src/server.ts`: add `slackPort?: SlackPort` to `ServerDeps`, import `SlackPort`,
  register both modules inside the existing auth block. `src/index.ts`: build
  `const slackPort = slackApp ? buildSlackPort({ app: slackApp, logger, coordinatorChannelId: requireCoordinatorChannel(env) }) : undefined;`
  (after line 148) and pass `slackPort` into `buildServer({ … })`. Import `buildSlackPort` from
  `./integrations/wire.js`.

### Frontend (`web/`)
- **`web/src/components/Combobox.tsx`** (new) — props
  `{ options: { value: string; label: string }[]; value: string; onChange: (v: string) => void; placeholder?: string; disabled?: boolean }`.
  A text input that filters `options` by label (case-insensitive substring), shows a dropdown of
  matches, and calls `onChange(option.value)` on click; the input displays the selected option's
  label. `useState` + Tailwind, in the style of `NewBooking.tsx`. Selection-only (the submitted
  value is always a real option value, never raw typed text).
- **`web/src/api.ts`** — `slackUsers()` → `{ users: { id: string; name: string }[] }`;
  `airports()` → `{ airports: { city: string; country: string; iata: string[] }[] }`.
- **`web/src/pages/NewBooking.tsx`** — `useQuery(['slack-users'], api.slackUsers)` and
  `useQuery(['airports'], api.airports)`. Render `<Combobox>` for employee (label=name,
  value=id), departureCity and destination (label=`"<city> — <country> (<iata join '/'>)"`,
  value=city). Keep date + passport as plain inputs. Employee combobox is **disabled** when the
  slack-users query errors (503) with a hint "Slack not connected — cannot list employees".
  `QueryClientProvider` already wraps the app in `main.tsx`, so no extra provider is needed.

## 7. API contract

| Method | Route | Purpose | Response |
|---|---|---|---|
| `GET` | `/api/airports` | city/airport catalogue | `{ airports: [{ city, country, iata }] }` (guarded) |
| `GET` | `/api/slack/users` | workspace members | `{ users: [{ id, name }] }` (200) or `{ error }` (503) (guarded) |

`POST /api/bookings` is **unchanged** — same `employeeSlackId` / `departureCity` / `destination`
string fields.

## 8. Data flow

1. Form mounts → two `useQuery` fetches (`/api/airports`, `/api/slack/users`).
2. Airports resolve → city comboboxes populated. Slack users resolve → employee combobox populated;
   on 503 the employee field is disabled with a hint.
3. User types → client-side label filter → picks an option → `form.employeeSlackId` = Slack id,
   `form.departureCity` / `form.destination` = canonical city name.
4. Submit → `POST /api/bookings` exactly as today → backend resolver maps city → IATA.

## 9. Error handling

- `GET /api/slack/users` → **503** when `slackPort` is absent (dev/`SKIP_SLACK`); the route never
  throws. `listUsers()` internal failure → returns `[]` (200 with empty list) after a logged warn.
- Frontend: slack-users query error → employee combobox disabled + hint; airports query is
  effectively always 200 (static). A failed airports fetch → empty city options (comboboxes show
  "no matches"); the form remains usable for the other fields.
- Guarded routes → **401** without a session (existing `requireSession`).

## 10. Security & domain rules

- New data is **non-PII**: Slack user **id + display name** only (no email, no profile beyond name);
  city names are public. No payment-card or passport data touched.
- Slack names come from an external API → already wrapped by the port boundary; they are rendered as
  React text (auto-escaped), not passed to any LLM. No `sanitize`/XML-wrapping needed for display.
- Both routes are behind the existing session guard; same exposure as other `/api/*`.
- No booking-status writes; `state-machine.ts` untouched.

## 11. Testing strategy (TDD)

- **`SlackPort.listUsers`** (`tests/integrations/slack-list-users.test.ts`): mock
  `app.client.users.list` returning two pages; assert pagination concatenation, filtering of
  `is_bot`/`deleted`/`USLACKBOT`, name fallback order, and `[]` on thrown error.
- **`GET /api/airports`** (`tests/server/api-airports.test.ts`): returns the catalogue shape and a
  known entry (e.g. `Kyiv`/`UA`/`KBP`); 401 via deny-guard.
- **`GET /api/slack/users`** (`tests/server/api-slack-users.test.ts`): 200 + mapped users when
  `slackPort` present; **503** when `slackPort` undefined; 401 via deny-guard.
- **Wiring** (`tests/server/server-wiring.test.ts`): `/api/airports` and `/api/slack/users` return
  401 without a session.
- **`Combobox`** (`web/src/components/Combobox.test.tsx`): filters by typed text; clicking an option
  calls `onChange` with its value; `disabled` prevents interaction.
- **`NewBooking`** (`web/src/pages/NewBooking.test.tsx`): with mocked `api.airports`/`api.slackUsers`
  renders comboboxes and lets you pick an employee + city; employee disabled on slack 503.
- `superpowers:test-driven-development` per unit; `superpowers:verification-before-completion` before
  claiming pass. `secrets-and-pii-auditor` reviews the new Slack/route code.

## 12. File layout & dependencies

- **New:** `src/server/api/airports.ts`, `src/server/api/slack-users.ts`,
  `web/src/components/Combobox.tsx` (+ tests for each).
- **Edited:** `src/integrations/ports.ts`, `src/integrations/wire.ts`, `src/server.ts`,
  `src/index.ts`, `web/src/api.ts`, `web/src/pages/NewBooking.tsx` (+ its test),
  `tests/server/server-wiring.test.ts`.
- **No new dependencies.** Reuses Fastify, the Slack Bolt client, `AIRPORT_CATALOGUE`,
  React/TanStack Query/Tailwind.

## 13. Follow-ups

- Optional TTL cache for `users.list` if a large workspace makes the fetch slow.
- Optional: show employee avatars / sort by name; group cities by region.
- Optional: a free-text fallback toggle for the employee field if non-Slack bookings are ever needed.
- **Tech debt (pre-existing):** `src/index.ts` is over the 200-line cap (267 lines; was 263 before this feature). Extract the port-construction block in `boot()` (`buildSlackPort`/`buildJobsPort`/`buildSheetsPort` assembly) into a `src/integrations/build-runtime-ports.ts` helper to bring it back under the cap. Out of scope here (this feature only added 4 wiring lines); tracked for a focused follow-up.
