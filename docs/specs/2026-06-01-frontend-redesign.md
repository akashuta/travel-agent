# Spec — HR web frontend redesign (light-corporate, design system + richer screens)

> **Status:** Design approved 2026-06-01 · **Owner:** Artem · **Scope source:** this spec.
> Companion plan: `docs/plans/2026-06-01-frontend-redesign.md`.
> **Track:** B (of two parallel tracks; A = `2026-06-01-slack-flight-feedback.md`). Independent files
> (Track A touches `src/`, Track B touches `web/` only).

## 1. Problem

The HR web app (`web/`, React 19 + Vite + TanStack Router/Query + Tailwind 3.4 + better-auth) works
but looks unfinished:

- **No design system.** `tailwind.config.ts` `extend` is empty; styling is ad-hoc utility classes.
  No brand color, no tokens, no shared primitives beyond a bespoke `Combobox` and a trivial
  `MetricCard`.
- **No status vocabulary.** The 15 booking statuses render as plain text — no badges/colors.
- **Thin feedback.** Loading is the literal text "Loading…"; no skeletons, empty states, toasts, or
  per-field hints/placeholders/validation. Errors are generic strings.
- **Under-informative screens.** Dashboard shows 6 static cards and ignores the `byStatus`
  breakdown the API already returns and the unused `/api/dashboard/awaiting-action` endpoint. Cards
  aren't clickable. `BookingDetail` hides most stored data (flight options, dates, coordinator,
  visa, receipt). `NewBooking` hardcodes baggage and lacks validation.

## 2. Goals

A modern, attractive, **light-corporate** interface (trust-blue `#2563EB`), aligned with 2026 best
practices, that is more informative and easier to use:

1. A **token-based design system** (CSS variables + extended Tailwind theme) — structured so a dark
   theme can be added later by swapping variables (dark **not built now**).
2. A small **UI kit** of reusable primitives (functional, ≤200 lines/file): Button, Field, Input,
   Select, Combobox (upgraded), Card, StatusBadge, Table primitives, Toast, Skeleton, EmptyState,
   Spinner, Breadcrumbs.
3. **Richer, clearer screens**: clickable/drill-down Dashboard with status distribution + action
   items; Bookings list with badges, URL-persisted filter, empty/loading states; BookingDetail that
   surfaces the full booking + a status timeline; NewBooking with hints, placeholders, examples,
   real baggage choice, and client-side validation; polished Config / Login / nav.
4. **Hints & guidance everywhere**: helper text, placeholders, examples, "no results" states.

## 3. Non-goals / out of scope (YAGNI)

- **No dark theme** in this pass (tokens make it cheap later).
- **No new backend** beyond consuming endpoints that **already exist** (`/api/dashboard/summary`,
  `/api/dashboard/awaiting-action`, `/api/dashboard/bookings-by-status`, `/api/employees`,
  `/api/bookings`, `/api/audit-log`). No API contract changes.
- **No i18n / localization** framework.
- **No role-based UI** (single HR role assumed).
- **No charting library** — status distribution is a lightweight CSS segmented bar, not a chart dep.
- **No heavy component library** (Radix/shadcn/MUI). Bespoke primitives on Tailwind (approach B1).
- **No router/data-layer rewrite** — keep TanStack Router + Query; keep the `api.ts` client shape
  (extend it only to type already-returned fields).

## 4. Confirmed decisions (2026-06-01)

| Decision | Choice |
|---|---|
| Visual direction | **Light-corporate trust-blue** — primary `#2563EB`, accent `#1D4ED8`, neutral slate surfaces |
| Theme | **Light only now**, built on CSS-variable tokens (dark later, no rewrite) |
| UI-kit approach | **B1** — bespoke primitives on Tailwind tokens (no headless lib) |
| Typography | **Inter** (`@fontsource-variable/inter`, pinned), system-ui fallback |
| Icons | **`lucide-react`** (pinned) |
| Status distribution | **CSS segmented bar** from `byStatus` (no chart dep) |
| Validation | **Client-side**, on blur + on submit, per-field hints/errors via the `Field` primitive |

## 5. Architecture

```
web/src/
  styles.css                 # @tailwind dirs + :root CSS-variable tokens (color/radius/shadow/font)
  tailwind.config.ts         # theme.extend maps Tailwind names → var(--token); Inter font family
  lib/
    status.ts                # statusTone(status) → tone; uses src booking-metrics groupings (mirrored)
    cn.ts                    # tiny className joiner (no dep)
  components/ui/             # the kit — each file one primitive, ≤200 lines, pure functions
    Button.tsx Field.tsx Input.tsx Select.tsx Combobox.tsx Card.tsx
    StatusBadge.tsx Table.tsx Toast.tsx (+ToastProvider) Skeleton.tsx EmptyState.tsx
    Spinner.tsx Breadcrumbs.tsx
  components/                # app-level (existing): MetricCard (reworked), Protected
  pages/                     # redesigned screens (same routes)
```

- **Tokens.** Semantic CSS variables in `:root` (`--bg`, `--surface`, `--border`, `--text`,
  `--text-muted`, `--primary`, `--primary-fg`, `--success/warning/danger` + `-bg` variants, radii,
  shadows). `tailwind.config.ts` `extend.colors` references `var(--token)` so utilities like
  `bg-surface text-text border-border` work. Dark theme later = a `:root[data-theme=dark]` block.
- **Toasts.** A `ToastProvider` at the router root exposes `useToast()`; success/error feedback on
  mutations (create booking, save config) replaces inline strings.
- **Status tone.** `web/src/lib/status.ts` maps each of the 15 statuses to a tone
  (`success|warning|danger|info|neutral`) reusing the groupings in `src/config/booking-metrics.ts`
  (mirrored as a small const to avoid a cross-package import). `StatusBadge` renders the tone.
- **Data.** Extend `web/src/api.ts` types only to expose already-returned fields (e.g. `byStatus`,
  `awaiting-action` lists, fuller `Booking` fields, audit entries). Add typed wrappers for the two
  unused dashboard endpoints. No backend change.

## 6. Components / screens

All functional, ≤200 lines/file, exact-pinned deps, no inline comments. Accessibility: real
`<label htmlFor>`, focus rings (`ring-2 ring-offset-2`), `aria-*` on interactive primitives.

### UI kit (`components/ui/`)
- **Button** — variants `primary|secondary|outline|ghost|danger`, sizes `sm|md`, `loading` (spinner
  + disabled), icon slot.
- **Field** — composes label + optional hint + control + per-field error; wires `htmlFor`/`aria-describedby`.
- **Input / Select** — token-styled, focus ring, error state; used inside `Field`.
- **Combobox** — upgrade the existing one: token styles, **"No results" row**, clear button,
  keep keyboard nav + a11y already present.
- **Card** — `surface` bg, border, `rounded-lg`, `shadow-sm`; optional header/footer slots.
- **StatusBadge** — tone → bg/fg/dot; pill shape; used in tables, detail, dashboard.
- **Table** — `Table/THead/TBody/TR/TD` primitives: sticky header, row hover, zebra optional,
  responsive wrapper.
- **Toast + ToastProvider** — top-right, auto-dismiss, `success|error|info`, dismissable, a11y live region.
- **Skeleton / Spinner / EmptyState** — replace "Loading…"; EmptyState has icon + message + optional CTA.
- **Breadcrumbs** — for detail pages.

### Screens (`pages/`)
- **Dashboard** — metric cards become **clickable** (navigate to `/bookings?status=…`); add a
  **status-distribution segmented bar** from `byStatus`; add an **"Action items"** panel from
  `/api/dashboard/awaiting-action` (awaitingEmployee / awaitingCoordinator lists with quick links);
  brief metric explanations; skeletons + empty/error states.
- **Bookings** — `StatusBadge` column; filter as a **segmented control / Select persisted in URL
  search params** (TanStack Router `validateSearch`); row hover → detail; `EmptyState` when none;
  `Skeleton` rows while loading; basic client-side pagination for long lists.
- **BookingDetail** — `Breadcrumbs`; a header with route + `StatusBadge`; a detail `Card` exposing
  the **currently hidden** fields (airports, dates, baggage, selected option / flight options,
  assigned coordinator, visa requirement details, receipt) guarded by presence; a **status
  timeline** rendered from the audit log; graceful empty/error states.
- **NewBooking** — every field wrapped in `Field` with **hint + placeholder + example**; expose
  **baggage** as a real `Select` (replace hardcoded `none`); **client-side validation** (departure ≠
  destination, `dateFrom ≥ today`, passport `^[A-Z]{2}$`); disabled submit until valid; **success
  toast** + redirect; combobox "no results".
- **Config** — token styling, char counter, **placeholder + example** coordinator prompt, **save
  toast** (replace inline "Saved").
- **Login** — centered `Card`, branded, focus rings, inline error in `Field`.
- **Nav / root layout** — app name + small logo mark, **active-link styling**, **logout button**
  (wire existing `signOut`), responsive (collapse on narrow widths).

## 7. Verification

- **`webapp-testing` (Playwright):** with backend on `:3000` and Vite on `:5173` (already running),
  capture **before/after screenshots** per screen into `docs/screenshots/`; assert key elements
  render (badges, empty states, toast on create). Scripted via the skill's `with_server.py` helper.
- **`theme-factory`:** lock the trust-blue palette + Inter pairing; export the token values applied
  in `styles.css`; produce a one-screen theme preview screenshot for sign-off.
- **Vitest + RTL:** keep/extend existing tests (Combobox selection, NewBooking fields); add tests
  for validation (departure≠destination, date, passport regex), StatusBadge tone mapping, Toast.
- **`superpowers:verification-before-completion`** before "done": `pnpm -C web build` +
  `pnpm -C web test` (or repo scripts), paste output; Playwright screenshots attached.

## 8. Risks / constraints

- **File-size cap (≤200 lines).** Splitting pages into the UI kit keeps each file small; watch
  `BookingDetail`/`Dashboard` — extract sub-sections into local components if they approach the cap.
- **Token migration.** Introduce tokens first; migrate screens incrementally so the app stays green
  at every step (TDD/visual check per screen).
- **No backend drift.** Only consume existing endpoints; if a field isn't returned, surface "—"
  rather than changing the API (any API change is out of scope and would move to a separate spec).
- **New deps** (`lucide-react`, `@fontsource-variable/inter`) pinned exact, added to `web/package.json`.

## 9. Out of scope / future

- Dark theme toggle (tokens ready).
- Per-employee analytics view (`/api/employees` exists) and date-range dashboard filters.
- Server-side pagination/sorting for very large booking volumes.
- Editing/cancelling a booking from the UI (read-only detail for now).
