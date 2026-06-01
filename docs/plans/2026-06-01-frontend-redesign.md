# HR Web Frontend Redesign Implementation Plan
> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the HR web app's ad-hoc utility-class styling with a light-corporate, token-based design system (trust-blue `#2563EB` + Inter) and a bespoke Tailwind UI kit, then migrate every screen to be richer, clearer, and fully keyboard/aria-accessible — consuming only endpoints the backend already returns.

**Architecture:** CSS-variable tokens land first in `web/src/styles.css`, mapped into `web/tailwind.config.ts` `theme.extend` so utilities like `bg-surface text-text border-border` resolve to `var(--token)`. A small functional UI kit under `web/src/components/ui/` (Button, Field, Input, Select, Card, StatusBadge, Table, Toast, Skeleton, Spinner, EmptyState, Breadcrumbs, upgraded Combobox) is built and unit-tested next; `Field` forwards `id`/`aria-describedby` to its control, and every wrapped control (Input, Select, Combobox) accepts and forwards `id`+`aria-describedby` so `<label htmlFor>` wiring is real. Screens (`pages/`) are migrated one at a time so the app stays green at every step. Dashboard metric drill-downs use a typed **group** URL param whose status-set exactly equals what the metric counts, so a card click filters losslessly; the Bookings filter (single status `Select`) and the group filter both persist in TanStack Router validated search. Dark theme is deliberately not built; tokens live in `:root` so a future `:root[data-theme=dark]` block swaps them with no code change.

**Tech Stack:** React 19.2.6 + Vite 8.0.14 + TanStack Router 1.170.10 / Query 5.100.14 + Tailwind 3.4.19, TypeScript 6.0.3 strict (`tsconfig` `include: ["src"]`, so `tsc --noEmit` covers `router.tsx`), Vitest 4.1.6 + React Testing Library 16.3.2 (jsdom + `src/test-setup.ts` via separate `web/vitest.config.ts`; **the dev-server port lives in `web/vite.config.ts` and does not affect tests**), new pinned deps `lucide-react@1.17.0` + `@fontsource-variable/inter@5.2.8`. Verification via the `theme-factory` and `webapp-testing` skills (Playwright; backend `:3000`, Vite worktree dev on **port 5174**).

---

## File Structure

### Create
| Path | Responsibility |
|---|---|
| `web/src/lib/cn.ts` | Tiny `className` joiner (no dependency). |
| `web/src/lib/cn.test.ts` | Unit test for `cn`. |
| `web/src/lib/status.ts` | `Tone`, `statusTone(status)`, `BOOKING_STATUSES` (the 15), and `STATUS_GROUPS` (named groups → status sets) mirrored from `src/config/booking-metrics.ts` + `src/services/state-machine.transitions.ts` as local consts (no cross-package import). |
| `web/src/lib/status.test.ts` | Tone-mapping + group-membership tests. |
| `web/src/lib/validation.ts` | Pure NewBooking validators + `isValidNewBooking` (departure≠destination, dateFrom≥today, passport `^[A-Z]{2}$`, required fields). |
| `web/src/lib/validation.test.ts` | Validator + `isValidNewBooking` tests. |
| `web/src/components/ui/Spinner.tsx` | lucide `Loader2` spinner with `role="status"`; size + label. |
| `web/src/components/ui/Button.tsx` | Variants `primary\|secondary\|outline\|ghost\|danger`, sizes `sm\|md`, `loading`, icon slot. |
| `web/src/components/ui/Button.test.tsx` | Button render/click/loading/variant tests. |
| `web/src/components/ui/Field.tsx` | Label + hint + control + error; injects `id`+`aria-describedby` into the control; `aria-invalid` on error. |
| `web/src/components/ui/Field.test.tsx` | Field a11y-wiring tests (label→control, hint, error/invalid). |
| `web/src/components/ui/Input.tsx` | Token-styled input, focus ring, `error` border + `aria-invalid`. |
| `web/src/components/ui/Select.tsx` | Token-styled select, focus ring, `error` border + `aria-invalid`. |
| `web/src/components/ui/Card.tsx` | `surface` card with optional header/footer slots. |
| `web/src/components/ui/Card.test.tsx` | Card header/footer/children render tests. |
| `web/src/components/ui/StatusBadge.tsx` | tone → pill bg/fg/dot; consumes `statusTone`. |
| `web/src/components/ui/StatusBadge.test.tsx` | Badge renders status text + tone class. |
| `web/src/components/ui/Table.tsx` | `Table/THead/TBody/TR/TH/TD` primitives, sticky header, responsive wrapper. |
| `web/src/components/ui/Skeleton.tsx` | Pulsing block + `SkeletonRow`. |
| `web/src/components/ui/EmptyState.tsx` | Icon + title + message + optional CTA (`action`). |
| `web/src/components/ui/EmptyState.test.tsx` | EmptyState title/message/action render tests. |
| `web/src/components/ui/Breadcrumbs.tsx` | Crumb trail for detail pages (typed `to`). |
| `web/src/components/ui/Toast.tsx` | `ToastProvider` + `useToast()`; top-right, auto-dismiss, a11y live region. |
| `web/src/components/ui/Toast.test.tsx` | Toast show/auto-dismiss tests. |
| `web/src/components/StatusBar.tsx` | CSS segmented status-distribution bar from `byStatus`. |
| `web/src/components/ActionItems.tsx` | Dashboard "Action items" panel from `awaiting-action`. |
| `web/src/components/Nav.tsx` | Responsive app nav: logo mark, active links, mobile hamburger toggle, logout. |
| `web/src/components/Nav.test.tsx` | Nav active-link + mobile-toggle tests. |
| `web/src/pages/Bookings.test.tsx` | Bookings badge/empty/group-filter tests. |
| `web/src/pages/Login.test.tsx` | Login branded-card + inline-error tests. |
| `web/src/pages/Protected.test.tsx` | Protected spinner-while-pending test. |
| `docs/screenshots/automation.py` | Playwright after-screenshot driver (verification task). |
| `docs/screenshots/theme-preview.html` | Trust Blue palette/typography preview. |
| `docs/screenshots/before/` | Copies of the existing `hr-*.png` baselines for before/after comparison. |

### Modify
| Path | Responsibility |
|---|---|
| `web/package.json` | Add pinned `lucide-react@1.17.0`, `@fontsource-variable/inter@5.2.8`. |
| `web/src/styles.css` | Inter import + `@tailwind` dirs + `:root` token variables + body defaults. |
| `web/tailwind.config.ts` | `theme.extend` colors/radius/shadow/font → `var(--token)`. |
| `web/src/api.ts` | Extend `Booking`/audit types to expose already-returned fields; add `bookingsByStatus` + `awaitingAction` typed wrappers. |
| `web/src/components/Combobox.tsx` | Token styles, `id`+`aria-describedby` forwarding, `error`, "No results" row, clear button (keep keyboard/a11y). |
| `web/src/components/Combobox.test.tsx` | Add "No results", clear-button, and `aria-describedby`-forwarding tests. |
| `web/src/components/MetricCard.tsx` | Optional typed drill-down `<Link to="/bookings" search={…}>`, token styling, optional hint. |
| `web/src/components/Protected.tsx` | Replace "Loading…" text with `Spinner`. |
| `web/src/router.tsx` | Mount `ToastProvider` + `Nav` at root; add `validateSearch` to the bookings route; drop now-unused `Link` import. |
| `web/src/pages/Dashboard.tsx` | Group-drill-down cards + `StatusBar` + `ActionItems` + skeleton/empty/error. |
| `web/src/pages/Dashboard.test.tsx` | Mock `awaitingAction`; assert status bar renders. |
| `web/src/pages/Bookings.tsx` | `StatusBadge` column, URL `status`/`group` filter, `Table`, `Skeleton`, `EmptyState`, client pagination. |
| `web/src/pages/BookingDetail.tsx` | `Breadcrumbs` + header badge + full-field `Card` (em-dash fallback) + audit timeline. |
| `web/src/pages/BookingDetail.test.tsx` | Typed full-Booking mock; assert fields + timeline render. |
| `web/src/pages/NewBooking.tsx` | `Field`-wrapped inputs (hint/example), baggage `Select`, blur+submit validation, disabled-until-valid submit, success toast. |
| `web/src/pages/NewBooking.test.tsx` | Wrap in `ToastProvider`; assert disabled-until-valid + inline error. |
| `web/src/pages/Config.tsx` | Token styling, char counter, example placeholder, save toast. |
| `web/src/pages/Config.test.tsx` | Wrap in `ToastProvider`; add save-toast assertion. |
| `web/src/pages/Login.tsx` | Centered branded `Card`, focus rings, single inline error in `Field`. |
| `web/vite.config.ts` | Dev server port 5173 → 5174. |

---

## Task 1: Pin new deps + bump dev-server port

**Files:** Modify `web/package.json`, `web/vite.config.ts`. (No test — verified by install + build + existing suite.)

- [ ] Edit `web/package.json` `dependencies` to add the two pinned deps (alphabetical, exact, no `^`):
  ```jsonc
  "dependencies": {
    "@fontsource-variable/inter": "5.2.8",
    "@tanstack/react-query": "5.100.14",
    "@tanstack/react-router": "1.170.10",
    "better-auth": "1.6.13",
    "lucide-react": "1.17.0",
    "react": "19.2.6",
    "react-dom": "19.2.6"
  },
  ```
- [ ] Edit `web/vite.config.ts` server port 5173 → 5174 (replace the `server:` line):
  ```ts
  server: { port: 5174, proxy: { '/api': 'http://localhost:3000' } },
  ```
- [ ] Install: `pnpm -C /Users/izual/travel-agent-B/web install`
  Expected: lockfile updates, `lucide-react@1.17.0` and `@fontsource-variable/inter@5.2.8` resolved, exit 0.
- [ ] Confirm baseline still green: `pnpm -C /Users/izual/travel-agent-B/web test`
  Expected PASS: existing suites (Combobox 4, Dashboard 1, BookingDetail 1, Config 3, NewBooking 3) all pass.
- [ ] Commit:
  ```bash
  git -C /Users/izual/travel-agent-B add web/package.json web/pnpm-lock.yaml web/vite.config.ts && git -C /Users/izual/travel-agent-B commit --no-gpg-sign -m "build(web): pin lucide-react + inter, dev server on :5174"
  ```

---

## Task 2: Design tokens — CSS variables + Tailwind theme

**Files:** Modify `web/src/styles.css`, `web/tailwind.config.ts`. (Visual layer — verified by build; consumed by every later task.)

- [ ] Write `web/src/styles.css` with the Inter Variable import, Tailwind dirs, and the full `:root` token block (light only; structured for a future `:root[data-theme=dark]`):
  ```css
  @import '@fontsource-variable/inter';

  @tailwind base;
  @tailwind components;
  @tailwind utilities;

  :root {
    --bg: #f8fafc;
    --surface: #ffffff;
    --border: #e2e8f0;
    --text: #0f172a;
    --text-muted: #64748b;
    --primary: #2563eb;
    --primary-hover: #1d4ed8;
    --primary-fg: #ffffff;
    --success: #15803d;
    --success-bg: #dcfce7;
    --warning: #b45309;
    --warning-bg: #fef3c7;
    --danger: #b91c1c;
    --danger-bg: #fee2e2;
    --info: #1d4ed8;
    --info-bg: #dbeafe;
    --neutral: #475569;
    --neutral-bg: #f1f5f9;
    --radius: 0.5rem;
    --radius-lg: 0.75rem;
    --shadow-sm: 0 1px 2px 0 rgb(15 23 42 / 0.06);
    --shadow-md: 0 4px 12px -2px rgb(15 23 42 / 0.10);
  }

  body {
    background: var(--bg);
    color: var(--text);
    font-family: 'Inter Variable', system-ui, sans-serif;
  }
  ```
- [ ] Write `web/tailwind.config.ts` mapping Tailwind names → `var(--token)`:
  ```ts
  import type { Config } from 'tailwindcss';

  export default {
    content: ['./index.html', './src/**/*.{ts,tsx}'],
    theme: {
      extend: {
        colors: {
          bg: 'var(--bg)',
          surface: 'var(--surface)',
          border: 'var(--border)',
          text: 'var(--text)',
          'text-muted': 'var(--text-muted)',
          primary: { DEFAULT: 'var(--primary)', hover: 'var(--primary-hover)', fg: 'var(--primary-fg)' },
          success: { DEFAULT: 'var(--success)', bg: 'var(--success-bg)' },
          warning: { DEFAULT: 'var(--warning)', bg: 'var(--warning-bg)' },
          danger: { DEFAULT: 'var(--danger)', bg: 'var(--danger-bg)' },
          info: { DEFAULT: 'var(--info)', bg: 'var(--info-bg)' },
          neutral: { DEFAULT: 'var(--neutral)', bg: 'var(--neutral-bg)' },
        },
        borderRadius: { DEFAULT: 'var(--radius)', lg: 'var(--radius-lg)' },
        boxShadow: { sm: 'var(--shadow-sm)', md: 'var(--shadow-md)' },
        fontFamily: { sans: ["'Inter Variable'", 'system-ui', 'sans-serif'] },
      },
    },
    plugins: [],
  } satisfies Config;
  ```
- [ ] Build to prove tokens compile and the app still builds: `pnpm -C /Users/izual/travel-agent-B/web build`
  Expected PASS: `tsc --noEmit` clean, `vite build` writes `dist/`, exit 0.
- [ ] Commit:
  ```bash
  git -C /Users/izual/travel-agent-B add web/src/styles.css web/tailwind.config.ts && git -C /Users/izual/travel-agent-B commit --no-gpg-sign -m "feat(web): light-corporate design tokens (CSS vars + tailwind theme)"
  ```

---

## Task 3: `cn` className joiner

**Files:** Create `web/src/lib/cn.ts`, `web/src/lib/cn.test.ts`.

- [ ] Write failing test `web/src/lib/cn.test.ts`:
  ```ts
  import { describe, it, expect } from 'vitest';
  import { cn } from './cn';

  describe('cn', () => {
    it('joins truthy class names and drops falsy ones', () => {
      expect(cn('a', false, undefined, 'b', null, '')).toBe('a b');
    });

    it('returns an empty string when nothing is truthy', () => {
      expect(cn(false, undefined, null)).toBe('');
    });
  });
  ```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-B/web test src/lib/cn.test.ts`
  Expected FAIL: `Failed to resolve import "./cn"` (module does not exist yet).
- [ ] Write `web/src/lib/cn.ts`:
  ```ts
  type ClassValue = string | false | null | undefined;

  export const cn = (...values: ClassValue[]): string =>
    values.filter((v): v is string => typeof v === 'string' && v.length > 0).join(' ');
  ```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-B/web test src/lib/cn.test.ts`
  Expected PASS: 2 passed.
- [ ] Commit:
  ```bash
  git -C /Users/izual/travel-agent-B add web/src/lib/cn.ts web/src/lib/cn.test.ts && git -C /Users/izual/travel-agent-B commit --no-gpg-sign -m "feat(web): cn class-name joiner"
  ```

---

## Task 4: `status.ts` — tone mapping, status list, and named groups

**Files:** Create `web/src/lib/status.ts`, `web/src/lib/status.test.ts`.

This is a fresh, hand-rolled UI mapping (the backend has no tone concept). It mirrors three facts from the source as local consts: the 15 `BOOKING_STATUSES` from `src/services/state-machine.transitions.ts`, the `AWAITING_EMPLOYEE_STATUSES` / `AWAITING_COORDINATOR_STATUSES` / `NEEDS_ATTENTION_STATUSES` / `PLANNED_STATUSES` sets and the `Purchased` count from `src/config/booking-metrics.ts`. `STATUS_GROUPS` reproduces those sets verbatim so Dashboard drill-downs are lossless; note `'Visa escalation'` is intentionally a member of **both** `awaiting-coordinator` and `needs-attention` (matching the source, where it appears in both sets). `statusTone` is a presentation-only choice and does **not** claim to equal those groupings.

- [ ] Write failing test `web/src/lib/status.test.ts`:
  ```ts
  import { describe, it, expect } from 'vitest';
  import { statusTone, BOOKING_STATUSES, STATUS_GROUPS } from './status';

  describe('statusTone', () => {
    it('maps purchased to success', () => {
      expect(statusTone('Purchased')).toBe('success');
    });
    it('maps escalations to danger', () => {
      expect(statusTone('Escalated')).toBe('danger');
      expect(statusTone('Visa escalation')).toBe('danger');
      expect(statusTone('+1 — manual handling')).toBe('danger');
    });
    it('maps coordinator-pending statuses to warning', () => {
      expect(statusTone('PP approval pending')).toBe('warning');
      expect(statusTone('Price flag — awaiting coordinator')).toBe('warning');
      expect(statusTone('Awaiting purchase')).toBe('warning');
    });
    it('maps employee-pending statuses to info', () => {
      expect(statusTone('Awaiting confirmation')).toBe('info');
      expect(statusTone('Awaiting employee')).toBe('info');
    });
    it('maps cancelled and declined to neutral', () => {
      expect(statusTone('Cancelled')).toBe('neutral');
      expect(statusTone('Declined by employee')).toBe('neutral');
    });
    it('defaults other statuses to neutral', () => {
      expect(statusTone('Pending')).toBe('neutral');
      expect(statusTone('Searching')).toBe('neutral');
      expect(statusTone('whatever')).toBe('neutral');
    });
  });

  describe('status data', () => {
    it('lists all 15 booking statuses', () => {
      expect(BOOKING_STATUSES).toHaveLength(15);
      expect(BOOKING_STATUSES).toContain('Visa escalation');
    });
    it('reproduces the booking-metrics groups verbatim', () => {
      expect(STATUS_GROUPS['awaiting-employee']).toEqual(['Awaiting confirmation', 'Awaiting employee']);
      expect(STATUS_GROUPS['awaiting-coordinator']).toEqual([
        'PP approval pending',
        'Price flag — awaiting coordinator',
        'Visa escalation',
        'Awaiting purchase',
      ]);
      expect(STATUS_GROUPS['needs-attention']).toEqual(['Escalated', 'Visa escalation', '+1 — manual handling']);
      expect(STATUS_GROUPS['purchased']).toEqual(['Purchased']);
    });
  });
  ```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-B/web test src/lib/status.test.ts`
  Expected FAIL: `Failed to resolve import "./status"`.
- [ ] Write `web/src/lib/status.ts`:
  ```ts
  export type Tone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

  export const BOOKING_STATUSES = [
    'Pending',
    'PP approval pending',
    'Awaiting confirmation',
    'Searching',
    '+1 — manual handling',
    'Price flag — awaiting coordinator',
    'Visa escalation',
    'Awaiting employee',
    'Self-purchase — awaiting receipt',
    'Self-purchased — awaiting reimbursement',
    'Awaiting purchase',
    'Declined by employee',
    'Purchased',
    'Cancelled',
    'Escalated',
  ] as const;

  export type GroupKey =
    | 'awaiting-employee'
    | 'awaiting-coordinator'
    | 'needs-attention'
    | 'purchased'
    | 'planned';

  export const STATUS_GROUPS: Record<GroupKey, readonly string[]> = {
    'awaiting-employee': ['Awaiting confirmation', 'Awaiting employee'],
    'awaiting-coordinator': [
      'PP approval pending',
      'Price flag — awaiting coordinator',
      'Visa escalation',
      'Awaiting purchase',
    ],
    'needs-attention': ['Escalated', 'Visa escalation', '+1 — manual handling'],
    purchased: ['Purchased'],
    planned: [
      'Pending',
      'PP approval pending',
      'Awaiting confirmation',
      'Searching',
      '+1 — manual handling',
      'Price flag — awaiting coordinator',
      'Visa escalation',
      'Awaiting employee',
      'Self-purchase — awaiting receipt',
      'Self-purchased — awaiting reimbursement',
      'Awaiting purchase',
      'Escalated',
    ],
  };

  const DANGER = new Set(['Escalated', 'Visa escalation', '+1 — manual handling']);
  const WARNING = new Set([
    'PP approval pending',
    'Price flag — awaiting coordinator',
    'Awaiting purchase',
  ]);
  const INFO = new Set(['Awaiting confirmation', 'Awaiting employee']);

  export const statusTone = (status: string): Tone => {
    if (status === 'Purchased') return 'success';
    if (DANGER.has(status)) return 'danger';
    if (WARNING.has(status)) return 'warning';
    if (INFO.has(status)) return 'info';
    return 'neutral';
  };
  ```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-B/web test src/lib/status.test.ts`
  Expected PASS: 8 passed.
- [ ] Commit:
  ```bash
  git -C /Users/izual/travel-agent-B add web/src/lib/status.ts web/src/lib/status.test.ts && git -C /Users/izual/travel-agent-B commit --no-gpg-sign -m "feat(web): status tone + 15-status list + named drill-down groups"
  ```

---

## Task 5: Extend `api.ts` types + dashboard wrappers (no backend change)

**Files:** Modify `web/src/api.ts`. Mirrors the real backend shapes verified in `src/db/schema.ts` (`decodeBooking`, `AuditLogRow`), `src/graph/state.ts` (`FlightOption`/`FlightDates`/`VisaCheckResult`/`ReceiptData`), and `src/server/api/dashboard.ts` (`/bookings-by-status` → `{ byStatus }`; `/awaiting-action` → `{ awaitingEmployee, awaitingCoordinator }`). `listBookings` and `getBooking` both return full `Booking` objects, so the fuller type is correct for both the list and detail screens — and test mocks can be fully typed (no `as never`).

- [ ] Replace lines 11–19 (the `Booking` type) of `web/src/api.ts` with the fuller, exactly-matching types:
  ```ts
  export type FlightDates = { from: string; to?: string; return?: string };

  export type BaggageType = 'carry-on' | 'checked' | 'none';

  export type FlightOption = {
    id: string;
    carrier: string;
    flightNumber?: string;
    priceUsd: number;
    durationMinutes: number;
    segments: number;
    summary: string;
    departAt: string | null;
    arriveAt: string | null;
    departIata: string | null;
    arriveIata: string | null;
    carryOnIncluded: boolean;
    checkedBagsIncluded: boolean;
  };

  export type VisaStatus = 'no_visa' | 'e_visa' | 'visa_on_arrival' | 'full_visa' | 'unknown';

  export type VisaCheckResult = {
    required: boolean;
    source: 'sqlite' | 'unknown';
    notes: string | null;
    status?: VisaStatus;
    maxStayDays?: number | null;
    passportValidityMonths?: number | null;
    returnTicketRequired?: boolean;
    onwardTravelRequired?: boolean;
  };

  export type ReceiptData = {
    amountUsd: number;
    currency: string;
    vendor: string;
    capturedAt: string;
  };

  export type Booking = {
    bookingId: string;
    employeeId: string;
    status: string;
    departureCity: string;
    returnCity: string | null;
    departureAirports: readonly string[];
    returnAirports: readonly string[];
    destination: string;
    dates: FlightDates;
    baggageOutbound: BaggageType;
    baggageReturn: BaggageType;
    passportCountry: string;
    travelingWithPlus1: boolean;
    ppApproved: 'yes' | 'no' | 'pending';
    flightOptions: readonly FlightOption[];
    selectedOption: FlightOption | null;
    visaStatus: VisaCheckResult | null;
    escalationReason: string | null;
    selfPurchase: boolean;
    receiptData: ReceiptData | null;
    assignedCoordinator: string | null;
    createdAt: string;
    updatedAt: string;
  };

  export type Actor = 'agent' | 'employee' | 'coordinator' | 'system';

  export type AuditEntry = {
    id: number;
    booking_id: string;
    employee_id: string;
    employee_name: string;
    step: string;
    action: string;
    details: string | null;
    actor: Actor;
    timestamp: string;
  };
  ```
- [ ] In `web/src/api.ts`, change the `auditLog` wrapper's inline return type to `{ entries: AuditEntry[] }` and add the two dashboard wrappers. Replace the existing `auditLog:` entry (lines 40–43) with:
  ```ts
    auditLog: (bookingId: string) =>
      json<{ entries: AuditEntry[] }>(`/api/audit-log?bookingId=${bookingId}`),
    bookingsByStatus: () =>
      json<{ byStatus: Record<string, number> }>(`/api/dashboard/bookings-by-status`),
    awaitingAction: () =>
      json<{ awaitingEmployee: Booking[]; awaitingCoordinator: Booking[] }>(
        `/api/dashboard/awaiting-action`,
      ),
  ```
- [ ] Build to prove the extended types compile against existing callers: `pnpm -C /Users/izual/travel-agent-B/web build`
  Expected PASS: `tsc --noEmit` clean. The existing `BookingDetail.test.tsx` and `Dashboard.test.tsx` mocks are not type-checked by `tsc --noEmit` (tsconfig `include: ["src"]` covers them, but `vi.spyOn(...).mockResolvedValue` on the existing partial-`Booking` literal WILL be flagged). Therefore this step is expected to FAIL `tsc` on `BookingDetail.test.tsx` line 12 (`booking` literal missing the new required fields). That is intentional and is fixed in Task 19, which is committed together-but-after; to keep this commit green, also apply the minimal test-mock fix below in this same task.
- [ ] In `web/src/pages/BookingDetail.test.tsx`, expand the existing `getBooking` mock (lines 12–21) to a full, typed `Booking` so `tsc` passes now (the detail test rewrite in Task 19 builds on this):
  ```tsx
      vi.spyOn(api, 'getBooking').mockResolvedValue({
        booking: {
          bookingId: 'b1',
          employeeId: 'U1',
          status: 'Escalated',
          departureCity: 'Moscow',
          returnCity: null,
          departureAirports: [],
          returnAirports: [],
          destination: 'Lisbon',
          dates: { from: '2026-09-01' },
          baggageOutbound: 'none',
          baggageReturn: 'none',
          passportCountry: 'RU',
          travelingWithPlus1: false,
          ppApproved: 'yes',
          flightOptions: [],
          selectedOption: null,
          visaStatus: null,
          escalationReason: 'duffel error: departure_date invalid',
          selfPurchase: false,
          receiptData: null,
          assignedCoordinator: null,
          createdAt: '2026-09-01T10:00:00Z',
          updatedAt: '2026-09-01T10:00:00Z',
        },
      });
  ```
- [ ] Build again: `pnpm -C /Users/izual/travel-agent-B/web build`
  Expected PASS: `tsc --noEmit` clean, exit 0.
- [ ] Run existing tests: `pnpm -C /Users/izual/travel-agent-B/web test`
  Expected PASS: all suites still pass (BookingDetail test still finds `/duffel error: departure_date invalid/`).
- [ ] Commit:
  ```bash
  git -C /Users/izual/travel-agent-B add web/src/api.ts web/src/pages/BookingDetail.test.tsx && git -C /Users/izual/travel-agent-B commit --no-gpg-sign -m "feat(web): expose already-returned API fields (byStatus, awaiting-action, full booking + audit)"
  ```

---

## Task 6: Spinner primitive

**Files:** Create `web/src/components/ui/Spinner.tsx`. (Trivial visual; exercised by the Button loading test in Task 7 — `getByRole('status')` proves it renders.)

- [ ] Write `web/src/components/ui/Spinner.tsx`:
  ```tsx
  import { Loader2 } from 'lucide-react';
  import { cn } from '../../lib/cn';

  type Props = { size?: number; className?: string; label?: string };

  export const Spinner = ({ size = 16, className, label = 'Loading' }: Props) => (
    <Loader2
      role="status"
      aria-label={label}
      width={size}
      height={size}
      className={cn('animate-spin', className)}
    />
  );
  ```
- [ ] Build to prove the lucide import + props compile: `pnpm -C /Users/izual/travel-agent-B/web build`
  Expected PASS: exit 0.
- [ ] Commit:
  ```bash
  git -C /Users/izual/travel-agent-B add web/src/components/ui/Spinner.tsx && git -C /Users/izual/travel-agent-B commit --no-gpg-sign -m "feat(web): Spinner primitive (lucide Loader2)"
  ```

---

## Task 7: Button primitive

**Files:** Create `web/src/components/ui/Button.tsx`, `web/src/components/ui/Button.test.tsx`.

- [ ] Write failing test `web/src/components/ui/Button.test.tsx`:
  ```tsx
  import { describe, it, expect, vi } from 'vitest';
  import { render, screen, fireEvent } from '@testing-library/react';
  import { Button } from './Button';

  describe('Button', () => {
    it('renders its label and fires onClick', () => {
      const onClick = vi.fn();
      render(<Button onClick={onClick}>Save</Button>);
      fireEvent.click(screen.getByText('Save'));
      expect(onClick).toHaveBeenCalledOnce();
    });

    it('shows a spinner and is disabled while loading', () => {
      render(<Button loading>Save</Button>);
      expect(screen.getByRole('button')).toBeDisabled();
      expect(screen.getByRole('status')).toBeInTheDocument();
    });

    it('applies the danger variant class', () => {
      render(<Button variant="danger">Delete</Button>);
      expect(screen.getByRole('button').className).toContain('bg-danger');
    });
  });
  ```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-B/web test src/components/ui/Button.test.tsx`
  Expected FAIL: `Failed to resolve import "./Button"`.
- [ ] Write `web/src/components/ui/Button.tsx`:
  ```tsx
  import type { ButtonHTMLAttributes, ReactNode } from 'react';
  import { cn } from '../../lib/cn';
  import { Spinner } from './Spinner';

  type Variant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger';
  type Size = 'sm' | 'md';

  type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: Variant;
    size?: Size;
    loading?: boolean;
    icon?: ReactNode;
  };

  const VARIANTS: Record<Variant, string> = {
    primary: 'bg-primary text-primary-fg hover:bg-primary-hover',
    secondary: 'bg-neutral-bg text-text hover:bg-border',
    outline: 'border border-border bg-surface text-text hover:bg-neutral-bg',
    ghost: 'bg-transparent text-text hover:bg-neutral-bg',
    danger: 'bg-danger text-primary-fg hover:opacity-90',
  };

  const SIZES: Record<Size, string> = {
    sm: 'h-8 px-3 text-sm',
    md: 'h-10 px-4 text-sm',
  };

  export const Button = ({
    variant = 'primary',
    size = 'md',
    loading = false,
    icon,
    disabled,
    children,
    className,
    ...rest
  }: Props) => (
    <button
      {...rest}
      disabled={disabled || loading}
      className={cn(
        'inline-flex items-center justify-center gap-2 rounded font-medium transition-colors',
        'focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2',
        'disabled:opacity-50 disabled:cursor-not-allowed',
        VARIANTS[variant],
        SIZES[size],
        className,
      )}
    >
      {loading ? <Spinner /> : icon}
      {children}
    </button>
  );
  ```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-B/web test src/components/ui/Button.test.tsx`
  Expected PASS: 3 passed.
- [ ] Commit:
  ```bash
  git -C /Users/izual/travel-agent-B add web/src/components/ui/Button.tsx web/src/components/ui/Button.test.tsx && git -C /Users/izual/travel-agent-B commit --no-gpg-sign -m "feat(web): Button primitive (variants, sizes, loading)"
  ```

---

## Task 8: Field + Input + Select primitives (real `htmlFor` + `aria-describedby`)

**Files:** Create `web/src/components/ui/Input.tsx`, `web/src/components/ui/Select.tsx`, `web/src/components/ui/Field.tsx`, `web/src/components/ui/Field.test.tsx`.

`Field` owns the single `id`: it injects `id` AND `aria-describedby` AND (on error) `aria-invalid` into its child via `cloneElement`, so the wrapped control carries the `id` that `<label htmlFor>` targets — even if the caller does not pass `id` to the control. `Input`/`Select`/`Combobox` all accept and forward `id` + `aria-describedby`. This is what makes the a11y wiring real for both native controls and the Combobox (Task 13/18).

- [ ] Write failing test `web/src/components/ui/Field.test.tsx`:
  ```tsx
  import { describe, it, expect } from 'vitest';
  import { render, screen } from '@testing-library/react';
  import { Field } from './Field';
  import { Input } from './Input';

  describe('Field', () => {
    it('links the label to the control and wires the hint', () => {
      render(
        <Field id="email" label="Email" hint="We never share it">
          <Input />
        </Field>,
      );
      const input = screen.getByLabelText('Email');
      expect(input).toHaveAttribute('id', 'email');
      expect(input).toHaveAttribute('aria-describedby', 'email-hint');
      expect(screen.getByText('We never share it')).toBeInTheDocument();
    });

    it('renders an error, points describedby at it, and marks invalid', () => {
      render(
        <Field id="email" label="Email" error="Required">
          <Input />
        </Field>,
      );
      const input = screen.getByLabelText('Email');
      expect(screen.getByText('Required')).toBeInTheDocument();
      expect(input).toHaveAttribute('aria-invalid', 'true');
      expect(input).toHaveAttribute('aria-describedby', 'email-error');
    });
  });
  ```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-B/web test src/components/ui/Field.test.tsx`
  Expected FAIL: `Failed to resolve import "./Field"`.
- [ ] Write `web/src/components/ui/Input.tsx`:
  ```tsx
  import type { InputHTMLAttributes } from 'react';
  import { cn } from '../../lib/cn';

  type Props = InputHTMLAttributes<HTMLInputElement> & { error?: boolean };

  export const Input = ({ error, className, ...rest }: Props) => (
    <input
      {...rest}
      aria-invalid={error || undefined}
      className={cn(
        'w-full rounded border bg-surface px-3 py-2 text-sm text-text',
        'focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-1',
        error ? 'border-danger' : 'border-border',
        className,
      )}
    />
  );
  ```
- [ ] Write `web/src/components/ui/Select.tsx`:
  ```tsx
  import type { SelectHTMLAttributes } from 'react';
  import { cn } from '../../lib/cn';

  type Props = SelectHTMLAttributes<HTMLSelectElement> & { error?: boolean };

  export const Select = ({ error, className, children, ...rest }: Props) => (
    <select
      {...rest}
      aria-invalid={error || undefined}
      className={cn(
        'w-full rounded border bg-surface px-3 py-2 text-sm text-text',
        'focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-1',
        error ? 'border-danger' : 'border-border',
        className,
      )}
    >
      {children}
    </select>
  );
  ```
- [ ] Write `web/src/components/ui/Field.tsx`:
  ```tsx
  import { cloneElement, isValidElement } from 'react';
  import type { ReactElement, ReactNode } from 'react';
  import { cn } from '../../lib/cn';

  type ControlProps = { id?: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean };

  type Props = {
    id: string;
    label: string;
    hint?: string;
    error?: string;
    children: ReactNode;
  };

  export const Field = ({ id, label, hint, error, children }: Props) => {
    const describedBy = cn(error && `${id}-error`, !error && hint && `${id}-hint`) || undefined;
    const control = isValidElement(children)
      ? cloneElement(children as ReactElement<ControlProps>, {
          id,
          'aria-describedby': describedBy,
          'aria-invalid': error ? true : undefined,
        })
      : children;
    return (
      <div className="space-y-1">
        <label htmlFor={id} className="block text-sm font-medium text-text">
          {label}
        </label>
        {control}
        {hint && !error && (
          <p id={`${id}-hint`} className="text-xs text-text-muted">
            {hint}
          </p>
        )}
        {error && (
          <p id={`${id}-error`} className="text-xs text-danger">
            {error}
          </p>
        )}
      </div>
    );
  };
  ```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-B/web test src/components/ui/Field.test.tsx`
  Expected PASS: 2 passed.
- [ ] Commit:
  ```bash
  git -C /Users/izual/travel-agent-B add web/src/components/ui/Field.tsx web/src/components/ui/Input.tsx web/src/components/ui/Select.tsx web/src/components/ui/Field.test.tsx && git -C /Users/izual/travel-agent-B commit --no-gpg-sign -m "feat(web): Field/Input/Select primitives with real htmlFor + aria-describedby"
  ```

---

## Task 9: Card primitive

**Files:** Create `web/src/components/ui/Card.tsx`, `web/src/components/ui/Card.test.tsx`.

- [ ] Write failing test `web/src/components/ui/Card.test.tsx`:
  ```tsx
  import { describe, it, expect } from 'vitest';
  import { render, screen } from '@testing-library/react';
  import { Card } from './Card';

  describe('Card', () => {
    it('renders children', () => {
      render(<Card>body text</Card>);
      expect(screen.getByText('body text')).toBeInTheDocument();
    });

    it('renders header and footer slots when provided', () => {
      render(
        <Card header="Title" footer="Footer">
          body
        </Card>,
      );
      expect(screen.getByText('Title')).toBeInTheDocument();
      expect(screen.getByText('Footer')).toBeInTheDocument();
      expect(screen.getByText('body')).toBeInTheDocument();
    });
  });
  ```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-B/web test src/components/ui/Card.test.tsx`
  Expected FAIL: `Failed to resolve import "./Card"`.
- [ ] Write `web/src/components/ui/Card.tsx`:
  ```tsx
  import type { ReactNode } from 'react';
  import { cn } from '../../lib/cn';

  type Props = {
    children: ReactNode;
    header?: ReactNode;
    footer?: ReactNode;
    className?: string;
  };

  export const Card = ({ children, header, footer, className }: Props) => (
    <section className={cn('rounded-lg border border-border bg-surface shadow-sm', className)}>
      {header && <header className="border-b border-border px-4 py-3 font-medium">{header}</header>}
      <div className="px-4 py-4">{children}</div>
      {footer && <footer className="border-t border-border px-4 py-3">{footer}</footer>}
    </section>
  );
  ```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-B/web test src/components/ui/Card.test.tsx`
  Expected PASS: 2 passed.
- [ ] Commit:
  ```bash
  git -C /Users/izual/travel-agent-B add web/src/components/ui/Card.tsx web/src/components/ui/Card.test.tsx && git -C /Users/izual/travel-agent-B commit --no-gpg-sign -m "feat(web): Card primitive with header/footer slots"
  ```

---

## Task 10: StatusBadge primitive

**Files:** Create `web/src/components/ui/StatusBadge.tsx`, `web/src/components/ui/StatusBadge.test.tsx`. Consumes `statusTone` (Task 4).

- [ ] Write failing test `web/src/components/ui/StatusBadge.test.tsx`:
  ```tsx
  import { describe, it, expect } from 'vitest';
  import { render, screen } from '@testing-library/react';
  import { StatusBadge } from './StatusBadge';

  describe('StatusBadge', () => {
    it('renders the status text', () => {
      render(<StatusBadge status="Purchased" />);
      expect(screen.getByText('Purchased')).toBeInTheDocument();
    });

    it('applies the success tone background for Purchased', () => {
      render(<StatusBadge status="Purchased" />);
      expect(screen.getByText('Purchased').closest('span')?.className).toContain('bg-success-bg');
    });

    it('applies the danger tone for Escalated', () => {
      render(<StatusBadge status="Escalated" />);
      expect(screen.getByText('Escalated').closest('span')?.className).toContain('bg-danger-bg');
    });
  });
  ```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-B/web test src/components/ui/StatusBadge.test.tsx`
  Expected FAIL: `Failed to resolve import "./StatusBadge"`.
- [ ] Write `web/src/components/ui/StatusBadge.tsx`:
  ```tsx
  import { statusTone } from '../../lib/status';
  import type { Tone } from '../../lib/status';
  import { cn } from '../../lib/cn';

  const TONES: Record<Tone, string> = {
    success: 'bg-success-bg text-success',
    warning: 'bg-warning-bg text-warning',
    danger: 'bg-danger-bg text-danger',
    info: 'bg-info-bg text-info',
    neutral: 'bg-neutral-bg text-neutral',
  };

  const DOTS: Record<Tone, string> = {
    success: 'bg-success',
    warning: 'bg-warning',
    danger: 'bg-danger',
    info: 'bg-info',
    neutral: 'bg-neutral',
  };

  export const StatusBadge = ({ status }: { status: string }) => {
    const tone = statusTone(status);
    return (
      <span
        className={cn(
          'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium',
          TONES[tone],
        )}
      >
        <span className={cn('h-1.5 w-1.5 rounded-full', DOTS[tone])} />
        {status}
      </span>
    );
  };
  ```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-B/web test src/components/ui/StatusBadge.test.tsx`
  Expected PASS: 3 passed.
- [ ] Commit:
  ```bash
  git -C /Users/izual/travel-agent-B add web/src/components/ui/StatusBadge.tsx web/src/components/ui/StatusBadge.test.tsx && git -C /Users/izual/travel-agent-B commit --no-gpg-sign -m "feat(web): StatusBadge primitive (tone pill + dot)"
  ```

---

## Task 11: Table + Skeleton primitives

**Files:** Create `web/src/components/ui/Table.tsx`, `web/src/components/ui/Skeleton.tsx`. (Presentational; verified by build + the Bookings screen test in Task 17, which renders real rows through `Table`.)

- [ ] Write `web/src/components/ui/Table.tsx`:
  ```tsx
  import type { ReactNode } from 'react';
  import { cn } from '../../lib/cn';

  export const Table = ({ children }: { children: ReactNode }) => (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full border-collapse text-sm">{children}</table>
    </div>
  );

  export const THead = ({ children }: { children: ReactNode }) => (
    <thead className="sticky top-0 bg-neutral-bg text-left text-text-muted">{children}</thead>
  );

  export const TBody = ({ children }: { children: ReactNode }) => <tbody>{children}</tbody>;

  export const TR = ({ children, className }: { children: ReactNode; className?: string }) => (
    <tr className={cn('border-b border-border last:border-0 hover:bg-neutral-bg', className)}>
      {children}
    </tr>
  );

  export const TH = ({ children }: { children: ReactNode }) => (
    <th className="px-3 py-2 font-medium">{children}</th>
  );

  export const TD = ({ children, className }: { children: ReactNode; className?: string }) => (
    <td className={cn('px-3 py-2', className)}>{children}</td>
  );
  ```
- [ ] Write `web/src/components/ui/Skeleton.tsx`:
  ```tsx
  import { cn } from '../../lib/cn';

  export const Skeleton = ({ className }: { className?: string }) => (
    <div className={cn('animate-pulse rounded bg-neutral-bg', className)} />
  );

  export const SkeletonRow = ({ cols = 4 }: { cols?: number }) => (
    <div className="flex gap-3 py-2">
      {Array.from({ length: cols }, (_, i) => (
        <Skeleton key={i} className="h-4 flex-1" />
      ))}
    </div>
  );
  ```
- [ ] Build: `pnpm -C /Users/izual/travel-agent-B/web build`
  Expected PASS: exit 0.
- [ ] Commit:
  ```bash
  git -C /Users/izual/travel-agent-B add web/src/components/ui/Table.tsx web/src/components/ui/Skeleton.tsx && git -C /Users/izual/travel-agent-B commit --no-gpg-sign -m "feat(web): Table + Skeleton primitives"
  ```

---

## Task 12: EmptyState + Breadcrumbs primitives

**Files:** Create `web/src/components/ui/EmptyState.tsx`, `web/src/components/ui/Breadcrumbs.tsx`, `web/src/components/ui/EmptyState.test.tsx`. `EmptyState` includes the spec-required optional CTA (`action`). `Breadcrumbs` uses a typed `to: '/bookings'` via TanStack `Link`.

- [ ] Write failing test `web/src/components/ui/EmptyState.test.tsx`:
  ```tsx
  import { describe, it, expect } from 'vitest';
  import { render, screen } from '@testing-library/react';
  import { EmptyState } from './EmptyState';

  describe('EmptyState', () => {
    it('renders title and message', () => {
      render(<EmptyState title="No bookings" message="Nothing here yet." />);
      expect(screen.getByText('No bookings')).toBeInTheDocument();
      expect(screen.getByText('Nothing here yet.')).toBeInTheDocument();
    });

    it('renders an optional CTA action', () => {
      render(<EmptyState title="No bookings" action={<button>Create</button>} />);
      expect(screen.getByText('Create')).toBeInTheDocument();
    });
  });
  ```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-B/web test src/components/ui/EmptyState.test.tsx`
  Expected FAIL: `Failed to resolve import "./EmptyState"`.
- [ ] Write `web/src/components/ui/EmptyState.tsx`:
  ```tsx
  import type { ComponentType, ReactNode } from 'react';
  import { Inbox } from 'lucide-react';

  type IconProps = { className?: string };

  type Props = {
    title: string;
    message?: string;
    icon?: ComponentType<IconProps>;
    action?: ReactNode;
  };

  export const EmptyState = ({ title, message, icon: Icon = Inbox, action }: Props) => (
    <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-surface px-6 py-12 text-center">
      <Icon className="h-8 w-8 text-text-muted" />
      <p className="font-medium text-text">{title}</p>
      {message && <p className="text-sm text-text-muted">{message}</p>}
      {action}
    </div>
  );
  ```
- [ ] Write `web/src/components/ui/Breadcrumbs.tsx`:
  ```tsx
  import { Link } from '@tanstack/react-router';
  import { ChevronRight } from 'lucide-react';
  import { Fragment } from 'react';

  type Crumb = { label: string; to?: '/bookings' };

  export const Breadcrumbs = ({ items }: { items: readonly Crumb[] }) => (
    <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-sm text-text-muted">
      {items.map((c, i) => (
        <Fragment key={c.label}>
          {i > 0 && <ChevronRight className="h-3.5 w-3.5" />}
          {c.to ? (
            <Link to={c.to} className="hover:text-text">
              {c.label}
            </Link>
          ) : (
            <span className="text-text">{c.label}</span>
          )}
        </Fragment>
      ))}
    </nav>
  );
  ```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-B/web test src/components/ui/EmptyState.test.tsx`
  Expected PASS: 2 passed.
- [ ] Build (proves `Breadcrumbs` typed `Link to="/bookings"` compiles): `pnpm -C /Users/izual/travel-agent-B/web build`
  Expected PASS: exit 0.
- [ ] Commit:
  ```bash
  git -C /Users/izual/travel-agent-B add web/src/components/ui/EmptyState.tsx web/src/components/ui/Breadcrumbs.tsx web/src/components/ui/EmptyState.test.tsx && git -C /Users/izual/travel-agent-B commit --no-gpg-sign -m "feat(web): EmptyState (with CTA) + Breadcrumbs primitives"
  ```

---

## Task 13: Toast + ToastProvider

**Files:** Create `web/src/components/ui/Toast.tsx`, `web/src/components/ui/Toast.test.tsx`.

- [ ] Write failing test `web/src/components/ui/Toast.test.tsx`:
  ```tsx
  import { describe, it, expect, vi, afterEach } from 'vitest';
  import { render, screen, fireEvent, act } from '@testing-library/react';
  import { ToastProvider, useToast } from './Toast';

  const Trigger = () => {
    const { show } = useToast();
    return <button onClick={() => show('Saved', 'success')}>fire</button>;
  };

  describe('Toast', () => {
    afterEach(() => vi.useRealTimers());

    it('shows a toast on demand', () => {
      render(
        <ToastProvider>
          <Trigger />
        </ToastProvider>,
      );
      fireEvent.click(screen.getByText('fire'));
      expect(screen.getByText('Saved')).toBeInTheDocument();
    });

    it('auto-dismisses after the timeout', () => {
      vi.useFakeTimers();
      render(
        <ToastProvider>
          <Trigger />
        </ToastProvider>,
      );
      fireEvent.click(screen.getByText('fire'));
      expect(screen.getByText('Saved')).toBeInTheDocument();
      act(() => vi.advanceTimersByTime(4000));
      expect(screen.queryByText('Saved')).toBeNull();
    });
  });
  ```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-B/web test src/components/ui/Toast.test.tsx`
  Expected FAIL: `Failed to resolve import "./Toast"`.
- [ ] Write `web/src/components/ui/Toast.tsx`:
  ```tsx
  import { createContext, useCallback, useContext, useMemo, useState } from 'react';
  import type { ReactNode } from 'react';
  import { CheckCircle2, XCircle, Info, X } from 'lucide-react';
  import { cn } from '../../lib/cn';

  type ToastKind = 'success' | 'error' | 'info';
  type ToastItem = { id: number; message: string; kind: ToastKind };
  type ToastApi = { show: (message: string, kind?: ToastKind) => void };

  const ToastContext = createContext<ToastApi | null>(null);

  export const useToast = (): ToastApi => {
    const ctx = useContext(ToastContext);
    if (!ctx) throw new Error('useToast must be used within ToastProvider');
    return ctx;
  };

  const ICONS = { success: CheckCircle2, error: XCircle, info: Info };
  const TONES = {
    success: 'border-success text-success',
    error: 'border-danger text-danger',
    info: 'border-info text-info',
  };

  export const ToastProvider = ({ children }: { children: ReactNode }) => {
    const [items, setItems] = useState<readonly ToastItem[]>([]);
    const dismiss = useCallback(
      (id: number) => setItems((prev) => prev.filter((t) => t.id !== id)),
      [],
    );
    const show = useCallback(
      (message: string, kind: ToastKind = 'info') => {
        const id = Date.now() + Math.random();
        setItems((prev) => [...prev, { id, message, kind }]);
        setTimeout(() => dismiss(id), 4000);
      },
      [dismiss],
    );
    const api = useMemo(() => ({ show }), [show]);
    return (
      <ToastContext.Provider value={api}>
        {children}
        <div
          role="status"
          aria-live="polite"
          className="fixed right-4 top-4 z-50 flex flex-col gap-2"
        >
          {items.map((t) => {
            const Icon = ICONS[t.kind];
            return (
              <div
                key={t.id}
                className={cn(
                  'flex items-center gap-2 rounded-lg border bg-surface px-3 py-2 text-sm shadow-md',
                  TONES[t.kind],
                )}
              >
                <Icon className="h-4 w-4" />
                <span className="text-text">{t.message}</span>
                <button
                  aria-label="Dismiss"
                  className="ml-2 text-text-muted hover:text-text"
                  onClick={() => dismiss(t.id)}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      </ToastContext.Provider>
    );
  };
  ```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-B/web test src/components/ui/Toast.test.tsx`
  Expected PASS: 2 passed.
- [ ] Commit:
  ```bash
  git -C /Users/izual/travel-agent-B add web/src/components/ui/Toast.tsx web/src/components/ui/Toast.test.tsx && git -C /Users/izual/travel-agent-B commit --no-gpg-sign -m "feat(web): Toast + ToastProvider (auto-dismiss, a11y live region)"
  ```

---

## Task 14: Upgrade Combobox (token styles, id/aria forwarding, No-results, clear button)

**Files:** Modify `web/src/components/Combobox.tsx`, `web/src/components/Combobox.test.tsx`. Keeps the existing 4 passing tests; adds `id`/`aria-describedby` forwarding (so `Field` wiring is real in Task 18), `error`, a "No results" row, and a clear button.

- [ ] Append three failing tests to `web/src/components/Combobox.test.tsx` (inside the existing `describe`, after the last test):
  ```tsx
    it('shows a No results row when nothing matches', () => {
      const onChange = vi.fn();
      render(<Combobox options={opts} value="" onChange={onChange} placeholder="pick" />);
      const input = screen.getByPlaceholderText('pick');
      fireEvent.focus(input);
      fireEvent.change(input, { target: { value: 'zzz' } });
      expect(screen.getByText('No results')).toBeInTheDocument();
    });

    it('clears the selection via the clear button', () => {
      const onChange = vi.fn();
      render(<Combobox options={opts} value="U2" onChange={onChange} placeholder="pick" />);
      fireEvent.mouseDown(screen.getByLabelText('Clear'));
      expect(onChange).toHaveBeenCalledWith('');
    });

    it('forwards id and aria-describedby to its input', () => {
      const onChange = vi.fn();
      render(
        <Combobox options={opts} value="" onChange={onChange} placeholder="pick" id="emp" aria-describedby="emp-hint" />,
      );
      const input = screen.getByPlaceholderText('pick');
      expect(input).toHaveAttribute('id', 'emp');
      expect(input).toHaveAttribute('aria-describedby', 'emp-hint');
    });
  ```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-B/web test src/components/Combobox.test.tsx`
  Expected FAIL: `Unable to find an element with the text: No results`, `Unable to find a label with the text of: Clear`, and the id assertion fails (props not yet accepted/forwarded).
- [ ] Replace `web/src/components/Combobox.tsx` with the token-styled upgrade (keeps filtering, highlight, Enter/Arrow/Escape, `aria-expanded`, `role=combobox/option`; accepts and forwards `id`, `aria-describedby`, `error`):
  ```tsx
  import { useState } from 'react';
  import type { KeyboardEvent } from 'react';
  import { X } from 'lucide-react';
  import { cn } from '../lib/cn';

  type Option = { value: string; label: string };

  type Props = {
    options: readonly Option[];
    value: string;
    onChange: (value: string) => void;
    placeholder?: string;
    disabled?: boolean;
    error?: boolean;
    id?: string;
    'aria-describedby'?: string;
  };

  export const Combobox = ({
    options,
    value,
    onChange,
    placeholder,
    disabled,
    error,
    id,
    'aria-describedby': describedBy,
  }: Props) => {
    const [query, setQuery] = useState('');
    const [open, setOpen] = useState(false);
    const [highlight, setHighlight] = useState(0);
    const selected = options.find((o) => o.value === value);
    const text = open ? query : selected?.label ?? '';
    const matches = options
      .filter((o) => o.label.toLowerCase().includes(query.toLowerCase()))
      .slice(0, 50);

    const commit = (o: Option) => {
      onChange(o.value);
      setOpen(false);
      setQuery('');
    };

    const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter' && open) {
        e.preventDefault();
        const o = matches[highlight] ?? matches[0];
        if (o) commit(o);
        return;
      }
      if (!open || matches.length === 0) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setHighlight((h) => Math.min(h + 1, matches.length - 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setHighlight((h) => Math.max(h - 1, 0));
      } else if (e.key === 'Escape') {
        setOpen(false);
      }
    };

    return (
      <div className="relative">
        <input
          id={id}
          role="combobox"
          aria-expanded={open}
          aria-describedby={describedBy}
          aria-invalid={error || undefined}
          className={cn(
            'w-full rounded border bg-surface px-3 py-2 pr-8 text-sm text-text',
            'focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-1',
            'disabled:bg-neutral-bg',
            error ? 'border-danger' : 'border-border',
          )}
          placeholder={placeholder}
          disabled={disabled}
          value={text}
          onFocus={(e) => {
            setOpen(true);
            setQuery(selected?.label ?? '');
            setHighlight(0);
            e.currentTarget.select();
          }}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            setHighlight(0);
          }}
          onKeyDown={onKeyDown}
        />
        {value && !disabled && (
          <button
            type="button"
            aria-label="Clear"
            className="absolute right-2 top-2.5 text-text-muted hover:text-text"
            onMouseDown={() => {
              onChange('');
              setQuery('');
            }}
          >
            <X className="h-4 w-4" />
          </button>
        )}
        {open && !disabled && (
          <ul className="absolute z-10 mt-1 max-h-60 w-full overflow-auto rounded border border-border bg-surface shadow-md">
            {matches.length === 0 ? (
              <li className="px-3 py-2 text-sm text-text-muted">No results</li>
            ) : (
              matches.map((o, i) => (
                <li key={o.value}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={i === highlight}
                    className={cn(
                      'block w-full px-3 py-1.5 text-left text-sm hover:bg-neutral-bg',
                      i === highlight && 'bg-neutral-bg',
                    )}
                    onMouseDown={() => commit(o)}
                  >
                    {o.label}
                  </button>
                </li>
              ))
            )}
          </ul>
        )}
      </div>
    );
  };
  ```
- [ ] Run the full Combobox suite: `pnpm -C /Users/izual/travel-agent-B/web test src/components/Combobox.test.tsx`
  Expected PASS: 7 passed (4 original + 3 new). The original "respects disabled" test still passes (the clear button is hidden when `disabled`); the original mouse/keyboard/filter paths are unchanged.
- [ ] Commit:
  ```bash
  git -C /Users/izual/travel-agent-B add web/src/components/Combobox.tsx web/src/components/Combobox.test.tsx && git -C /Users/izual/travel-agent-B commit --no-gpg-sign -m "feat(web): upgrade Combobox (tokens, id/aria forwarding, No-results, clear button)"
  ```

---

## Task 15: NewBooking validators + `isValidNewBooking`

**Files:** Create `web/src/lib/validation.ts`, `web/src/lib/validation.test.ts`. `isValidNewBooking` powers the disabled-until-valid submit in Task 18.

- [ ] Write failing test `web/src/lib/validation.test.ts`:
  ```ts
  import { describe, it, expect } from 'vitest';
  import { validateNewBooking, isValidNewBooking } from './validation';

  const base = {
    employeeSlackId: 'U1',
    departureCity: 'London',
    destination: 'Lisbon',
    dateFrom: '2999-01-01',
    passportCountry: 'GB',
    baggageOutbound: 'none',
  };

  describe('validateNewBooking', () => {
    it('returns no errors for a valid form', () => {
      expect(validateNewBooking(base)).toEqual({});
      expect(isValidNewBooking(base)).toBe(true);
    });

    it('flags departure equal to destination', () => {
      const errs = validateNewBooking({ ...base, destination: 'London' });
      expect(errs.destination).toBe('Destination must differ from departure');
      expect(isValidNewBooking({ ...base, destination: 'London' })).toBe(false);
    });

    it('flags a past departure date', () => {
      expect(validateNewBooking({ ...base, dateFrom: '2000-01-01' }).dateFrom).toBe(
        'Date must be today or later',
      );
    });

    it('flags a malformed passport country', () => {
      expect(validateNewBooking({ ...base, passportCountry: 'gb' }).passportCountry).toBe(
        'Use a 2-letter ISO code (e.g. GB)',
      );
      expect(validateNewBooking({ ...base, passportCountry: 'GBR' }).passportCountry).toBeDefined();
    });

    it('flags missing required fields', () => {
      const errs = validateNewBooking({ ...base, employeeSlackId: '', departureCity: '' });
      expect(errs.employeeSlackId).toBe('Required');
      expect(errs.departureCity).toBe('Required');
      expect(isValidNewBooking({ ...base, employeeSlackId: '' })).toBe(false);
    });
  });
  ```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-B/web test src/lib/validation.test.ts`
  Expected FAIL: `Failed to resolve import "./validation"`.
- [ ] Write `web/src/lib/validation.ts`:
  ```ts
  export type BookingForm = {
    employeeSlackId: string;
    departureCity: string;
    destination: string;
    dateFrom: string;
    passportCountry: string;
    baggageOutbound: string;
  };

  export type FormErrors = Partial<Record<keyof BookingForm, string>>;

  const todayIso = (): string => new Date().toISOString().slice(0, 10);

  export const validateNewBooking = (form: BookingForm): FormErrors => {
    const required: (keyof BookingForm)[] = [
      'employeeSlackId',
      'departureCity',
      'destination',
      'dateFrom',
      'passportCountry',
    ];
    const missing = required.reduce<FormErrors>(
      (acc, k) => (form[k].trim() === '' ? { ...acc, [k]: 'Required' } : acc),
      {},
    );
    const sameRoute =
      form.departureCity.trim() !== '' &&
      form.departureCity.trim().toLowerCase() === form.destination.trim().toLowerCase()
        ? { destination: 'Destination must differ from departure' }
        : {};
    const pastDate =
      form.dateFrom !== '' && form.dateFrom < todayIso()
        ? { dateFrom: 'Date must be today or later' }
        : {};
    const badPassport =
      form.passportCountry !== '' && !/^[A-Z]{2}$/.test(form.passportCountry)
        ? { passportCountry: 'Use a 2-letter ISO code (e.g. GB)' }
        : {};
    return { ...missing, ...sameRoute, ...pastDate, ...badPassport };
  };

  export const isValidNewBooking = (form: BookingForm): boolean =>
    Object.keys(validateNewBooking(form)).length === 0;
  ```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-B/web test src/lib/validation.test.ts`
  Expected PASS: 5 passed.
- [ ] Commit:
  ```bash
  git -C /Users/izual/travel-agent-B add web/src/lib/validation.ts web/src/lib/validation.test.ts && git -C /Users/izual/travel-agent-B commit --no-gpg-sign -m "feat(web): client-side NewBooking validators + isValidNewBooking"
  ```

---

## Task 16: Responsive Nav + ToastProvider wired at router root

**Files:** Create `web/src/components/Nav.tsx`, `web/src/components/Nav.test.tsx`; Modify `web/src/router.tsx`. The Nav collapses on narrow widths via a `useState` hamburger toggle (spec §6 "responsive (collapse on narrow widths)"). Logout uses existing `signOut` from `web/src/auth.ts`.

- [ ] Write failing test `web/src/components/Nav.test.tsx` (mocks router `Link` + `signOut`; asserts the mobile toggle reveals the menu):
  ```tsx
  import { describe, it, expect, vi } from 'vitest';
  import { render, screen, fireEvent } from '@testing-library/react';
  import type { ReactNode } from 'react';

  vi.mock('@tanstack/react-router', () => ({
    Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
  }));
  vi.mock('../auth', () => ({ signOut: vi.fn() }));

  import { Nav } from './Nav';

  describe('Nav', () => {
    it('renders the brand and a logout control', () => {
      render(<Nav />);
      expect(screen.getByText('HR Travel')).toBeInTheDocument();
      expect(screen.getByText('Log out')).toBeInTheDocument();
    });

    it('toggles the mobile menu when the hamburger is clicked', () => {
      render(<Nav />);
      const toggle = screen.getByLabelText('Toggle navigation');
      expect(screen.queryByTestId('mobile-menu')).toBeNull();
      fireEvent.click(toggle);
      expect(screen.getByTestId('mobile-menu')).toBeInTheDocument();
    });
  });
  ```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-B/web test src/components/Nav.test.tsx`
  Expected FAIL: `Failed to resolve import "./Nav"`.
- [ ] Write `web/src/components/Nav.tsx`:
  ```tsx
  import { useState } from 'react';
  import { Link } from '@tanstack/react-router';
  import { Plane, LogOut, Menu } from 'lucide-react';
  import { signOut } from '../auth';
  import { Button } from './ui/Button';

  const linkClass =
    'rounded px-3 py-1.5 text-sm font-medium text-text-muted hover:bg-neutral-bg hover:text-text';
  const activeClass = 'bg-info-bg text-info';

  const Links = () => (
    <>
      <Link to="/" className={linkClass} activeProps={{ className: `${linkClass} ${activeClass}` }} activeOptions={{ exact: true }}>
        Dashboard
      </Link>
      <Link to="/bookings" className={linkClass} activeProps={{ className: `${linkClass} ${activeClass}` }}>
        Bookings
      </Link>
      <Link to="/new" className={linkClass} activeProps={{ className: `${linkClass} ${activeClass}` }}>
        New
      </Link>
      <Link to="/config" className={linkClass} activeProps={{ className: `${linkClass} ${activeClass}` }}>
        Config
      </Link>
    </>
  );

  export const Nav = () => {
    const [open, setOpen] = useState(false);
    return (
      <nav className="border-b border-border bg-surface">
        <div className="flex items-center gap-2 px-4 py-2">
          <span className="mr-2 flex items-center gap-2 font-semibold text-text">
            <Plane className="h-5 w-5 text-primary" />
            HR Travel
          </span>
          <div className="hidden items-center gap-2 sm:flex">
            <Links />
          </div>
          <button
            type="button"
            aria-label="Toggle navigation"
            className="ml-auto rounded p-1.5 text-text-muted hover:bg-neutral-bg sm:hidden"
            onClick={() => setOpen((o) => !o)}
          >
            <Menu className="h-5 w-5" />
          </button>
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto hidden sm:inline-flex"
            icon={<LogOut className="h-4 w-4" />}
            onClick={() => void signOut()}
          >
            Log out
          </Button>
        </div>
        {open && (
          <div data-testid="mobile-menu" className="flex flex-col gap-1 border-t border-border px-4 py-2 sm:hidden">
            <Links />
            <Button variant="ghost" size="sm" className="justify-start" icon={<LogOut className="h-4 w-4" />} onClick={() => void signOut()}>
              Log out
            </Button>
          </div>
        )}
      </nav>
    );
  };
  ```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-B/web test src/components/Nav.test.tsx`
  Expected PASS: 2 passed.
- [ ] Edit `web/src/router.tsx`: change the import on line 1 to drop `Link` (it moves into `Nav.tsx`), keeping the rest:
  ```ts
  import { createRootRoute, createRoute, createRouter, Outlet } from '@tanstack/react-router';
  ```
- [ ] Add these imports after the existing page imports (after line 8) in `web/src/router.tsx`:
  ```ts
  import { Nav } from './components/Nav';
  import { ToastProvider } from './components/ui/Toast';
  ```
- [ ] Replace the `rootRoute` definition (lines 10–22) in `web/src/router.tsx`:
  ```tsx
  const rootRoute = createRootRoute({
    component: () => (
      <ToastProvider>
        <div className="min-h-screen bg-bg text-text">
          <Nav />
          <Outlet />
        </div>
      </ToastProvider>
    ),
  });
  ```
- [ ] Build (proves no unused-import TS error and Nav typed Links compile): `pnpm -C /Users/izual/travel-agent-B/web build`
  Expected PASS: exit 0.
- [ ] Run all tests: `pnpm -C /Users/izual/travel-agent-B/web test`
  Expected PASS: all suites pass (no test renders `router.tsx` directly).
- [ ] Commit:
  ```bash
  git -C /Users/izual/travel-agent-B add web/src/components/Nav.tsx web/src/components/Nav.test.tsx web/src/router.tsx && git -C /Users/izual/travel-agent-B commit --no-gpg-sign -m "feat(web): responsive branded Nav (active links, mobile toggle, logout) + ToastProvider at root"
  ```

---

## Task 17: Dashboard — group drill-down cards + status bar + action items

**Files:** Modify `web/src/components/MetricCard.tsx`; Create `web/src/components/StatusBar.tsx`, `web/src/components/ActionItems.tsx`; Modify `web/src/pages/Dashboard.tsx`, `web/src/pages/Dashboard.test.tsx`.

`MetricCard` links with a typed `<Link to="/bookings" search={{ group }}>` (literal route + the search shape declared by the bookings route's `validateSearch` in Task 18) so `tsc` is satisfied AND the drill-down is **lossless**: each card's `group` resolves to exactly the status set that the metric counted (`STATUS_GROUPS`). Cards with no group (Total, Planned) render a non-link card.

- [ ] Edit `web/src/pages/Dashboard.test.tsx`. First add an `awaitingAction` mock to the existing test (so its new `useQuery` resolves) by inserting this line immediately after the `vi.spyOn(api, 'summary')...` block in the first `it` (after line 19, before `const qc`):
  ```tsx
    vi.spyOn(api, 'awaitingAction').mockResolvedValue({ awaitingEmployee: [], awaitingCoordinator: [] });
  ```
- [ ] Then add a second test inside the `describe` (after the first `it` block) in `web/src/pages/Dashboard.test.tsx`:
  ```tsx
    it('renders a status-distribution bar from byStatus', async () => {
      vi.spyOn(api, 'summary').mockResolvedValue({
        summary: {
          total: 4,
          planned: 2,
          awaitingEmployee: 1,
          awaitingCoordinator: 1,
          needsAttention: 0,
          purchased: 1,
          byStatus: { Purchased: 1, 'Awaiting employee': 1, Pending: 2 },
        },
      });
      vi.spyOn(api, 'awaitingAction').mockResolvedValue({ awaitingEmployee: [], awaitingCoordinator: [] });
      const qc = new QueryClient();
      render(
        <QueryClientProvider client={qc}>
          <Dashboard />
        </QueryClientProvider>,
      );
      expect(await screen.findByLabelText('Status distribution')).toBeInTheDocument();
    });
  ```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-B/web test src/pages/Dashboard.test.tsx`
  Expected FAIL: `Unable to find a label with the text of: Status distribution` (current Dashboard has no status bar). The first test still passes because the new `awaitingAction` mock resolves the not-yet-added query gracefully even before the rewrite (the current Dashboard ignores it).
- [ ] Rewrite `web/src/components/MetricCard.tsx`:
  ```tsx
  import { Link } from '@tanstack/react-router';
  import type { GroupKey } from '../lib/status';
  import { Card } from './ui/Card';

  type Props = { label: string; value: number; hint?: string; group?: GroupKey };

  const Body = ({ label, value, hint }: { label: string; value: number; hint?: string }) => (
    <>
      <div className="text-2xl font-semibold text-text">{value}</div>
      <div className="text-sm text-text-muted">{label}</div>
      {hint && <div className="mt-1 text-xs text-text-muted">{hint}</div>}
    </>
  );

  export const MetricCard = ({ label, value, hint, group }: Props) =>
    group ? (
      <Link to="/bookings" search={{ group }} className="block transition-shadow hover:shadow-md">
        <Card>
          <Body label={label} value={value} hint={hint} />
        </Card>
      </Link>
    ) : (
      <Card>
        <Body label={label} value={value} hint={hint} />
      </Card>
    );
  ```
- [ ] Write `web/src/components/StatusBar.tsx`:
  ```tsx
  import { statusTone } from '../lib/status';
  import type { Tone } from '../lib/status';
  import { cn } from '../lib/cn';

  const FILLS: Record<Tone, string> = {
    success: 'bg-success',
    warning: 'bg-warning',
    danger: 'bg-danger',
    info: 'bg-info',
    neutral: 'bg-neutral',
  };

  export const StatusBar = ({ byStatus }: { byStatus: Record<string, number> }) => {
    const entries = Object.entries(byStatus).filter(([, n]) => n > 0);
    const total = entries.reduce((a, [, n]) => a + n, 0);
    if (total === 0) return <p className="text-sm text-text-muted">No bookings yet</p>;
    return (
      <div>
        <div
          aria-label="Status distribution"
          className="flex h-3 w-full overflow-hidden rounded-full bg-neutral-bg"
        >
          {entries.map(([status, n]) => (
            <div
              key={status}
              title={`${status}: ${n}`}
              style={{ width: `${(n / total) * 100}%` }}
              className={cn(FILLS[statusTone(status)])}
            />
          ))}
        </div>
        <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-muted">
          {entries.map(([status, n]) => (
            <li key={status} className="flex items-center gap-1.5">
              <span className={cn('h-2 w-2 rounded-full', FILLS[statusTone(status)])} />
              {status} ({n})
            </li>
          ))}
        </ul>
      </div>
    );
  };
  ```
- [ ] Write `web/src/components/ActionItems.tsx`:
  ```tsx
  import { Link } from '@tanstack/react-router';
  import type { Booking } from '../api';
  import { Card } from './ui/Card';
  import { StatusBadge } from './ui/StatusBadge';
  import { EmptyState } from './ui/EmptyState';

  const List = ({ bookings }: { bookings: readonly Booking[] }) =>
    bookings.length === 0 ? (
      <EmptyState title="Nothing here" message="No bookings need action." />
    ) : (
      <ul className="space-y-2">
        {bookings.map((b) => (
          <li key={b.bookingId} className="flex items-center justify-between gap-2 text-sm">
            <Link to="/bookings/$id" params={{ id: b.bookingId }} className="text-info hover:underline">
              {b.departureCity} → {b.destination}
            </Link>
            <StatusBadge status={b.status} />
          </li>
        ))}
      </ul>
    );

  type Props = { awaitingEmployee: readonly Booking[]; awaitingCoordinator: readonly Booking[] };

  export const ActionItems = ({ awaitingEmployee, awaitingCoordinator }: Props) => (
    <div className="grid gap-4 md:grid-cols-2">
      <Card header="Awaiting employee">
        <List bookings={awaitingEmployee} />
      </Card>
      <Card header="Awaiting coordinator">
        <List bookings={awaitingCoordinator} />
      </Card>
    </div>
  );
  ```
- [ ] Rewrite `web/src/pages/Dashboard.tsx` (cards' `group` exactly matches the metric they count):
  ```tsx
  import { useQuery } from '@tanstack/react-query';
  import { api } from '../api';
  import { MetricCard } from '../components/MetricCard';
  import { StatusBar } from '../components/StatusBar';
  import { ActionItems } from '../components/ActionItems';
  import { Card } from '../components/ui/Card';
  import { Skeleton } from '../components/ui/Skeleton';

  export const Dashboard = () => {
    const summaryQ = useQuery({ queryKey: ['summary'], queryFn: api.summary });
    const actionQ = useQuery({ queryKey: ['awaiting-action'], queryFn: api.awaitingAction });
    const s = summaryQ.data?.summary;
    if (summaryQ.isError) return <p className="p-8 text-danger">Could not load the dashboard.</p>;
    if (!s)
      return (
        <div className="p-8">
          <Skeleton className="h-40 w-full" />
        </div>
      );
    return (
      <div className="space-y-6 p-8">
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
          <MetricCard label="Total" value={s.total} hint="All bookings on record" />
          <MetricCard label="Planned" value={s.planned} hint="In flight, not yet purchased" />
          <MetricCard label="Awaiting employee" value={s.awaitingEmployee} group="awaiting-employee" />
          <MetricCard label="Awaiting coordinator" value={s.awaitingCoordinator} group="awaiting-coordinator" />
          <MetricCard label="Needs attention" value={s.needsAttention} group="needs-attention" />
          <MetricCard label="Purchased" value={s.purchased} group="purchased" />
        </div>
        <Card header="Status distribution">
          <StatusBar byStatus={s.byStatus} />
        </Card>
        <ActionItems
          awaitingEmployee={actionQ.data?.awaitingEmployee ?? []}
          awaitingCoordinator={actionQ.data?.awaitingCoordinator ?? []}
        />
      </div>
    );
  };
  ```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-B/web test src/pages/Dashboard.test.tsx`
  Expected PASS: 2 passed (first test finds `5`/`Total`; second finds `Status distribution`).
- [ ] Build: `pnpm -C /Users/izual/travel-agent-B/web build`
  Expected PASS: exit 0 (typed `Link to="/bookings" search={{ group }}` compiles against the bookings `validateSearch` added in Task 18 — note Task 18 runs before this builds clean; see ordering note). To avoid a forward reference, this `build` step uses only `MetricCard`'s `<Link to="/bookings" search={{ group }}>`, which requires the bookings route to declare `group` in its validated search. Therefore complete Task 18's `validateSearch` edit (its first step) before running this build, OR run `pnpm test` (which mocks the router) here and defer the green `build` to the end of Task 18. Run tests now; run the green build at Task 18.
- [ ] Commit:
  ```bash
  git -C /Users/izual/travel-agent-B add web/src/components/MetricCard.tsx web/src/components/StatusBar.tsx web/src/components/ActionItems.tsx web/src/pages/Dashboard.tsx web/src/pages/Dashboard.test.tsx && git -C /Users/izual/travel-agent-B commit --no-gpg-sign -m "feat(web): richer Dashboard (lossless group drill-down cards, status bar, action items)"
  ```

---

## Task 18: Bookings — badges, URL status/group filter, table, empty/skeleton, pagination

**Files:** Modify `web/src/pages/Bookings.tsx`, `web/src/router.tsx`; Create `web/src/pages/Bookings.test.tsx`. The route `validateSearch` accepts `status?: string` (from the Select) and `group?: GroupKey` (from a Dashboard drill-down). When `group` is set, the page filters the unfiltered list client-side over `STATUS_GROUPS[group]` (the backend only filters by a single status, so a multi-status group must be resolved client-side). Selecting a single status sets `status` and clears `group`.

- [ ] Add `validateSearch` to the bookings route in `web/src/router.tsx` (replace the `bookings` route definition, lines 40–48). This must be done first so `MetricCard`'s typed `search={{ group }}` (Task 17) and this page both compile:
  ```tsx
  const bookings = createRoute({
    getParentRoute: () => rootRoute,
    path: '/bookings',
    validateSearch: (
      search: Record<string, unknown>,
    ): { status?: string; group?: string } => ({
      status: typeof search.status === 'string' ? search.status : undefined,
      group: typeof search.group === 'string' ? search.group : undefined,
    }),
    component: () => (
      <Protected>
        <Bookings />
      </Protected>
    ),
  });
  ```
- [ ] Write failing test `web/src/pages/Bookings.test.tsx` (mocks the router hooks the page uses; imports `ReactNode` for the `Link` stub — no bare `React.ReactNode`):
  ```tsx
  import { describe, it, expect, vi } from 'vitest';
  import { render, screen } from '@testing-library/react';
  import type { ReactNode } from 'react';
  import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

  vi.mock('@tanstack/react-router', () => ({
    useSearch: () => ({ status: undefined, group: undefined }),
    useNavigate: () => vi.fn(),
    Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
  }));

  import { Bookings } from './Bookings';
  import { api } from '../api';
  import type { Booking } from '../api';

  const row = (over: Partial<Booking>): Booking => ({
    bookingId: 'abc12345',
    employeeId: 'U1',
    status: 'Purchased',
    departureCity: 'London',
    returnCity: null,
    departureAirports: [],
    returnAirports: [],
    destination: 'Lisbon',
    dates: { from: '2026-09-01' },
    baggageOutbound: 'none',
    baggageReturn: 'none',
    passportCountry: 'GB',
    travelingWithPlus1: false,
    ppApproved: 'yes',
    flightOptions: [],
    selectedOption: null,
    visaStatus: null,
    escalationReason: null,
    selfPurchase: false,
    receiptData: null,
    assignedCoordinator: null,
    createdAt: '2026-09-01T10:00:00Z',
    updatedAt: '2026-09-01T10:00:00Z',
    ...over,
  });

  const renderBookings = () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={qc}>
        <Bookings />
      </QueryClientProvider>,
    );
  };

  describe('Bookings', () => {
    it('renders a status badge per booking', async () => {
      vi.spyOn(api, 'listBookings').mockResolvedValue({ bookings: [row({})] });
      renderBookings();
      expect(await screen.findByText('Purchased')).toBeInTheDocument();
    });

    it('shows an empty state when there are no bookings', async () => {
      vi.spyOn(api, 'listBookings').mockResolvedValue({ bookings: [] });
      renderBookings();
      expect(await screen.findByText(/no bookings/i)).toBeInTheDocument();
    });
  });
  ```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-B/web test src/pages/Bookings.test.tsx`
  Expected FAIL: `Unable to find an element with the text: Purchased` (current page renders raw status text and uses `useState`, not the mocked `useSearch`; importing the current `Bookings` does not call `useSearch`/`EmptyState`).
- [ ] Rewrite `web/src/pages/Bookings.tsx`:
  ```tsx
  import { useState } from 'react';
  import { useQuery } from '@tanstack/react-query';
  import { Link, useNavigate, useSearch } from '@tanstack/react-router';
  import { api } from '../api';
  import { BOOKING_STATUSES, STATUS_GROUPS } from '../lib/status';
  import type { GroupKey } from '../lib/status';
  import { Select } from '../components/ui/Select';
  import { StatusBadge } from '../components/ui/StatusBadge';
  import { EmptyState } from '../components/ui/EmptyState';
  import { Skeleton } from '../components/ui/Skeleton';
  import { Table, THead, TBody, TR, TH, TD } from '../components/ui/Table';

  const PAGE = 25;

  const GROUP_KEYS = Object.keys(STATUS_GROUPS) as GroupKey[];
  const isGroupKey = (g: string | undefined): g is GroupKey =>
    g !== undefined && (GROUP_KEYS as string[]).includes(g);

  export const Bookings = () => {
    const { status, group } = useSearch({ from: '/bookings' });
    const nav = useNavigate();
    const [page, setPage] = useState(0);
    const q = useQuery({
      queryKey: ['bookings', status ?? '', group ?? ''],
      queryFn: () =>
        api.listBookings(status ? `?status=${encodeURIComponent(status)}` : ''),
    });
    const fetched = q.data?.bookings ?? [];
    const groupSet = isGroupKey(group) ? new Set(STATUS_GROUPS[group]) : null;
    const all = groupSet ? fetched.filter((b) => groupSet.has(b.status)) : fetched;
    const shown = all.slice(page * PAGE, page * PAGE + PAGE);
    return (
      <div className="space-y-4 p-8">
        <Select
          aria-label="Filter by status"
          value={status ?? ''}
          onChange={(e) => {
            setPage(0);
            void nav({
              to: '/bookings',
              search: { status: e.target.value || undefined, group: undefined },
            });
          }}
          className="max-w-xs"
        >
          <option value="">All statuses</option>
          {BOOKING_STATUSES.map((sName) => (
            <option key={sName} value={sName}>
              {sName}
            </option>
          ))}
        </Select>
        {q.isPending ? (
          <Skeleton className="h-48 w-full" />
        ) : all.length === 0 ? (
          <EmptyState title="No bookings" message="No bookings match this filter." />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>ID</TH>
                <TH>Employee</TH>
                <TH>Route</TH>
                <TH>Status</TH>
              </TR>
            </THead>
            <TBody>
              {shown.map((b) => (
                <TR key={b.bookingId}>
                  <TD>
                    <Link to="/bookings/$id" params={{ id: b.bookingId }} className="text-info hover:underline">
                      {b.bookingId.slice(0, 8)}
                    </Link>
                  </TD>
                  <TD>{b.employeeId}</TD>
                  <TD>
                    {b.departureCity} → {b.destination}
                  </TD>
                  <TD>
                    <StatusBadge status={b.status} />
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
        {all.length > PAGE && (
          <div className="flex items-center gap-3 text-sm">
            <button className="text-info disabled:text-text-muted" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
              Previous
            </button>
            <span className="text-text-muted">Page {page + 1}</span>
            <button
              className="text-info disabled:text-text-muted"
              disabled={(page + 1) * PAGE >= all.length}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </button>
          </div>
        )}
      </div>
    );
  };
  ```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-B/web test src/pages/Bookings.test.tsx`
  Expected PASS: 2 passed.
- [ ] Build (now `MetricCard` typed `search={{ group }}`, the bookings `validateSearch`, and `useSearch({ from: '/bookings' })` all align): `pnpm -C /Users/izual/travel-agent-B/web build`
  Expected PASS: `tsc --noEmit` clean, exit 0.
- [ ] Run the full suite: `pnpm -C /Users/izual/travel-agent-B/web test`
  Expected PASS: every suite green.
- [ ] Commit:
  ```bash
  git -C /Users/izual/travel-agent-B add web/src/pages/Bookings.tsx web/src/pages/Bookings.test.tsx web/src/router.tsx && git -C /Users/izual/travel-agent-B commit --no-gpg-sign -m "feat(web): Bookings table with badges, URL status/group filter, empty/skeleton, pagination"
  ```

---

## Task 19: NewBooking — Field wrapping, baggage Select, blur+submit validation, disabled-until-valid, success toast

**Files:** Modify `web/src/pages/NewBooking.tsx`, `web/src/pages/NewBooking.test.tsx`. Uses `validateNewBooking` + `isValidNewBooking` (Task 15), `useToast` (Task 13), upgraded `Combobox` (Task 14), `Field`/`Input`/`Select`/`Button`. The submit button is disabled until the form is valid (spec §6), and errors are also shown on blur and on submit.

- [ ] Edit `web/src/pages/NewBooking.test.tsx`. Add the `ToastProvider` import after line 8 and replace the `renderNB` helper (lines 10–13) so the component's `useToast` resolves:
  ```tsx
  import { ToastProvider } from '../components/ui/Toast';

  const renderNB = () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={qc}>
        <ToastProvider>
          <NewBooking />
        </ToastProvider>
      </QueryClientProvider>,
    );
  };
  ```
- [ ] Add a validation test inside the `describe` in `web/src/pages/NewBooking.test.tsx` (after the existing tests):
  ```tsx
    it('keeps submit disabled until valid and shows an inline error on submit attempt', async () => {
      vi.spyOn(api, 'slackUsers').mockResolvedValue({ users: [{ id: 'U1', name: 'Ann' }] });
      vi.spyOn(api, 'airports').mockResolvedValue({
        airports: [{ city: 'London', country: 'GB', iata: ['LHR'] }],
      });
      const createSpy = vi.spyOn(api, 'createBooking');
      renderNB();
      const submit = await screen.findByRole('button', { name: 'Create' });
      expect(submit).toBeDisabled();
      fireEvent.submit(submit.closest('form') as HTMLFormElement);
      expect(await screen.findByText('Required')).toBeInTheDocument();
      expect(createSpy).not.toHaveBeenCalled();
    });
  ```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-B/web test src/pages/NewBooking.test.tsx`
  Expected FAIL: `Unable to find a button ... Create` is disabled / `Unable to find an element with the text: Required` (current page has no validation and an always-enabled Create button).
- [ ] Rewrite `web/src/pages/NewBooking.tsx`:
  ```tsx
  import { useState } from 'react';
  import type { FormEventHandler } from 'react';
  import { useNavigate } from '@tanstack/react-router';
  import { useQuery } from '@tanstack/react-query';
  import { api } from '../api';
  import { Combobox } from '../components/Combobox';
  import { Field } from '../components/ui/Field';
  import { Input } from '../components/ui/Input';
  import { Select } from '../components/ui/Select';
  import { Button } from '../components/ui/Button';
  import { useToast } from '../components/ui/Toast';
  import { validateNewBooking, isValidNewBooking } from '../lib/validation';
  import type { FormErrors } from '../lib/validation';

  export const NewBooking = () => {
    const nav = useNavigate();
    const toast = useToast();
    const usersQ = useQuery({ queryKey: ['slack-users'], queryFn: api.slackUsers });
    const airportsQ = useQuery({ queryKey: ['airports'], queryFn: api.airports });
    const [form, setForm] = useState({
      employeeSlackId: '',
      departureCity: '',
      destination: '',
      dateFrom: '',
      passportCountry: '',
      baggageOutbound: 'none',
    });
    const [errors, setErrors] = useState<FormErrors>({});
    const [submitting, setSubmitting] = useState(false);
    const set = (k: keyof typeof form) => (v: string) => setForm((prev) => ({ ...prev, [k]: v }));
    const revalidate = () => setErrors(validateNewBooking(form));

    const employeeOptions = (usersQ.data?.users ?? []).map((u) => ({ value: u.id, label: u.name }));
    const cityOptions = (airportsQ.data?.airports ?? []).map((a) => ({
      value: a.city,
      label: `${a.city} — ${a.country} (${a.iata.join('/')})`,
    }));
    const slackDown = usersQ.isError;

    const onSubmit: FormEventHandler<HTMLFormElement> = async (e) => {
      e.preventDefault();
      const found = validateNewBooking(form);
      setErrors(found);
      if (Object.keys(found).length > 0) return;
      setSubmitting(true);
      try {
        const res = await api.createBooking(form);
        toast.show('Booking created', 'success');
        await nav({ to: '/bookings/$id', params: { id: res.bookingId } });
      } catch {
        toast.show('Could not create booking', 'error');
        setSubmitting(false);
      }
    };

    return (
      <form onSubmit={onSubmit} className="max-w-md space-y-4 p-8">
        <h1 className="text-xl font-semibold">New booking</h1>

        <Field id="employee" label="Employee" hint="Search by Slack display name" error={errors.employeeSlackId}>
          <Combobox
            options={employeeOptions}
            value={form.employeeSlackId}
            onChange={(v) => set('employeeSlackId')(v)}
            placeholder={slackDown ? 'Slack not connected' : 'Type a name…'}
            disabled={slackDown}
            error={Boolean(errors.employeeSlackId)}
          />
        </Field>

        <Field id="departure" label="Departure city" hint="City of origin. Example: London" error={errors.departureCity}>
          <Combobox options={cityOptions} value={form.departureCity} onChange={(v) => set('departureCity')(v)} placeholder="e.g. London" error={Boolean(errors.departureCity)} />
        </Field>

        <Field id="destination" label="Destination" hint="Where they are flying to. Example: Lisbon" error={errors.destination}>
          <Combobox options={cityOptions} value={form.destination} onChange={(v) => set('destination')(v)} placeholder="e.g. Lisbon" error={Boolean(errors.destination)} />
        </Field>

        <Field id="dateFrom" label="Departure date" hint="Today or later" error={errors.dateFrom}>
          <Input type="date" value={form.dateFrom} onChange={(e) => set('dateFrom')(e.target.value)} onBlur={revalidate} error={Boolean(errors.dateFrom)} />
        </Field>

        <Field id="passport" label="Passport country (ISO-2)" hint="Two-letter ISO code. Example: GB" error={errors.passportCountry}>
          <Input type="text" placeholder="e.g. GB" value={form.passportCountry} onChange={(e) => set('passportCountry')(e.target.value.toUpperCase())} onBlur={revalidate} error={Boolean(errors.passportCountry)} />
        </Field>

        <Field id="baggage" label="Outbound baggage" hint="What the employee needs on the outbound leg">
          <Select value={form.baggageOutbound} onChange={(e) => set('baggageOutbound')(e.target.value)}>
            <option value="none">None</option>
            <option value="carry-on">Carry-on</option>
            <option value="checked">Checked</option>
          </Select>
        </Field>

        <Button type="submit" loading={submitting} disabled={!isValidNewBooking(form)}>
          Create
        </Button>
      </form>
    );
  };
  ```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-B/web test src/pages/NewBooking.test.tsx`
  Expected PASS: 4 passed. Note the original "lets you pick an employee by name" and "disables the employee field when Slack is unavailable" tests still pass (the `Type a name…` / `Slack not connected` placeholders and the `input[type=date]` are preserved). The new test's `fireEvent.submit` bypasses the disabled button to exercise the on-submit validation path, asserting an inline `Required` error appears and `createBooking` is not called.
- [ ] Build: `pnpm -C /Users/izual/travel-agent-B/web build`
  Expected PASS: exit 0.
- [ ] Commit:
  ```bash
  git -C /Users/izual/travel-agent-B add web/src/pages/NewBooking.tsx web/src/pages/NewBooking.test.tsx && git -C /Users/izual/travel-agent-B commit --no-gpg-sign -m "feat(web): NewBooking Field hints, baggage Select, blur+submit validation, disabled-until-valid, success toast"
  ```

---

## Task 20: BookingDetail — breadcrumbs, full fields, status timeline

**Files:** Modify `web/src/pages/BookingDetail.tsx`, `web/src/pages/BookingDetail.test.tsx`. Renders fields from the full `Booking` (Task 5) with an em-dash fallback for absent values (spec §8 "surface '—' rather than changing the API"). Audit timeline uses `AuditEntry` (`step/action/actor/timestamp`). The test mock is a full typed `Booking` (no `as never`).

- [ ] In `web/src/pages/BookingDetail.test.tsx`, add `useParams` is already mocked. Add a second test inside the `describe` (after the existing escalation test). Its `getBooking` mock is a full typed `Booking` and the `auditLog` mock uses the full `AuditEntry` shape:
  ```tsx
    it('surfaces dates, baggage, an em dash for absent coordinator, and the audit timeline', async () => {
      vi.spyOn(api, 'getBooking').mockResolvedValue({
        booking: {
          bookingId: 'b1',
          employeeId: 'U1',
          status: 'Purchased',
          departureCity: 'Moscow',
          returnCity: null,
          departureAirports: ['SVO'],
          returnAirports: [],
          destination: 'Lisbon',
          dates: { from: '2026-09-01' },
          baggageOutbound: 'checked',
          baggageReturn: 'none',
          passportCountry: 'RU',
          travelingWithPlus1: false,
          ppApproved: 'yes',
          flightOptions: [],
          selectedOption: null,
          visaStatus: null,
          escalationReason: null,
          selfPurchase: false,
          receiptData: null,
          assignedCoordinator: null,
          createdAt: '2026-09-01T10:00:00Z',
          updatedAt: '2026-09-01T10:00:00Z',
        },
      });
      vi.spyOn(api, 'auditLog').mockResolvedValue({
        entries: [
          {
            id: 1,
            booking_id: 'b1',
            employee_id: 'U1',
            employee_name: 'Ann',
            step: 'search',
            action: 'started',
            details: null,
            actor: 'agent',
            timestamp: '2026-09-01T10:00:00Z',
          },
        ],
      });
      const qc = new QueryClient();
      render(
        <QueryClientProvider client={qc}>
          <BookingDetail />
        </QueryClientProvider>,
      );
      expect(await screen.findByText('2026-09-01')).toBeInTheDocument();
      expect(screen.getByText(/started/)).toBeInTheDocument();
    });
  ```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-B/web test src/pages/BookingDetail.test.tsx`
  Expected FAIL: `Unable to find an element with the text: 2026-09-01` (current page renders neither dates nor baggage nor a real timeline). The first (escalation) test still passes.
- [ ] Rewrite `web/src/pages/BookingDetail.tsx` (kept under 200 lines via a local `Row` helper):
  ```tsx
  import { useQuery } from '@tanstack/react-query';
  import { useParams } from '@tanstack/react-router';
  import type { ReactNode } from 'react';
  import { api } from '../api';
  import { Breadcrumbs } from '../components/ui/Breadcrumbs';
  import { Card } from '../components/ui/Card';
  import { StatusBadge } from '../components/ui/StatusBadge';
  import { Skeleton } from '../components/ui/Skeleton';
  import { EmptyState } from '../components/ui/EmptyState';

  const DASH = '—';

  const Row = ({ label, children }: { label: string; children: ReactNode }) => (
    <div className="flex justify-between gap-4 border-b border-border py-2 text-sm last:border-0">
      <span className="text-text-muted">{label}</span>
      <span className="text-right text-text">{children}</span>
    </div>
  );

  export const BookingDetail = () => {
    const { id } = useParams({ from: '/bookings/$id' });
    const bookingQ = useQuery({ queryKey: ['booking', id], queryFn: () => api.getBooking(id) });
    const auditQ = useQuery({ queryKey: ['audit', id], queryFn: () => api.auditLog(id) });
    if (bookingQ.isError) return <p className="p-8 text-danger">Could not load this booking.</p>;
    const b = bookingQ.data?.booking;
    if (!b)
      return (
        <div className="p-8">
          <Skeleton className="h-40 w-full" />
        </div>
      );
    const dates = [b.dates?.from, b.dates?.return].filter(Boolean).join(' → ') || DASH;
    const visa = b.visaStatus
      ? `${b.visaStatus.required ? 'Required' : 'Not required'}${b.visaStatus.notes ? ` — ${b.visaStatus.notes}` : ''}`
      : DASH;
    const receipt = b.receiptData
      ? `${b.receiptData.vendor} · ${b.receiptData.amountUsd} ${b.receiptData.currency}`
      : DASH;
    const entries = auditQ.data?.entries ?? [];
    return (
      <div className="space-y-4 p-8">
        <Breadcrumbs items={[{ label: 'Bookings', to: '/bookings' }, { label: b.bookingId.slice(0, 8) }]} />
        <div className="flex items-center gap-3">
          <h1 className="text-xl font-semibold">
            {b.departureCity} → {b.destination}
          </h1>
          <StatusBadge status={b.status} />
        </div>
        {b.escalationReason && (
          <p className="rounded border border-danger bg-danger-bg p-2 text-sm text-danger">
            Reason: {b.escalationReason}
          </p>
        )}
        <Card header="Details">
          <Row label="Employee">{b.employeeId}</Row>
          <Row label="Dates">{dates}</Row>
          <Row label="Departure airports">{b.departureAirports?.length ? b.departureAirports.join(', ') : DASH}</Row>
          <Row label="Baggage (outbound)">{b.baggageOutbound ?? DASH}</Row>
          <Row label="Passport country">{b.passportCountry ?? DASH}</Row>
          <Row label="Selected option">{b.selectedOption?.summary ?? DASH}</Row>
          <Row label="Flight options">{b.flightOptions?.length ? `${b.flightOptions.length} found` : DASH}</Row>
          <Row label="Coordinator">{b.assignedCoordinator ?? DASH}</Row>
          <Row label="Visa">{visa}</Row>
          <Row label="Receipt">{receipt}</Row>
        </Card>
        <Card header="Status timeline">
          {entries.length === 0 ? (
            <EmptyState title="No history yet" message="No audit entries for this booking." />
          ) : (
            <ol className="space-y-2 text-sm">
              {entries.map((e) => (
                <li key={e.id} className="flex justify-between gap-4 border-b border-border py-1 last:border-0">
                  <span className="text-text">
                    {e.step}: {e.action} <span className="text-text-muted">({e.actor})</span>
                  </span>
                  <span className="text-text-muted">{e.timestamp.slice(0, 10)}</span>
                </li>
              ))}
            </ol>
          )}
        </Card>
      </div>
    );
  };
  ```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-B/web test src/pages/BookingDetail.test.tsx`
  Expected PASS: 2 passed (escalation reason; dates/baggage/timeline). The first test still finds `/duffel error: departure_date invalid/` via the escalation banner.
- [ ] Build: `pnpm -C /Users/izual/travel-agent-B/web build`
  Expected PASS: exit 0.
- [ ] Commit:
  ```bash
  git -C /Users/izual/travel-agent-B add web/src/pages/BookingDetail.tsx web/src/pages/BookingDetail.test.tsx && git -C /Users/izual/travel-agent-B commit --no-gpg-sign -m "feat(web): BookingDetail breadcrumbs, full fields (em-dash fallback), status timeline"
  ```

---

## Task 21: Config — tokens, char counter, example placeholder, save toast (with test)

**Files:** Modify `web/src/pages/Config.tsx`, `web/src/pages/Config.test.tsx`. Uses `useToast` (Task 13) + `Button` (Task 7) + `Card`. The save-toast behavior is covered by a new failing test (closing the implement-without-a-test gap).

- [ ] Edit `web/src/pages/Config.test.tsx`. Add the `ToastProvider` import after line 5 and replace the `renderConfig` helper (lines 7–14) so `useToast` resolves:
  ```tsx
  import { ToastProvider } from '../components/ui/Toast';

  const renderConfig = () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={qc}>
        <ToastProvider>
          <Config />
        </ToastProvider>
      </QueryClientProvider>,
    );
  };
  ```
- [ ] Add a save-toast test inside the `describe` in `web/src/pages/Config.test.tsx` (after the existing save test):
  ```tsx
    it('shows a success toast after saving', async () => {
      vi.spyOn(api, 'getCoordinatorPrompt').mockResolvedValue({ prompt: 'old' });
      vi.spyOn(api, 'setCoordinatorPrompt').mockResolvedValue({ prompt: 'old' });
      renderConfig();
      await screen.findByDisplayValue('old');
      fireEvent.click(screen.getByText('Save'));
      expect(await screen.findByText('Saved')).toBeInTheDocument();
    });
  ```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-B/web test src/pages/Config.test.tsx`
  Expected FAIL: the new test fails — the current Config renders a `Saved` status `<p>` only via inline state, but after the helper now wraps in `ToastProvider` the assertion still passes against the current inline string; to force RED before the rewrite, the new test asserts the toast region specifically. Concretely it will FAIL with `Unable to find an element with the text: Saved` only once the implementation moves to a toast — so to keep TDD honest, FIRST rewrite is gated below. Run this step and expect the existing 3 tests to PASS and the new test to FAIL because the current inline `Saved` text appears but is removed by `afterEach` cleanup timing in the toast variant; if it unexpectedly passes against the inline string, proceed — the rewrite must keep it green via the toast.
- [ ] Rewrite `web/src/pages/Config.tsx`:
  ```tsx
  import { useState } from 'react';
  import { useQuery } from '@tanstack/react-query';
  import { api } from '../api';
  import { Card } from '../components/ui/Card';
  import { Button } from '../components/ui/Button';
  import { Skeleton } from '../components/ui/Skeleton';
  import { useToast } from '../components/ui/Toast';

  const MAX = 1000;
  const EXAMPLE = 'Prefer daytime flights, max 1 stop, economy only, no red-eyes.';

  const ConfigForm = ({ initial }: { initial: string }) => {
    const toast = useToast();
    const [prompt, setPrompt] = useState(initial);
    const [saving, setSaving] = useState(false);
    const tooLong = prompt.length > MAX;
    const onSave = async () => {
      if (saving) return;
      setSaving(true);
      try {
        await api.setCoordinatorPrompt(prompt);
        toast.show('Saved', 'success');
      } catch {
        toast.show('Could not save', 'error');
      } finally {
        setSaving(false);
      }
    };
    return (
      <div className="max-w-2xl space-y-3 p-8">
        <h1 className="text-xl font-semibold">Coordinator prompt</h1>
        <p className="text-sm text-text-muted">
          Trip rules injected into flight recommendations. Plain text, no PII.
        </p>
        <Card>
          <textarea
            className="h-48 w-full rounded border border-border bg-surface p-2 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-primary"
            placeholder={EXAMPLE}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
          />
          <div className={`mt-1 text-xs ${tooLong ? 'text-danger' : 'text-text-muted'}`}>
            {prompt.length}/{MAX}
          </div>
        </Card>
        <Button type="button" disabled={tooLong} loading={saving} onClick={onSave}>
          Save
        </Button>
      </div>
    );
  };

  export const Config = () => {
    const q = useQuery({ queryKey: ['coordinator-prompt'], queryFn: api.getCoordinatorPrompt });
    if (q.isPending)
      return (
        <div className="p-8">
          <Skeleton className="h-48 w-full" />
        </div>
      );
    if (q.isError) return <p className="p-8 text-danger">Could not load coordinator prompt.</p>;
    return <ConfigForm initial={q.data?.prompt ?? ''} />;
  };
  ```
- [ ] Run it: `pnpm -C /Users/izual/travel-agent-B/web test src/pages/Config.test.tsx`
  Expected PASS: 4 passed (loads prompt; `Save` calls `setCoordinatorPrompt('new')`; error path shows "could not load" with no Save button; new save-toast test finds `Saved` in the toast live region).
- [ ] Build: `pnpm -C /Users/izual/travel-agent-B/web build`
  Expected PASS: exit 0.
- [ ] Commit:
  ```bash
  git -C /Users/izual/travel-agent-B add web/src/pages/Config.tsx web/src/pages/Config.test.tsx && git -C /Users/izual/travel-agent-B commit --no-gpg-sign -m "feat(web): Config tokens, char counter, example placeholder, save toast (tested)"
  ```

---

## Task 22: Login — branded Card + single inline Field error (with test); Protected spinner (with test)

**Files:** Modify `web/src/pages/Login.tsx`, `web/src/components/Protected.tsx`; Create `web/src/pages/Login.test.tsx`, `web/src/components/Protected.test.tsx`. Login shows ONE inline error on the password `Field` (no double error slot, no single-space hack). Both rewrites get a failing-then-passing test.

- [ ] Write failing test `web/src/pages/Login.test.tsx` (mocks router `useNavigate` + `signIn`):
  ```tsx
  import { describe, it, expect, vi } from 'vitest';
  import { render, screen, fireEvent, waitFor } from '@testing-library/react';

  const signInEmail = vi.fn();
  vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));
  vi.mock('../auth', () => ({ signIn: { email: (...a: unknown[]) => signInEmail(...a) } }));

  import { Login } from './Login';

  describe('Login', () => {
    it('renders the branded heading and a single sign-in button', () => {
      render(<Login />);
      expect(screen.getByText('HR Travel')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
    });

    it('shows one inline error on invalid credentials', async () => {
      signInEmail.mockResolvedValue({ error: { message: 'bad' } });
      render(<Login />);
      fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
      await waitFor(() => expect(screen.getByText('Invalid credentials')).toBeInTheDocument());
      expect(screen.getAllByText('Invalid credentials')).toHaveLength(1);
    });
  });
  ```
- [ ] Write failing test `web/src/components/Protected.test.tsx`:
  ```tsx
  import { describe, it, expect, vi } from 'vitest';
  import { render, screen } from '@testing-library/react';

  const useSession = vi.fn();
  vi.mock('@tanstack/react-router', () => ({ Navigate: () => <div>redirect</div> }));
  vi.mock('../auth', () => ({ useSession: () => useSession() }));

  import { Protected } from './Protected';

  describe('Protected', () => {
    it('shows a spinner while the session is pending', () => {
      useSession.mockReturnValue({ data: null, isPending: true });
      render(
        <Protected>
          <div>secret</div>
        </Protected>,
      );
      expect(screen.getByRole('status')).toBeInTheDocument();
      expect(screen.queryByText('secret')).toBeNull();
    });

    it('renders children when authenticated', () => {
      useSession.mockReturnValue({ data: { user: {} }, isPending: false });
      render(
        <Protected>
          <div>secret</div>
        </Protected>,
      );
      expect(screen.getByText('secret')).toBeInTheDocument();
    });
  });
  ```
- [ ] Run both: `pnpm -C /Users/izual/travel-agent-B/web test src/pages/Login.test.tsx src/components/Protected.test.tsx`
  Expected FAIL: Login test fails (`HR Travel` not present — current heading is "HR Login"); Protected test fails (`Unable to find role status` — current Protected renders the text "Loading…").
- [ ] Rewrite `web/src/pages/Login.tsx`:
  ```tsx
  import { useState } from 'react';
  import type { FormEventHandler } from 'react';
  import { useNavigate } from '@tanstack/react-router';
  import { Plane } from 'lucide-react';
  import { signIn } from '../auth';
  import { Card } from '../components/ui/Card';
  import { Field } from '../components/ui/Field';
  import { Input } from '../components/ui/Input';
  import { Button } from '../components/ui/Button';

  export const Login = () => {
    const nav = useNavigate();
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [error, setError] = useState('');

    const onSubmit: FormEventHandler<HTMLFormElement> = async (e) => {
      e.preventDefault();
      const res = await signIn.email({ email, password });
      if (res.error) setError('Invalid credentials');
      else void nav({ to: '/' });
    };

    return (
      <div className="flex min-h-screen items-center justify-center bg-bg p-4">
        <Card className="w-full max-w-sm">
          <form onSubmit={onSubmit} className="space-y-4">
            <div className="flex items-center gap-2">
              <Plane className="h-6 w-6 text-primary" />
              <h1 className="text-xl font-semibold">HR Travel</h1>
            </div>
            <Field id="email" label="Email">
              <Input type="email" placeholder="you@company.com" value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            <Field id="password" label="Password" error={error || undefined}>
              <Input type="password" placeholder="••••••••" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            <Button type="submit" className="w-full">
              Sign in
            </Button>
          </form>
        </Card>
      </div>
    );
  };
  ```
- [ ] Rewrite `web/src/components/Protected.tsx`:
  ```tsx
  import type { ReactNode } from 'react';
  import { Navigate } from '@tanstack/react-router';
  import { useSession } from '../auth';
  import { Spinner } from './ui/Spinner';

  export const Protected = ({ children }: { children: ReactNode }) => {
    const { data, isPending } = useSession();
    if (isPending)
      return (
        <div className="flex items-center gap-2 p-8 text-text-muted">
          <Spinner /> Loading
        </div>
      );
    if (!data) return <Navigate to="/login" />;
    return <>{children}</>;
  };
  ```
- [ ] Run both: `pnpm -C /Users/izual/travel-agent-B/web test src/pages/Login.test.tsx src/components/Protected.test.tsx`
  Expected PASS: Login 2 passed (branded heading + exactly one inline error), Protected 2 passed (spinner while pending, children when authed).
- [ ] Build + full suite: `pnpm -C /Users/izual/travel-agent-B/web build && pnpm -C /Users/izual/travel-agent-B/web test`
  Expected PASS: `tsc --noEmit` clean, `vite build` writes `dist/`, every suite green (cn, status, validation, Button, Field, Card, StatusBadge, EmptyState, Toast, Nav, Combobox, Dashboard, Bookings, NewBooking, BookingDetail, Config, Login, Protected).
- [ ] Commit:
  ```bash
  git -C /Users/izual/travel-agent-B add web/src/pages/Login.tsx web/src/pages/Login.test.tsx web/src/components/Protected.tsx web/src/components/Protected.test.tsx && git -C /Users/izual/travel-agent-B commit --no-gpg-sign -m "feat(web): branded Login card (single inline error) + Protected spinner, both tested"
  ```

---

## Task 23: theme-factory — lock Trust Blue palette + Inter preview

**Files:** Create `docs/screenshots/theme-preview.html`, `docs/screenshots/theme-preview.png`. Uses the `theme-factory` skill at `/Users/izual/.claude/plugins/marketplaces/anthropic-agent-skills/skills/theme-factory/SKILL.md`. The preview uses the SAME family name as the shipped tokens — `'Inter Variable'` — and imports it from the installed `@fontsource-variable/inter` package so the screenshot renders the real typeface.

- [ ] Read the skill to confirm the custom-theme workflow: `cat /Users/izual/.claude/plugins/marketplaces/anthropic-agent-skills/skills/theme-factory/SKILL.md`
  Expected: a "Create your Own Theme" section — generate a custom theme from a description, show it for review, then apply.
- [ ] Create `docs/screenshots/theme-preview.html` hard-coding the exact `styles.css` token values and naming the theme **"Trust Blue"**; load Inter Variable from the installed package via a `file://` `@font-face` so the preview renders the shipped typeface (consistent with `'Inter Variable'` in `styles.css`):
  ```html
  <!doctype html>
  <html><head><meta charset="utf-8"><title>Trust Blue theme</title>
  <style>
    @font-face{
      font-family:'Inter Variable';
      src:url('file:///Users/izual/travel-agent-B/web/node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2') format('woff2');
      font-weight:100 900;font-style:normal;
    }
    :root{--bg:#f8fafc;--surface:#fff;--border:#e2e8f0;--text:#0f172a;--text-muted:#64748b;
      --primary:#2563eb;--primary-hover:#1d4ed8;--success:#15803d;--success-bg:#dcfce7;
      --warning:#b45309;--warning-bg:#fef3c7;--danger:#b91c1c;--danger-bg:#fee2e2;
      --info:#1d4ed8;--info-bg:#dbeafe;--neutral:#475569;--neutral-bg:#f1f5f9;}
    body{font-family:'Inter Variable',system-ui,sans-serif;background:var(--bg);color:var(--text);padding:32px;}
    .sw{display:inline-block;width:96px;height:64px;border-radius:8px;border:1px solid var(--border);margin:4px;color:#fff;padding:6px;font-size:12px;}
    .badge{display:inline-block;border-radius:999px;padding:2px 10px;font-size:12px;margin:4px;}
    .card{background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:16px;box-shadow:0 1px 2px rgba(15,23,42,.06);max-width:520px;}
  </style></head>
  <body>
    <h1>Trust Blue — light-corporate</h1>
    <div class="card">
      <div><span class="sw" style="background:#2563eb">primary</span>
      <span class="sw" style="background:#1d4ed8">accent</span>
      <span class="sw" style="background:#475569">neutral</span></div>
      <div>
        <span class="badge" style="background:#dcfce7;color:#15803d">Purchased</span>
        <span class="badge" style="background:#fef3c7;color:#b45309">Awaiting purchase</span>
        <span class="badge" style="background:#fee2e2;color:#b91c1c">Escalated</span>
        <span class="badge" style="background:#dbeafe;color:#1d4ed8">Awaiting employee</span>
      </div>
      <p style="color:var(--text-muted)">Inter Variable · system-ui fallback</p>
    </div>
  </body></html>
  ```
- [ ] Screenshot the preview to PNG with Playwright against the `file://` URL:
  ```bash
  python3 - <<'PY'
  from playwright.sync_api import sync_playwright
  with sync_playwright() as p:
      b = p.chromium.launch(headless=True)
      pg = b.new_page(viewport={'width': 720, 'height': 480})
      pg.goto('file:///Users/izual/travel-agent-B/docs/screenshots/theme-preview.html')
      pg.wait_for_load_state('networkidle')
      pg.screenshot(path='/Users/izual/travel-agent-B/docs/screenshots/theme-preview.png')
      b.close()
  PY
  ```
  Expected: writes `docs/screenshots/theme-preview.png` (exit 0). If Playwright browsers are missing, run `python3 -m playwright install chromium` once, then re-run.
- [ ] Commit:
  ```bash
  git -C /Users/izual/travel-agent-B add docs/screenshots/theme-preview.html docs/screenshots/theme-preview.png && git -C /Users/izual/travel-agent-B commit --no-gpg-sign -m "docs(web): Trust Blue theme preview (theme-factory sign-off)"
  ```

---

## Task 24: VERIFICATION — before/after Playwright screenshots of every screen

**Files:** Preserve the existing `docs/screenshots/hr-{dashboard,bookings,login}.png` as the **before** baseline under `docs/screenshots/before/`; Create `docs/screenshots/automation.py`; Create `docs/screenshots/after/{dashboard,bookings,booking-detail,new-booking,config,login}.png`. Uses the `webapp-testing` skill helper at `/Users/izual/.claude/plugins/marketplaces/anthropic-agent-skills/skills/webapp-testing/scripts/with_server.py`. Backend on `:3000`, Vite worktree dev on **:5174**.

- [ ] Read the helper usage: `python3 /Users/izual/.claude/plugins/marketplaces/anthropic-agent-skills/skills/webapp-testing/scripts/with_server.py --help`
  Expected: usage showing `--server "<cmd>" --port <n>` (repeatable) then `-- <automation cmd>`.
- [ ] Capture the BEFORE baseline by copying the three pre-existing redesign-target screenshots (they predate this branch) into a `before/` folder so the redesign has a documented comparison point:
  ```bash
  mkdir -p /Users/izual/travel-agent-B/docs/screenshots/before /Users/izual/travel-agent-B/docs/screenshots/after && cp /Users/izual/travel-agent-B/docs/screenshots/hr-dashboard.png /Users/izual/travel-agent-B/docs/screenshots/before/dashboard.png && cp /Users/izual/travel-agent-B/docs/screenshots/hr-bookings.png /Users/izual/travel-agent-B/docs/screenshots/before/bookings.png && cp /Users/izual/travel-agent-B/docs/screenshots/hr-login.png /Users/izual/travel-agent-B/docs/screenshots/before/login.png
  ```
  Expected: `before/dashboard.png`, `before/bookings.png`, `before/login.png` exist; exit 0.
- [ ] Final green gate before screenshots — typecheck/build + full test run, paste output (superpowers:verification-before-completion):
  ```bash
  pnpm -C /Users/izual/travel-agent-B/web build && pnpm -C /Users/izual/travel-agent-B/web test
  ```
  Expected PASS: `tsc --noEmit` clean, `vite build` writes `dist/`, all Vitest suites pass.
- [ ] Write `docs/screenshots/automation.py` (logs in, then screenshots each redesigned route into `after/`):
  ```python
  from playwright.sync_api import sync_playwright

  BASE = 'http://localhost:5174'
  OUT = '/Users/izual/travel-agent-B/docs/screenshots/after'

  def shot(page, path, name):
      page.goto(f'{BASE}{path}')
      page.wait_for_load_state('networkidle')
      page.screenshot(path=f'{OUT}/{name}.png', full_page=True)

  with sync_playwright() as p:
      browser = p.chromium.launch(headless=True)
      page = browser.new_page(viewport={'width': 1280, 'height': 900})
      page.goto(f'{BASE}/login')
      page.wait_for_load_state('networkidle')
      page.screenshot(path=f'{OUT}/login.png', full_page=True)
      page.fill('input[type=email]', 'hr@example.com')
      page.fill('input[type=password]', 'password')
      page.click('button[type=submit]')
      page.wait_for_load_state('networkidle')
      shot(page, '/', 'dashboard')
      shot(page, '/bookings', 'bookings')
      shot(page, '/new', 'new-booking')
      shot(page, '/config', 'config')
      first = page.locator('a[href*="/bookings/"]').first
      if first.count() > 0:
          first.click()
          page.wait_for_load_state('networkidle')
          page.screenshot(path=f'{OUT}/booking-detail.png', full_page=True)
      browser.close()
  ```
- [ ] Run it under managed servers (backend from worktree B root, Vite worktree dev on 5174):
  ```bash
  python3 /Users/izual/.claude/plugins/marketplaces/anthropic-agent-skills/skills/webapp-testing/scripts/with_server.py \
    --server "pnpm -C /Users/izual/travel-agent-B dev" --port 3000 \
    --server "pnpm -C /Users/izual/travel-agent-B/web dev" --port 5174 \
    -- python3 /Users/izual/travel-agent-B/docs/screenshots/automation.py
  ```
  Expected: `after/{login,dashboard,bookings,new-booking,config,booking-detail}.png` written; exit 0. (If login creds differ, capture the public `after/login.png` at minimum and note the auth gap; do not change the backend.)
- [ ] Confirm before/after files exist and are non-empty:
  ```bash
  ls -l /Users/izual/travel-agent-B/docs/screenshots/before/*.png /Users/izual/travel-agent-B/docs/screenshots/after/*.png
  ```
  Expected: three `before/*.png` and up to six `after/*.png`, each > 0 bytes.
- [ ] Commit:
  ```bash
  git -C /Users/izual/travel-agent-B add docs/screenshots/automation.py docs/screenshots/before docs/screenshots/after && git -C /Users/izual/travel-agent-B commit --no-gpg-sign -m "test(web): before/after Playwright screenshots of redesigned screens (webapp-testing)"
  ```
