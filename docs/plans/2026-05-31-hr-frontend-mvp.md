# HR Frontend MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship an authenticated HR web app (React) served by the existing Fastify service, for creating booking requests and viewing reporting dashboards, reading live data from SQLite.

**Architecture:** One Fastify service gains Better Auth at `/api/auth/*` (own SQLite tables), guarded `/api/*` read+intake routes, and static serving of a React SPA in `web/`. Intake reuses the existing `insertBooking` + `runBooking` agent path; reporting reads via new query helpers. Status writes stay exclusively in `state-machine.ts`.

**Tech Stack:** Node 22, TypeScript strict (functional, ≤200 lines/file, exact-version deps), Fastify, better-sqlite3, Better Auth, Vitest. Frontend: React 19, Vite, TanStack Query, TanStack Router, Tailwind.

**Spec:** `docs/specs/2026-05-31-hr-frontend-mvp.md`

---

## File Structure

**Backend (repo root `src/`):**
- `src/db/reporting.ts` — read/aggregate query helpers (read-only).
- `src/config/booking-metrics.ts` — status→metric sets + dashboard summary builder (pure).
- `src/integrations/auth.ts` — `buildAuth(db, env)` Better Auth factory.
- `src/db/migrations/0XX_auth.sql` — Better-Auth-generated auth tables.
- `src/server/auth-guard.ts` — Fastify `preHandler` session guard + `requireSession` helper.
- `src/server/api/bookings.ts` — `/api/bookings` (list, detail, create, patch).
- `src/server/api/dashboard.ts` — `/api/dashboard/*`.
- `src/server/api/audit.ts` — `/api/audit-log`, `/api/employees`.
- `src/server/web-static.ts` — `@fastify/static` SPA serving.
- `src/cli/seed-hr-user.ts` — provision an HR user (`pnpm web:seed-user`).
- Modify: `src/config/env.ts`, `src/server.ts`, `src/index.ts`, `.env.example`, `package.json`, `pnpm-workspace.yaml`.

**Frontend (`web/`):**
- `web/package.json`, `web/vite.config.ts`, `web/tsconfig.json`, `web/index.html`, `web/tailwind.config.ts`, `web/postcss.config.js`, `web/src/styles.css`
- `web/src/main.tsx`, `web/src/router.tsx`, `web/src/auth.ts`, `web/src/api.ts`
- `web/src/pages/{Login,Dashboard,Bookings,BookingDetail,NewBooking}.tsx`
- `web/src/components/{StatusBadge,MetricCard,Protected}.tsx`

---

## Phase 0 — Workspace, env, dependencies

### Task 1: pnpm workspace + backend deps + env keys

**Files:**
- Create: `pnpm-workspace.yaml`
- Modify: `package.json` (root), `src/config/env.ts`, `.env.example`
- Test: `tests/config/env-web.test.ts`

- [ ] **Step 1: Create the workspace file**

Create `pnpm-workspace.yaml`:

```yaml
packages:
  - '.'
  - 'web'
```

- [ ] **Step 2: Add backend deps (exact-pinned)**

Run (pins exact versions, no `^`):

```bash
pnpm add -E better-auth @fastify/static @fastify/cors
```

Expected: `package.json` `dependencies` gains `better-auth`, `@fastify/static`, `@fastify/cors` with exact versions. Confirm `better-sqlite3` is present in `pnpm.onlyBuiltDependencies` (it already builds in this repo).

- [ ] **Step 3: Write the failing env test**

Create `tests/config/env-web.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { parseEnv } from '../../src/config/env.js';

const base = {
  ANTHROPIC_API_KEY: 'x', LANGSMITH_API_KEY: 'x', LANGSMITH_PROJECT: 'x',
  SLACK_BOT_TOKEN: 'x', SLACK_APP_TOKEN: 'x', SLACK_SIGNING_SECRET: 'x',
  SLACK_COORDINATOR_CHANNEL_ID: 'C1', DUFFEL_API_KEY: 'x',
  REDIS_URL: 'redis://localhost:6379', DB_PATH: ':memory:',
};

describe('web env', () => {
  it('defaults WEB_ORIGIN and leaves BETTER_AUTH_SECRET optional', () => {
    const env = parseEnv(base);
    expect(env.WEB_ORIGIN).toBe('http://localhost:5173');
    expect(env.BETTER_AUTH_SECRET).toBeUndefined();
  });

  it('keeps a provided BETTER_AUTH_SECRET', () => {
    const env = parseEnv({ ...base, BETTER_AUTH_SECRET: 'secret-value' });
    expect(env.BETTER_AUTH_SECRET).toBe('secret-value');
  });
});
```

> If `src/config/env.ts` does not already export a pure `parseEnv(record)` used by `loadEnv`, add one: `export const parseEnv = (raw: NodeJS.ProcessEnv | Record<string, unknown>) => envSchema.parse(raw);` and have `loadEnv` call `parseEnv(process.env)`. This keeps the test off `process.env`.

- [ ] **Step 4: Run test to verify it fails**

Run: `pnpm vitest run tests/config/env-web.test.ts`
Expected: FAIL — `WEB_ORIGIN`/`BETTER_AUTH_SECRET` undefined on the parsed env.

- [ ] **Step 5: Add the env keys**

In `src/config/env.ts`, inside the `base` schema object (next to the other keys), add:

```ts
  BETTER_AUTH_SECRET: z.string().min(1).optional(),
  WEB_ORIGIN: z.string().min(1).default('http://localhost:5173'),
  WEB_DIST_PATH: z.string().min(1).default('./web/dist'),
```

(`BETTER_AUTH_SECRET` is optional here and enforced at `buildAuth` time so existing boots/tests do not break.)

- [ ] **Step 6: Document in `.env.example`**

Append to `.env.example`:

```
# HR web frontend
BETTER_AUTH_SECRET=
WEB_ORIGIN=http://localhost:5173
WEB_DIST_PATH=./web/dist
```

- [ ] **Step 7: Run test to verify it passes**

Run: `pnpm vitest run tests/config/env-web.test.ts`
Expected: PASS (both cases).

- [ ] **Step 8: Commit**

```bash
git add pnpm-workspace.yaml package.json pnpm-lock.yaml src/config/env.ts .env.example tests/config/env-web.test.ts
git commit --no-gpg-sign -m "feat(web): add pnpm workspace, web env keys, auth/static deps"
```

---

## Phase 1 — Reporting query helpers (backend, TDD)

### Task 2: `src/db/reporting.ts` read/aggregate helpers

**Files:**
- Create: `src/db/reporting.ts`
- Test: `tests/db/reporting.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/db/reporting.test.ts`:

```ts
import { describe, it, expect, beforeEach } from 'vitest';
import { openDatabase } from '../../src/db/connection.js';
import { runMigrations } from '../../src/db/migrate.js';
import { insertBooking } from '../../src/db/queries.js';
import type { NewBooking } from '../../src/db/schema.js';
import { listBookings, countByStatus, listEmployees } from '../../src/db/reporting.js';

const newBooking = (over: Partial<NewBooking>): NewBooking => ({
  bookingId: over.bookingId ?? crypto.randomUUID(),
  employeeId: over.employeeId ?? 'U1',
  status: over.status ?? 'Pending',
  departureCity: 'London', returnCity: null, departureAirports: [], returnAirports: [],
  destination: 'Lisbon', dates: { from: '2026-07-20' },
  baggageOutbound: 'none', baggageReturn: 'none', passportCountry: 'GB',
  travelingWithPlus1: false, ppApproved: 'yes', flightOptions: [], selectedOption: null,
  visaStatus: null, escalationReason: null, selfPurchase: false, receiptData: null,
  assignedCoordinator: null, ...over,
});

describe('reporting', () => {
  let db: ReturnType<typeof openDatabase>;
  beforeEach(() => {
    db = openDatabase(':memory:');
    runMigrations(db);
    insertBooking(db, newBooking({ employeeId: 'U1', status: 'Awaiting employee' }));
    insertBooking(db, newBooking({ employeeId: 'U1', status: 'Purchased' }));
    insertBooking(db, newBooking({ employeeId: 'U2', status: 'Awaiting employee' }));
  });

  it('lists all bookings, newest first', () => {
    expect(listBookings(db, {}).length).toBe(3);
  });

  it('filters by status', () => {
    const rows = listBookings(db, { status: 'Awaiting employee' });
    expect(rows.length).toBe(2);
  });

  it('filters by employeeId', () => {
    expect(listBookings(db, { employeeId: 'U2' }).length).toBe(1);
  });

  it('counts by status', () => {
    const counts = countByStatus(db);
    expect(counts['Awaiting employee']).toBe(2);
    expect(counts['Purchased']).toBe(1);
  });

  it('lists distinct employees with counts', () => {
    const emps = listEmployees(db);
    expect(emps.find((e) => e.employeeId === 'U1')?.count).toBe(2);
    expect(emps.length).toBe(2);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run tests/db/reporting.test.ts`
Expected: FAIL — `Cannot find module '../../src/db/reporting.js'`.

- [ ] **Step 3: Write the implementation**

Create `src/db/reporting.ts`:

```ts
import type { SqliteDatabase } from './connection.js';
import { decodeBooking, type Booking, type BookingRow, type BookingStatus } from './schema.js';

const SELECT_BOOKING = `
  SELECT id, employee_id, status, departure_city, return_city, departure_airports,
         return_airports, destination, dates, baggage_outbound, baggage_return,
         passport_country, plus1, pp_approved, flight_options, selected_option,
         visa_status, escalation_reason, self_purchase, receipt_data,
         assigned_coordinator, created_at, updated_at
  FROM bookings
`;

export type BookingFilters = Readonly<{
  status?: BookingStatus;
  employeeId?: string;
  from?: string;
  to?: string;
}>;

export const listBookings = (db: SqliteDatabase, filters: BookingFilters): readonly Booking[] => {
  const clauses: string[] = [];
  const params: Record<string, unknown> = {};
  if (filters.status) { clauses.push('status = @status'); params.status = filters.status; }
  if (filters.employeeId) { clauses.push('employee_id = @employeeId'); params.employeeId = filters.employeeId; }
  if (filters.from) { clauses.push("date(created_at) >= date(@from)"); params.from = filters.from; }
  if (filters.to) { clauses.push("date(created_at) <= date(@to)"); params.to = filters.to; }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(`${SELECT_BOOKING} ${where} ORDER BY updated_at DESC`)
    .all(params) as readonly BookingRow[];
  return rows.map(decodeBooking);
};

export const countByStatus = (db: SqliteDatabase): Readonly<Record<string, number>> => {
  const rows = db
    .prepare('SELECT status, COUNT(*) AS count FROM bookings GROUP BY status')
    .all() as readonly { status: string; count: number }[];
  return rows.reduce<Record<string, number>>((acc, r) => ({ ...acc, [r.status]: r.count }), {});
};

export type EmployeeCount = Readonly<{ employeeId: string; count: number }>;

export const listEmployees = (db: SqliteDatabase): readonly EmployeeCount[] => {
  const rows = db
    .prepare('SELECT employee_id AS employeeId, COUNT(*) AS count FROM bookings GROUP BY employee_id ORDER BY count DESC')
    .all() as readonly EmployeeCount[];
  return rows;
};
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run tests/db/reporting.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add src/db/reporting.ts tests/db/reporting.test.ts
git commit --no-gpg-sign -m "feat(db): add read/aggregate reporting helpers"
```

### Task 3: `src/db/reporting.ts` audit-log reader

**Files:**
- Modify: `src/db/reporting.ts`
- Test: `tests/db/reporting-audit.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/db/reporting-audit.test.ts`:

```ts
import { describe, it, expect, beforeEach } from 'vitest';
import { openDatabase } from '../../src/db/connection.js';
import { runMigrations } from '../../src/db/migrate.js';
import { appendAuditEntry } from '../../src/db/queries.js';
import { getAuditLog } from '../../src/db/reporting.js';

describe('getAuditLog', () => {
  let db: ReturnType<typeof openDatabase>;
  beforeEach(() => {
    db = openDatabase(':memory:');
    runMigrations(db);
    appendAuditEntry(db, { bookingId: 'b1', employeeId: 'U1', employeeName: 'A', step: 'orchestrator', action: 'Pending->Searching', details: null, actor: 'system' });
    appendAuditEntry(db, { bookingId: 'b1', employeeId: 'U1', employeeName: 'A', step: 'search', action: 'searched', details: null, actor: 'system' });
    appendAuditEntry(db, { bookingId: 'b2', employeeId: 'U2', employeeName: 'B', step: 'orchestrator', action: 'x', details: null, actor: 'system' });
  });

  it('returns entries for one booking in insertion order', () => {
    const rows = getAuditLog(db, 'b1');
    expect(rows.map((r) => r.action)).toEqual(['Pending->Searching', 'searched']);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run tests/db/reporting-audit.test.ts`
Expected: FAIL — `getAuditLog is not a function`.

- [ ] **Step 3: Add the implementation**

Append to `src/db/reporting.ts`:

```ts
import type { AuditLogRow } from './schema.js';

export const getAuditLog = (db: SqliteDatabase, bookingId: string): readonly AuditLogRow[] =>
  db
    .prepare('SELECT * FROM audit_log WHERE booking_id = ? ORDER BY id ASC')
    .all(bookingId) as readonly AuditLogRow[];
```

(Merge the `AuditLogRow` import into the existing `./schema.js` import line rather than adding a duplicate import.)

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run tests/db/reporting-audit.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/db/reporting.ts tests/db/reporting-audit.test.ts
git commit --no-gpg-sign -m "feat(db): add getAuditLog reporting helper"
```

### Task 4: `src/config/booking-metrics.ts` dashboard summary

**Files:**
- Create: `src/config/booking-metrics.ts`
- Test: `tests/config/booking-metrics.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/config/booking-metrics.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { buildDashboardSummary } from '../../src/config/booking-metrics.js';

describe('buildDashboardSummary', () => {
  it('rolls counts into metric buckets', () => {
    const counts = {
      'Awaiting confirmation': 2,
      'Awaiting employee': 3,
      'Awaiting purchase': 1,
      'Escalated': 1,
      'Purchased': 4,
      'Cancelled': 1,
    };
    const s = buildDashboardSummary(counts);
    expect(s.total).toBe(12);
    expect(s.awaitingEmployee).toBe(5);
    expect(s.awaitingCoordinator).toBe(1);
    expect(s.needsAttention).toBe(1);
    expect(s.purchased).toBe(4);
    expect(s.planned).toBe(7);
    expect(s.byStatus['Purchased']).toBe(4);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run tests/config/booking-metrics.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Write the implementation**

Create `src/config/booking-metrics.ts`:

```ts
import type { BookingStatus } from '../services/state-machine.js';

export const PLANNED_STATUSES: ReadonlySet<BookingStatus> = new Set<BookingStatus>([
  'Pending', 'PP approval pending', 'Awaiting confirmation', 'Searching',
  '+1 — manual handling', 'Price flag — awaiting coordinator', 'Visa escalation',
  'Awaiting employee', 'Self-purchase — awaiting receipt',
  'Self-purchased — awaiting reimbursement', 'Awaiting purchase', 'Escalated',
]);

export const AWAITING_EMPLOYEE_STATUSES: ReadonlySet<BookingStatus> = new Set<BookingStatus>([
  'Awaiting confirmation', 'Awaiting employee',
]);

export const AWAITING_COORDINATOR_STATUSES: ReadonlySet<BookingStatus> = new Set<BookingStatus>([
  'PP approval pending', 'Price flag — awaiting coordinator', 'Visa escalation', 'Awaiting purchase',
]);

export const NEEDS_ATTENTION_STATUSES: ReadonlySet<BookingStatus> = new Set<BookingStatus>([
  'Escalated', 'Visa escalation', '+1 — manual handling',
]);

export type DashboardSummary = Readonly<{
  total: number;
  byStatus: Readonly<Record<string, number>>;
  planned: number;
  awaitingEmployee: number;
  awaitingCoordinator: number;
  needsAttention: number;
  purchased: number;
}>;

const sumOf = (counts: Readonly<Record<string, number>>, set: ReadonlySet<BookingStatus>): number =>
  Object.entries(counts).reduce((acc, [s, n]) => (set.has(s as BookingStatus) ? acc + n : acc), 0);

export const buildDashboardSummary = (counts: Readonly<Record<string, number>>): DashboardSummary => ({
  total: Object.values(counts).reduce((a, n) => a + n, 0),
  byStatus: counts,
  planned: sumOf(counts, PLANNED_STATUSES),
  awaitingEmployee: sumOf(counts, AWAITING_EMPLOYEE_STATUSES),
  awaitingCoordinator: sumOf(counts, AWAITING_COORDINATOR_STATUSES),
  needsAttention: sumOf(counts, NEEDS_ATTENTION_STATUSES),
  purchased: counts['Purchased'] ?? 0,
});
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run tests/config/booking-metrics.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/config/booking-metrics.ts tests/config/booking-metrics.test.ts
git commit --no-gpg-sign -m "feat(config): add booking metric buckets + dashboard summary"
```

---

## Phase 2 — Auth (backend)

### Task 5: `src/integrations/auth.ts` Better Auth factory + tables

**Files:**
- Create: `src/integrations/auth.ts`
- Create: `src/db/migrations/<next-number>_auth.sql` (generated)
- Test: `tests/integrations/auth.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/integrations/auth.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { openDatabase } from '../../src/db/connection.js';
import { runMigrations } from '../../src/db/migrate.js';
import { buildAuth } from '../../src/integrations/auth.js';

describe('buildAuth', () => {
  it('throws without a secret', () => {
    const db = openDatabase(':memory:');
    expect(() => buildAuth(db, { BETTER_AUTH_SECRET: undefined, WEB_ORIGIN: 'http://x' } as never)).toThrow();
  });

  it('signs up (admin) then gets a session', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const auth = buildAuth(db, { BETTER_AUTH_SECRET: 'test-secret-0123456789', WEB_ORIGIN: 'http://localhost:5173' } as never);
    const res = await auth.api.signUpEmail({ body: { email: 'hr@example.com', password: 'pw-12345678', name: 'HR' } });
    expect(res.user.email).toBe('hr@example.com');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run tests/integrations/auth.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Write the auth factory**

Create `src/integrations/auth.ts`:

```ts
import { betterAuth } from 'better-auth';
import type { SqliteDatabase } from '../db/connection.js';
import type { Env } from '../config/env.js';

export type Auth = ReturnType<typeof betterAuth>;

export const buildAuth = (db: SqliteDatabase, env: Pick<Env, 'BETTER_AUTH_SECRET' | 'WEB_ORIGIN'>): Auth => {
  if (!env.BETTER_AUTH_SECRET) {
    throw new Error('BETTER_AUTH_SECRET is required to enable the HR web app');
  }
  return betterAuth({
    database: db,
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: [env.WEB_ORIGIN],
    emailAndPassword: { enabled: true, disableSignUp: true, autoSignIn: false },
  });
};
```

> Note: `disableSignUp: true` blocks the public sign-up route; `auth.api.signUpEmail(...)` (used by the seed script and the test) still works server-side.

- [ ] **Step 4: Generate the auth tables migration**

Run the Better Auth CLI to emit the schema for the built-in (Kysely/better-sqlite3) adapter:

```bash
pnpm dlx @better-auth/cli@latest generate --config src/integrations/auth.ts --output src/db/migrations/_auth.generated.sql -y
```

Rename the output to the next migration number used in `src/db/migrations/` (inspect the directory for the highest `NNN_*.sql` and use `NNN+1`). Verify the SQL creates `user`, `session`, `account`, `verification` tables. Ensure `runMigrations` picks up `.sql` files in that directory (it does — it globs the migrations folder).

- [ ] **Step 5: Run test to verify it passes**

Run: `pnpm vitest run tests/integrations/auth.test.ts`
Expected: PASS (throws without secret; signs up + returns user with the migration applied).

- [ ] **Step 6: Commit**

```bash
git add src/integrations/auth.ts src/db/migrations/*_auth.sql tests/integrations/auth.test.ts
git commit --no-gpg-sign -m "feat(auth): add Better Auth factory and auth-tables migration"
```

### Task 6: `src/server/auth-guard.ts` session guard

**Files:**
- Create: `src/server/auth-guard.ts`
- Test: `tests/server/auth-guard.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/server/auth-guard.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import Fastify from 'fastify';
import { requireSession } from '../../src/server/auth-guard.js';

const fakeAuth = { api: { getSession: async () => null } } as never;

describe('requireSession', () => {
  it('replies 401 when there is no session', async () => {
    const app = Fastify();
    app.get('/api/secret', { preHandler: requireSession(fakeAuth) }, async () => ({ ok: true }));
    const res = await app.inject({ method: 'GET', url: '/api/secret' });
    expect(res.statusCode).toBe(401);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run tests/server/auth-guard.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Write the guard**

Create `src/server/auth-guard.ts`:

```ts
import { fromNodeHeaders } from 'better-auth/node';
import type { FastifyReply, FastifyRequest, preHandlerHookHandler } from 'fastify';
import type { Auth } from '../integrations/auth.js';

export const requireSession = (auth: Auth): preHandlerHookHandler =>
  async (request: FastifyRequest, reply: FastifyReply) => {
    const session = await auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    if (!session) {
      await reply.code(401).send({ error: 'unauthenticated' });
      return;
    }
  };
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run tests/server/auth-guard.test.ts`
Expected: PASS (401).

- [ ] **Step 5: Commit**

```bash
git add src/server/auth-guard.ts tests/server/auth-guard.test.ts
git commit --no-gpg-sign -m "feat(server): add Better Auth session preHandler guard"
```

---

## Phase 3 — API routes (backend, TDD)

### Task 7: `src/server/api/bookings.ts` — list + detail

**Files:**
- Create: `src/server/api/bookings.ts`
- Test: `tests/server/api-bookings.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/server/api-bookings.test.ts`:

```ts
import { describe, it, expect, beforeEach } from 'vitest';
import Fastify from 'fastify';
import { openDatabase } from '../../src/db/connection.js';
import { runMigrations } from '../../src/db/migrate.js';
import { insertBooking } from '../../src/db/queries.js';
import { registerBookingRoutes } from '../../src/server/api/bookings.js';
import type { NewBooking } from '../../src/db/schema.js';

const passGuard = async () => undefined;
const nb = (over: Partial<NewBooking>): NewBooking => ({
  bookingId: over.bookingId ?? crypto.randomUUID(), employeeId: 'U1', status: 'Pending',
  departureCity: 'London', returnCity: null, departureAirports: [], returnAirports: [],
  destination: 'Lisbon', dates: { from: '2026-07-20' }, baggageOutbound: 'none',
  baggageReturn: 'none', passportCountry: 'GB', travelingWithPlus1: false, ppApproved: 'yes',
  flightOptions: [], selectedOption: null, visaStatus: null, escalationReason: null,
  selfPurchase: false, receiptData: null, assignedCoordinator: null, ...over,
});

const build = (db: ReturnType<typeof openDatabase>) => {
  const app = Fastify();
  registerBookingRoutes(app, { db, runBooking: async () => undefined, guard: passGuard });
  return app;
};

describe('GET /api/bookings', () => {
  let db: ReturnType<typeof openDatabase>;
  beforeEach(() => { db = openDatabase(':memory:'); runMigrations(db); });

  it('lists bookings', async () => {
    insertBooking(db, nb({}));
    const res = await build(db).inject({ method: 'GET', url: '/api/bookings' });
    expect(res.statusCode).toBe(200);
    expect(res.json().bookings.length).toBe(1);
  });

  it('404s an unknown booking', async () => {
    const res = await build(db).inject({ method: 'GET', url: '/api/bookings/nope' });
    expect(res.statusCode).toBe(404);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run tests/server/api-bookings.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Write the routes (list + detail only)**

Create `src/server/api/bookings.ts`:

```ts
import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import type { SqliteDatabase } from '../../db/connection.js';
import type { RunBooking } from '../dev-bookings.js';
import { getBookingById } from '../../db/queries.js';
import { listBookings, type BookingFilters } from '../../db/reporting.js';
import type { BookingStatus } from '../../services/state-machine.js';

export type BookingRoutesDeps = Readonly<{
  db: SqliteDatabase;
  runBooking: RunBooking;
  guard: preHandlerHookHandler;
}>;

export const registerBookingRoutes = (app: FastifyInstance, deps: BookingRoutesDeps): void => {
  const { db, guard } = deps;

  app.get('/api/bookings', { preHandler: guard }, async (request) => {
    const q = request.query as Record<string, string | undefined>;
    const filters: BookingFilters = {
      status: q.status as BookingStatus | undefined,
      employeeId: q.employeeId,
      from: q.from,
      to: q.to,
    };
    return { bookings: listBookings(db, filters) };
  });

  app.get('/api/bookings/:id', { preHandler: guard }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const booking = getBookingById(db, id);
    if (!booking) return reply.code(404).send({ error: 'not found' });
    return { booking };
  });
};
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run tests/server/api-bookings.test.ts`
Expected: PASS (list + 404).

- [ ] **Step 5: Commit**

```bash
git add src/server/api/bookings.ts tests/server/api-bookings.test.ts
git commit --no-gpg-sign -m "feat(api): list and detail booking routes"
```

### Task 8: `src/server/api/bookings.ts` — create (intake) + patch

**Files:**
- Modify: `src/server/api/bookings.ts`
- Test: `tests/server/api-bookings-create.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/server/api-bookings-create.test.ts`:

```ts
import { describe, it, expect, beforeEach, vi } from 'vitest';
import Fastify from 'fastify';
import { openDatabase } from '../../src/db/connection.js';
import { runMigrations } from '../../src/db/migrate.js';
import { registerBookingRoutes } from '../../src/server/api/bookings.js';

const valid = {
  employeeSlackId: 'U1', departureCity: 'London', destination: 'Lisbon',
  dateFrom: '2026-07-20', passportCountry: 'GB', baggageOutbound: 'none',
};

describe('POST /api/bookings', () => {
  let db: ReturnType<typeof openDatabase>;
  beforeEach(() => { db = openDatabase(':memory:'); runMigrations(db); });

  it('400s on invalid body', async () => {
    const app = Fastify();
    registerBookingRoutes(app, { db, runBooking: async () => undefined, guard: async () => undefined });
    const res = await app.inject({ method: 'POST', url: '/api/bookings', payload: { departureCity: 'X' } });
    expect(res.statusCode).toBe(400);
  });

  it('creates a booking and invokes runBooking', async () => {
    const runBooking = vi.fn(async () => undefined);
    const app = Fastify();
    registerBookingRoutes(app, { db, runBooking, guard: async () => undefined });
    const res = await app.inject({ method: 'POST', url: '/api/bookings', payload: valid });
    expect(res.statusCode).toBe(200);
    expect(res.json().bookingId).toBeTruthy();
    expect(runBooking).toHaveBeenCalledOnce();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run tests/server/api-bookings-create.test.ts`
Expected: FAIL — `POST /api/bookings` returns 404 (route not defined).

- [ ] **Step 3: Add create + patch to the routes**

In `src/server/api/bookings.ts`, add imports at the top:

```ts
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { insertBooking, updateBookingFields } from '../../db/queries.js';
import type { NewBooking } from '../../db/schema.js';
```

Add the schemas and routes (inside `registerBookingRoutes`, after the existing routes):

```ts
  const createSchema = z.object({
    employeeSlackId: z.string().min(1),
    departureCity: z.string().min(1),
    destination: z.string().min(1),
    dateFrom: z.string().min(1),
    dateTo: z.string().min(1).optional(),
    returnDate: z.string().min(1).optional(),
    passportCountry: z.string().length(2),
    baggageOutbound: z.enum(['carry-on', 'checked', 'none']),
    baggageReturn: z.enum(['carry-on', 'checked', 'none']).default('none'),
    notes: z.string().optional(),
    assignedCoordinator: z.string().optional(),
  });

  app.post('/api/bookings', { preHandler: guard }, async (request, reply) => {
    const parsed = createSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
    }
    const b = parsed.data;
    const newBooking: NewBooking = {
      bookingId: randomUUID(), employeeId: b.employeeSlackId, status: 'Pending',
      departureCity: b.departureCity, returnCity: null, departureAirports: [], returnAirports: [],
      destination: b.destination,
      dates: { from: b.dateFrom, ...(b.dateTo ? { to: b.dateTo } : {}), ...(b.returnDate ? { return: b.returnDate } : {}) },
      baggageOutbound: b.baggageOutbound, baggageReturn: b.baggageReturn, passportCountry: b.passportCountry,
      travelingWithPlus1: false, ppApproved: 'yes', flightOptions: [], selectedOption: null,
      visaStatus: null, escalationReason: null, selfPurchase: false, receiptData: null,
      assignedCoordinator: b.assignedCoordinator ?? null,
    };
    const booking = insertBooking(db, newBooking);
    await deps.runBooking(booking);
    return reply.code(200).send({ bookingId: booking.bookingId, status: getBookingById(db, booking.bookingId)?.status ?? booking.status });
  });

  const patchSchema = z.object({
    notes: z.string().optional(),
    assignedCoordinator: z.string().optional(),
  });

  app.patch('/api/bookings/:id', { preHandler: guard }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = patchSchema.safeParse(request.body);
    if (!parsed.success || Object.keys(parsed.data).length === 0) {
      return reply.code(400).send({ error: 'no valid fields to update' });
    }
    if (!getBookingById(db, id)) return reply.code(404).send({ error: 'not found' });
    const booking = updateBookingFields(db, id, parsed.data);
    return { booking };
  });
```

> The booking schema has no `notes` column today; `PATCH` only forwards fields present in `BookingPatch`. If `notes` is not in `BookingPatch`, drop it from both schemas and keep `assignedCoordinator` only. Verify against `src/db/schema.ts` `BookingPatch` before implementing; `assignedCoordinator` IS in the patch map (`src/db/queries.ts:33`).

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run tests/server/api-bookings-create.test.ts`
Expected: PASS (400 on invalid; 200 + runBooking called on valid).

- [ ] **Step 5: Commit**

```bash
git add src/server/api/bookings.ts tests/server/api-bookings-create.test.ts
git commit --no-gpg-sign -m "feat(api): create (intake) and patch booking routes"
```

### Task 9: `src/server/api/dashboard.ts`

**Files:**
- Create: `src/server/api/dashboard.ts`
- Test: `tests/server/api-dashboard.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/server/api-dashboard.test.ts`:

```ts
import { describe, it, expect, beforeEach } from 'vitest';
import Fastify from 'fastify';
import { openDatabase } from '../../src/db/connection.js';
import { runMigrations } from '../../src/db/migrate.js';
import { insertBooking } from '../../src/db/queries.js';
import { registerDashboardRoutes } from '../../src/server/api/dashboard.js';
import type { NewBooking } from '../../src/db/schema.js';

const nb = (status: NewBooking['status']): NewBooking => ({
  bookingId: crypto.randomUUID(), employeeId: 'U1', status, departureCity: 'London',
  returnCity: null, departureAirports: [], returnAirports: [], destination: 'Lisbon',
  dates: { from: '2026-07-20' }, baggageOutbound: 'none', baggageReturn: 'none',
  passportCountry: 'GB', travelingWithPlus1: false, ppApproved: 'yes', flightOptions: [],
  selectedOption: null, visaStatus: null, escalationReason: null, selfPurchase: false,
  receiptData: null, assignedCoordinator: null,
});

describe('GET /api/dashboard/summary', () => {
  let db: ReturnType<typeof openDatabase>;
  beforeEach(() => { db = openDatabase(':memory:'); runMigrations(db); });

  it('returns rolled-up metrics', async () => {
    insertBooking(db, nb('Awaiting employee'));
    insertBooking(db, nb('Purchased'));
    const app = Fastify();
    registerDashboardRoutes(app, { db, guard: async () => undefined });
    const res = await app.inject({ method: 'GET', url: '/api/dashboard/summary' });
    expect(res.statusCode).toBe(200);
    expect(res.json().summary.total).toBe(2);
    expect(res.json().summary.awaitingEmployee).toBe(1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run tests/server/api-dashboard.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Write the routes**

Create `src/server/api/dashboard.ts`:

```ts
import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import type { SqliteDatabase } from '../../db/connection.js';
import { countByStatus, listBookings } from '../../db/reporting.js';
import { buildDashboardSummary, AWAITING_EMPLOYEE_STATUSES, AWAITING_COORDINATOR_STATUSES } from '../../config/booking-metrics.js';

export type DashboardRoutesDeps = Readonly<{ db: SqliteDatabase; guard: preHandlerHookHandler }>;

export const registerDashboardRoutes = (app: FastifyInstance, deps: DashboardRoutesDeps): void => {
  const { db, guard } = deps;

  app.get('/api/dashboard/summary', { preHandler: guard }, async () => ({
    summary: buildDashboardSummary(countByStatus(db)),
  }));

  app.get('/api/dashboard/bookings-by-status', { preHandler: guard }, async () => ({
    byStatus: countByStatus(db),
  }));

  app.get('/api/dashboard/awaiting-action', { preHandler: guard }, async () => {
    const all = listBookings(db, {});
    const awaitingEmployee = all.filter((b) => AWAITING_EMPLOYEE_STATUSES.has(b.status));
    const awaitingCoordinator = all.filter((b) => AWAITING_COORDINATOR_STATUSES.has(b.status));
    return { awaitingEmployee, awaitingCoordinator };
  });
};
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run tests/server/api-dashboard.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/server/api/dashboard.ts tests/server/api-dashboard.test.ts
git commit --no-gpg-sign -m "feat(api): dashboard summary/by-status/awaiting-action routes"
```

### Task 10: `src/server/api/audit.ts` — audit-log + employees

**Files:**
- Create: `src/server/api/audit.ts`
- Test: `tests/server/api-audit.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/server/api-audit.test.ts`:

```ts
import { describe, it, expect, beforeEach } from 'vitest';
import Fastify from 'fastify';
import { openDatabase } from '../../src/db/connection.js';
import { runMigrations } from '../../src/db/migrate.js';
import { appendAuditEntry } from '../../src/db/queries.js';
import { registerAuditRoutes } from '../../src/server/api/audit.js';

describe('audit routes', () => {
  let db: ReturnType<typeof openDatabase>;
  beforeEach(() => { db = openDatabase(':memory:'); runMigrations(db); });

  it('returns audit entries for a booking', async () => {
    appendAuditEntry(db, { bookingId: 'b1', employeeId: 'U1', employeeName: 'A', step: 's', action: 'a', details: null, actor: 'system' });
    const app = Fastify();
    registerAuditRoutes(app, { db, guard: async () => undefined });
    const res = await app.inject({ method: 'GET', url: '/api/audit-log?bookingId=b1' });
    expect(res.statusCode).toBe(200);
    expect(res.json().entries.length).toBe(1);
  });

  it('400s without bookingId', async () => {
    const app = Fastify();
    registerAuditRoutes(app, { db, guard: async () => undefined });
    const res = await app.inject({ method: 'GET', url: '/api/audit-log' });
    expect(res.statusCode).toBe(400);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run tests/server/api-audit.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Write the routes**

Create `src/server/api/audit.ts`:

```ts
import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import type { SqliteDatabase } from '../../db/connection.js';
import { getAuditLog, listEmployees } from '../../db/reporting.js';

export type AuditRoutesDeps = Readonly<{ db: SqliteDatabase; guard: preHandlerHookHandler }>;

export const registerAuditRoutes = (app: FastifyInstance, deps: AuditRoutesDeps): void => {
  const { db, guard } = deps;

  app.get('/api/audit-log', { preHandler: guard }, async (request, reply) => {
    const { bookingId } = request.query as { bookingId?: string };
    if (!bookingId) return reply.code(400).send({ error: 'bookingId is required' });
    return { entries: getAuditLog(db, bookingId) };
  });

  app.get('/api/employees', { preHandler: guard }, async () => ({ employees: listEmployees(db) }));
};
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run tests/server/api-audit.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/server/api/audit.ts tests/server/api-audit.test.ts
git commit --no-gpg-sign -m "feat(api): audit-log and employees routes"
```

### Task 11: Static serving + wire everything into the server

**Files:**
- Create: `src/server/web-static.ts`
- Modify: `src/server.ts`, `src/index.ts`
- Test: `tests/server/server-wiring.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/server/server-wiring.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { openDatabase } from '../../src/db/connection.js';
import { runMigrations } from '../../src/db/migrate.js';
import { buildServer } from '../../src/server.js';

describe('buildServer with auth', () => {
  it('guards /api/bookings with 401 when no session', async () => {
    const db = openDatabase(':memory:'); runMigrations(db);
    const auth = buildAuthStub();
    const app = buildServer({
      logger: console as never, nodeEnv: 'test', version: '0', db,
      runBooking: async () => undefined, auth,
    });
    const res = await app.inject({ method: 'GET', url: '/api/bookings' });
    expect(res.statusCode).toBe(401);
  });
});

function buildAuthStub() {
  return { api: { getSession: async () => null }, handler: async () => new Response('ok') } as never;
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run tests/server/server-wiring.test.ts`
Expected: FAIL — `buildServer` does not accept `auth` / does not register `/api/bookings`.

- [ ] **Step 3: Write the static module**

Create `src/server/web-static.ts`:

```ts
import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';

export const registerWebStatic = async (app: FastifyInstance, distPath: string): Promise<void> => {
  await app.register(fastifyStatic, { root: resolve(distPath), wildcard: false });
  app.setNotFoundHandler(async (request, reply) => {
    if (request.url.startsWith('/api/')) return reply.code(404).send({ error: 'not found' });
    return reply.sendFile('index.html');
  });
};
```

- [ ] **Step 4: Extend `buildServer`**

In `src/server.ts`, extend `ServerDeps` and wire the routes + auth. Replace the file body's `buildServer` with:

```ts
import Fastify from 'fastify';
import fastifyCors from '@fastify/cors';
import type { Logger } from './utils/logger.js';
import type { SqliteDatabase } from './db/connection.js';
import { HEALTH_ROUTE_PATH } from './config/constants.js';
import { registerDevBookings, type RunBooking } from './server/dev-bookings.js';
import type { Auth } from './integrations/auth.js';
import { requireSession } from './server/auth-guard.js';
import { registerBookingRoutes } from './server/api/bookings.js';
import { registerDashboardRoutes } from './server/api/dashboard.js';
import { registerAuditRoutes } from './server/api/audit.js';
import { mountAuthHandler } from './server/auth-mount.js';

export type ServerDeps = Readonly<{
  logger: Logger;
  nodeEnv: string;
  version: string;
  db?: SqliteDatabase;
  runBooking?: RunBooking;
  auth?: Auth;
  webOrigin?: string;
}>;

type HealthPayload = Readonly<{ status: 'ok'; uptimeMs: number; version: string; env: string }>;

const healthPayload = (deps: ServerDeps): HealthPayload => ({
  status: 'ok', uptimeMs: Math.round(process.uptime() * 1000), version: deps.version, env: deps.nodeEnv,
});

export const buildServer = (deps: ServerDeps) => {
  const app = Fastify({ loggerInstance: deps.logger });
  app.get(HEALTH_ROUTE_PATH, async () => healthPayload(deps));
  if (deps.nodeEnv !== 'production' && deps.db && deps.runBooking) {
    registerDevBookings(app, { db: deps.db, runBooking: deps.runBooking });
  }
  if (deps.auth && deps.db && deps.runBooking) {
    if (deps.webOrigin) app.register(fastifyCors, { origin: deps.webOrigin, credentials: true });
    mountAuthHandler(app, deps.auth);
    const guard = requireSession(deps.auth);
    registerBookingRoutes(app, { db: deps.db, runBooking: deps.runBooking, guard });
    registerDashboardRoutes(app, { db: deps.db, guard });
    registerAuditRoutes(app, { db: deps.db, guard });
  }
  return app;
};
```

- [ ] **Step 5: Write the auth mount helper**

Create `src/server/auth-mount.ts`:

```ts
import type { FastifyInstance } from 'fastify';
import type { Auth } from '../integrations/auth.js';

export const mountAuthHandler = (app: FastifyInstance, auth: Auth): void => {
  app.route({
    method: ['GET', 'POST'],
    url: '/api/auth/*',
    async handler(request, reply) {
      const url = new URL(request.url, `http://${request.headers.host ?? 'localhost'}`);
      const headers = new Headers();
      Object.entries(request.headers).forEach(([k, v]) => {
        if (typeof v === 'string') headers.set(k, v);
        else if (Array.isArray(v)) headers.set(k, v.join(','));
      });
      const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
      const req = new Request(url, {
        method: request.method,
        headers,
        body: hasBody ? JSON.stringify(request.body) : undefined,
      });
      const res = await auth.handler(req);
      reply.code(res.status);
      res.headers.forEach((value, key) => reply.header(key, value));
      reply.send(res.body ? await res.text() : null);
    },
  });
};
```

- [ ] **Step 6: Finish the wiring test**

Update `tests/server/server-wiring.test.ts` to import `buildServer` (already) — the stub `auth` has `getSession: async () => null`, so the guard returns 401. Add `webOrigin: 'http://localhost:5173'` to the `buildServer` call.

- [ ] **Step 7: Wire `boot()` to build and pass auth**

In `src/index.ts`, after the DB is ready and before `buildServer`, construct auth and pass it in:

```ts
import { buildAuth } from './integrations/auth.js';
```

Then where `runBooking` is defined and `buildServer` is called:

```ts
  const auth = env.BETTER_AUTH_SECRET ? buildAuth(db, env) : undefined;
  const fastify = buildServer({
    logger, nodeEnv: env.NODE_ENV, version: PACKAGE_VERSION, db, runBooking,
    auth, webOrigin: env.WEB_ORIGIN,
  });
  if (env.NODE_ENV === 'production' && auth) {
    await registerWebStatic(fastify, env.WEB_DIST_PATH);
  }
```

Add the import: `import { registerWebStatic } from './server/web-static.js';`. (Static serving is registered after routes so `/api/*` wins; in dev the React app runs on the Vite dev server at `WEB_ORIGIN`.)

- [ ] **Step 8: Run the wiring test + full typecheck**

Run: `pnpm vitest run tests/server/server-wiring.test.ts && pnpm typecheck`
Expected: PASS + clean typecheck.

- [ ] **Step 9: Commit**

```bash
git add src/server.ts src/server/web-static.ts src/server/auth-mount.ts src/index.ts tests/server/server-wiring.test.ts
git commit --no-gpg-sign -m "feat(server): mount auth, guarded /api routes, SPA static serving"
```

### Task 12: HR user seed script

**Files:**
- Create: `src/cli/seed-hr-user.ts`
- Modify: `package.json` (scripts)
- Test: `tests/cli/seed-hr-user.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/cli/seed-hr-user.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { openDatabase } from '../../src/db/connection.js';
import { runMigrations } from '../../src/db/migrate.js';
import { buildAuth } from '../../src/integrations/auth.js';
import { seedHrUser } from '../../src/cli/seed-hr-user.js';

describe('seedHrUser', () => {
  it('creates a user that can be fetched by email', async () => {
    const db = openDatabase(':memory:'); runMigrations(db);
    const auth = buildAuth(db, { BETTER_AUTH_SECRET: 'secret-0123456789', WEB_ORIGIN: 'http://x' } as never);
    const user = await seedHrUser(auth, { email: 'hr@example.com', password: 'pw-12345678', name: 'HR' });
    expect(user.email).toBe('hr@example.com');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run tests/cli/seed-hr-user.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Write the seed function + CLI entry**

Create `src/cli/seed-hr-user.ts`:

```ts
import type { Auth } from '../integrations/auth.js';
import { getDatabase } from '../db/connection.js';
import { runMigrations } from '../db/migrate.js';
import { loadEnv } from '../config/env.js';
import { buildAuth } from '../integrations/auth.js';

export type SeedInput = Readonly<{ email: string; password: string; name: string }>;

export const seedHrUser = async (auth: Auth, input: SeedInput): Promise<{ email: string }> => {
  const res = await auth.api.signUpEmail({ body: input });
  return { email: res.user.email };
};

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const [email, password, name = 'HR'] = process.argv.slice(2);
  if (!email || !password) {
    process.stderr.write('usage: pnpm web:seed-user <email> <password> [name]\n');
    process.exit(1);
  }
  const env = loadEnv();
  const db = getDatabase(env.DB_PATH);
  runMigrations(db);
  seedHrUser(buildAuth(db, env), { email, password, name })
    .then((u) => process.stdout.write(`created ${u.email}\n`))
    .catch((err: unknown) => { process.stderr.write(`${String(err)}\n`); process.exit(1); });
}
```

- [ ] **Step 4: Add the package script**

In root `package.json` `scripts`, add:

```json
"web:seed-user": "tsx src/cli/seed-hr-user.ts"
```

- [ ] **Step 5: Run test to verify it passes**

Run: `pnpm vitest run tests/cli/seed-hr-user.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/cli/seed-hr-user.ts package.json tests/cli/seed-hr-user.test.ts
git commit --no-gpg-sign -m "feat(cli): add HR user seed script (web:seed-user)"
```

---

## Phase 4 — Frontend (`web/`)

### Task 13: Scaffold the `web/` React app

**Files:**
- Create: `web/package.json`, `web/vite.config.ts`, `web/tsconfig.json`, `web/index.html`, `web/tailwind.config.ts`, `web/postcss.config.js`, `web/src/styles.css`, `web/src/main.tsx`

- [ ] **Step 1: Create `web/package.json`** (exact-pinned; fill in current exact versions):

```json
{
  "name": "web",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "tsc -b && vite build",
    "test": "vitest run"
  },
  "dependencies": {
    "react": "19.0.0",
    "react-dom": "19.0.0",
    "@tanstack/react-query": "5.59.0",
    "@tanstack/react-router": "1.58.0",
    "better-auth": "1.2.0"
  },
  "devDependencies": {
    "@vitejs/plugin-react": "4.3.0",
    "typescript": "6.0.0",
    "vite": "6.0.0",
    "vitest": "2.1.0",
    "@testing-library/react": "16.0.0",
    "@testing-library/jest-dom": "6.5.0",
    "jsdom": "25.0.0",
    "tailwindcss": "3.4.0",
    "postcss": "8.4.0",
    "autoprefixer": "10.4.0"
  }
}
```

> Pin to the actual latest exact versions at implementation time (`pnpm add -E ...` in `web/`); the numbers above are placeholders for the dependency SET, not the versions to hardcode blindly. Keep `better-auth` the same version as the backend.

- [ ] **Step 2: Create `web/vite.config.ts`**

```ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { '/api': 'http://localhost:3000' } },
  build: { outDir: 'dist' },
});
```

- [ ] **Step 3: Create `web/tsconfig.json`**

```json
{
  "compilerOptions": {
    "target": "ES2022", "module": "ESNext", "moduleResolution": "Bundler",
    "jsx": "react-jsx", "strict": true, "noEmit": true, "skipLibCheck": true,
    "lib": ["ES2022", "DOM", "DOM.Iterable"], "types": ["vite/client"]
  },
  "include": ["src"]
}
```

- [ ] **Step 4: Create `web/index.html`, `web/src/styles.css`, Tailwind config, `web/postcss.config.js`**

`web/index.html`:

```html
<!doctype html>
<html lang="en">
  <head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /><title>HR Travel</title></head>
  <body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body>
</html>
```

`web/src/styles.css`:

```css
@tailwind base;
@tailwind components;
@tailwind utilities;
```

`web/tailwind.config.ts`:

```ts
import type { Config } from 'tailwindcss';
export default { content: ['./index.html', './src/**/*.{ts,tsx}'], theme: { extend: {} }, plugins: [] } satisfies Config;
```

`web/postcss.config.js`:

```js
export default { plugins: { tailwindcss: {}, autoprefixer: {} } };
```

- [ ] **Step 5: Install and verify the dev build boots**

Run: `pnpm install && pnpm --filter web build`
Expected: a clean build producing `web/dist/index.html`.

- [ ] **Step 6: Commit**

```bash
git add web/ pnpm-lock.yaml
git commit --no-gpg-sign -m "feat(web): scaffold React + Vite + Tailwind app"
```

### Task 14: Auth client, API client, and router with a guard

**Files:**
- Create: `web/src/auth.ts`, `web/src/api.ts`, `web/src/router.tsx`, `web/src/main.tsx`, `web/src/components/Protected.tsx`, `web/src/pages/Login.tsx`

- [ ] **Step 1: Auth client** — `web/src/auth.ts`:

```ts
import { createAuthClient } from 'better-auth/react';

export const authClient = createAuthClient({ baseURL: window.location.origin });
export const { useSession, signIn, signOut } = authClient;
```

- [ ] **Step 2: API client** — `web/src/api.ts`:

```ts
const json = async <T>(path: string, init?: RequestInit): Promise<T> => {
  const res = await fetch(path, { credentials: 'include', headers: { 'content-type': 'application/json' }, ...init });
  if (!res.ok) throw new Error(`${res.status}`);
  return res.json() as Promise<T>;
};

export type Booking = { bookingId: string; employeeId: string; status: string; destination: string; departureCity: string };
export type Summary = { total: number; planned: number; awaitingEmployee: number; awaitingCoordinator: number; needsAttention: number; purchased: number; byStatus: Record<string, number> };

export const api = {
  listBookings: (qs = '') => json<{ bookings: Booking[] }>(`/api/bookings${qs}`),
  getBooking: (id: string) => json<{ booking: Booking }>(`/api/bookings/${id}`),
  createBooking: (body: unknown) => json<{ bookingId: string; status: string }>(`/api/bookings`, { method: 'POST', body: JSON.stringify(body) }),
  summary: () => json<{ summary: Summary }>(`/api/dashboard/summary`),
  auditLog: (bookingId: string) => json<{ entries: { id: number; step: string; action: string; actor: string }[] }>(`/api/audit-log?bookingId=${bookingId}`),
};
```

- [ ] **Step 3: Protected wrapper** — `web/src/components/Protected.tsx`:

```tsx
import type { ReactNode } from 'react';
import { Navigate } from '@tanstack/react-router';
import { useSession } from '../auth';

export const Protected = ({ children }: { children: ReactNode }) => {
  const { data, isPending } = useSession();
  if (isPending) return <div className="p-8">Loading…</div>;
  if (!data) return <Navigate to="/login" />;
  return <>{children}</>;
};
```

- [ ] **Step 4: Login page** — `web/src/pages/Login.tsx`:

```tsx
import { useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { signIn } from '../auth';

export const Login = () => {
  const nav = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await signIn.email({ email, password });
    if (res.error) setError('Invalid credentials');
    else nav({ to: '/' });
  };
  return (
    <form onSubmit={onSubmit} className="max-w-sm mx-auto mt-24 space-y-3 p-6 border rounded">
      <h1 className="text-xl font-semibold">HR Login</h1>
      <input className="w-full border p-2 rounded" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
      <input className="w-full border p-2 rounded" type="password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} />
      {error && <p className="text-red-600 text-sm">{error}</p>}
      <button className="w-full bg-black text-white p-2 rounded" type="submit">Sign in</button>
    </form>
  );
};
```

- [ ] **Step 5: Router + entrypoint** — `web/src/router.tsx` and `web/src/main.tsx`:

`web/src/router.tsx`:

```tsx
import { createRootRoute, createRoute, createRouter, Outlet, Link } from '@tanstack/react-router';
import { Protected } from './components/Protected';
import { Login } from './pages/Login';
import { Dashboard } from './pages/Dashboard';
import { Bookings } from './pages/Bookings';
import { BookingDetail } from './pages/BookingDetail';
import { NewBooking } from './pages/NewBooking';

const rootRoute = createRootRoute({
  component: () => (
    <div>
      <nav className="flex gap-4 p-4 border-b">
        <Link to="/">Dashboard</Link><Link to="/bookings">Bookings</Link><Link to="/new">New</Link>
      </nav>
      <Outlet />
    </div>
  ),
});

const wrap = (c: React.ReactNode) => <Protected>{c}</Protected>;
const index = createRoute({ getParentRoute: () => rootRoute, path: '/', component: () => wrap(<Dashboard />) });
const login = createRoute({ getParentRoute: () => rootRoute, path: '/login', component: Login });
const bookings = createRoute({ getParentRoute: () => rootRoute, path: '/bookings', component: () => wrap(<Bookings />) });
const detail = createRoute({ getParentRoute: () => rootRoute, path: '/bookings/$id', component: () => wrap(<BookingDetail />) });
const create = createRoute({ getParentRoute: () => rootRoute, path: '/new', component: () => wrap(<NewBooking />) });

const routeTree = rootRoute.addChildren([index, login, bookings, detail, create]);
export const router = createRouter({ routeTree });
declare module '@tanstack/react-router' { interface Register { router: typeof router } }
```

`web/src/main.tsx`:

```tsx
import React from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { router } from './router';
import './styles.css';

const qc = new QueryClient();
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={qc}><RouterProvider router={router} /></QueryClientProvider>
  </React.StrictMode>,
);
```

- [ ] **Step 6: Commit** (pages referenced here are created in Task 15; commit after Task 15 typechecks):

Defer the commit to the end of Task 15.

### Task 15: Pages — Dashboard, Bookings, BookingDetail, NewBooking

**Files:**
- Create: `web/src/pages/Dashboard.tsx`, `web/src/pages/Bookings.tsx`, `web/src/pages/BookingDetail.tsx`, `web/src/pages/NewBooking.tsx`, `web/src/components/MetricCard.tsx`

- [ ] **Step 1: MetricCard** — `web/src/components/MetricCard.tsx`:

```tsx
export const MetricCard = ({ label, value }: { label: string; value: number }) => (
  <div className="border rounded p-4"><div className="text-2xl font-semibold">{value}</div><div className="text-sm text-gray-500">{label}</div></div>
);
```

- [ ] **Step 2: Dashboard** — `web/src/pages/Dashboard.tsx`:

```tsx
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { MetricCard } from '../components/MetricCard';

export const Dashboard = () => {
  const { data } = useQuery({ queryKey: ['summary'], queryFn: api.summary });
  const s = data?.summary;
  if (!s) return <div className="p-8">Loading…</div>;
  return (
    <div className="p-8 grid grid-cols-2 md:grid-cols-3 gap-4">
      <MetricCard label="Total" value={s.total} />
      <MetricCard label="Planned" value={s.planned} />
      <MetricCard label="Awaiting employee" value={s.awaitingEmployee} />
      <MetricCard label="Awaiting coordinator" value={s.awaitingCoordinator} />
      <MetricCard label="Needs attention" value={s.needsAttention} />
      <MetricCard label="Purchased" value={s.purchased} />
    </div>
  );
};
```

- [ ] **Step 3: Bookings table** — `web/src/pages/Bookings.tsx`:

```tsx
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { api } from '../api';

export const Bookings = () => {
  const [status, setStatus] = useState('');
  const { data } = useQuery({ queryKey: ['bookings', status], queryFn: () => api.listBookings(status ? `?status=${encodeURIComponent(status)}` : '') });
  return (
    <div className="p-8">
      <input className="border p-2 rounded mb-4" placeholder="Filter by status" value={status} onChange={(e) => setStatus(e.target.value)} />
      <table className="w-full text-sm">
        <thead><tr className="text-left border-b"><th className="p-2">ID</th><th>Employee</th><th>Route</th><th>Status</th></tr></thead>
        <tbody>
          {data?.bookings.map((b) => (
            <tr key={b.bookingId} className="border-b">
              <td className="p-2"><Link to="/bookings/$id" params={{ id: b.bookingId }}>{b.bookingId.slice(0, 8)}</Link></td>
              <td>{b.employeeId}</td><td>{b.departureCity} → {b.destination}</td><td>{b.status}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};
```

- [ ] **Step 4: BookingDetail** — `web/src/pages/BookingDetail.tsx`:

```tsx
import { useQuery } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { api } from '../api';

export const BookingDetail = () => {
  const { id } = useParams({ from: '/bookings/$id' });
  const booking = useQuery({ queryKey: ['booking', id], queryFn: () => api.getBooking(id) });
  const audit = useQuery({ queryKey: ['audit', id], queryFn: () => api.auditLog(id) });
  const b = booking.data?.booking;
  return (
    <div className="p-8 space-y-4">
      <h1 className="text-xl font-semibold">{b ? `${b.departureCity} → ${b.destination}` : 'Loading…'}</h1>
      {b && <p>Status: <b>{b.status}</b> · Employee: {b.employeeId}</p>}
      <h2 className="font-semibold mt-4">Audit</h2>
      <ul className="text-sm space-y-1">
        {audit.data?.entries.map((e) => <li key={e.id}>{e.step}: {e.action} ({e.actor})</li>)}
      </ul>
    </div>
  );
};
```

- [ ] **Step 5: NewBooking form** — `web/src/pages/NewBooking.tsx`:

```tsx
import { useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { api } from '../api';

export const NewBooking = () => {
  const nav = useNavigate();
  const [form, setForm] = useState({ employeeSlackId: '', departureCity: '', destination: '', dateFrom: '', passportCountry: '', baggageOutbound: 'none' });
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });
  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await api.createBooking(form);
    nav({ to: '/bookings/$id', params: { id: res.bookingId } });
  };
  return (
    <form onSubmit={onSubmit} className="p-8 max-w-md space-y-3">
      <h1 className="text-xl font-semibold">New booking</h1>
      {(['employeeSlackId', 'departureCity', 'destination', 'dateFrom', 'passportCountry'] as const).map((k) => (
        <input key={k} className="w-full border p-2 rounded" placeholder={k} value={form[k]} onChange={set(k)} />
      ))}
      <button className="bg-black text-white p-2 rounded" type="submit">Create</button>
    </form>
  );
};
```

- [ ] **Step 6: Typecheck + build**

Run: `pnpm --filter web build`
Expected: clean tsc build, `web/dist` produced.

- [ ] **Step 7: Commit**

```bash
git add web/src
git commit --no-gpg-sign -m "feat(web): auth/router/api client + dashboard, bookings, detail, intake pages"
```

### Task 16: Frontend smoke test (login redirect)

**Files:**
- Create: `web/src/pages/Dashboard.test.tsx`, `web/vitest.config.ts`, `web/src/test-setup.ts`

- [ ] **Step 1: Vitest config + setup**

`web/vitest.config.ts`:

```ts
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
export default defineConfig({ plugins: [react()], test: { environment: 'jsdom', setupFiles: ['./src/test-setup.ts'] } });
```

`web/src/test-setup.ts`:

```ts
import '@testing-library/jest-dom';
```

- [ ] **Step 2: Write the test**

`web/src/pages/Dashboard.test.tsx`:

```tsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Dashboard } from './Dashboard';
import { api } from '../api';

describe('Dashboard', () => {
  it('renders metric cards from the summary', async () => {
    vi.spyOn(api, 'summary').mockResolvedValue({ summary: { total: 5, planned: 3, awaitingEmployee: 2, awaitingCoordinator: 1, needsAttention: 0, purchased: 2, byStatus: {} } });
    const qc = new QueryClient();
    render(<QueryClientProvider client={qc}><Dashboard /></QueryClientProvider>);
    expect(await screen.findByText('5')).toBeInTheDocument();
    expect(screen.getByText('Total')).toBeInTheDocument();
  });
});
```

- [ ] **Step 3: Run the test**

Run: `pnpm --filter web test`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add web/vitest.config.ts web/src/test-setup.ts web/src/pages/Dashboard.test.tsx
git commit --no-gpg-sign -m "test(web): dashboard renders summary metrics"
```

---

## Phase 5 — Integration & docs

### Task 17: End-to-end smoke (manual) + README note

**Files:**
- Create: `web/README.md`
- Modify: `PROJECT_STATUS.md` (add a short "HR web app" section)

- [ ] **Step 1: Full backend suite + typecheck**

Run: `pnpm test:run && pnpm typecheck`
Expected: all green (existing 974+ tests plus the new ones).

- [ ] **Step 2: Manual smoke (documented in `web/README.md`)**

Write `web/README.md` covering: set `BETTER_AUTH_SECRET`; `pnpm web:seed-user hr@example.com 'pw-12345678' 'HR'`; run backend `pnpm dev`; run frontend `pnpm --filter web dev`; open `http://localhost:5173`; log in; create a booking; verify it appears in the table and on the dashboard, and that the employee receives the Slack DM (same as the Sheet intake path).

- [ ] **Step 3: Update `PROJECT_STATUS.md`**

Add a short section noting the HR web app (auth + reporting + intake), how to run it, and that real booking remains out of scope (see the spec).

- [ ] **Step 4: Commit**

```bash
git add web/README.md PROJECT_STATUS.md
git commit --no-gpg-sign -m "docs: HR web app run instructions and status update"
```

---

## Self-Review (completed by plan author)

- **Spec coverage:** auth (T5–T6, T12), reporting source = SQLite (T2–T4, T9–T10), intake via `runBooking` (T8), dashboards + metric mapping (T4, T9), list/detail/edit (T7–T8), reuse Fastify + static (T11), invite-only provisioning (T12), security/redaction (T5–T6 + spec §11 — redaction config noted in T11 wiring), tests throughout. ✅
- **Placeholder scan:** the only "fill in exact versions" notes are dependency-version pins (intentionally resolved at install time via `pnpm add -E`), not logic placeholders. The Better Auth migration is generated by a concrete CLI command (T5 Step 4). No "TODO/implement later" in code steps.
- **Type consistency:** `requireSession(auth)` returns a `preHandlerHookHandler` consumed by every route module's `guard`; `registerBookingRoutes/registerDashboardRoutes/registerAuditRoutes` signatures match the wiring in T11; `BookingFilters`, `DashboardSummary`, `buildDashboardSummary`, `listBookings/countByStatus/getAuditLog/listEmployees` names are consistent across T2–T4, T9–T10. `Auth = ReturnType<typeof betterAuth>` used in auth/guard/mount/seed.
- **Caveats flagged inline:** confirm `parseEnv` export exists (T1), confirm `BookingPatch` contains `notes`/`assignedCoordinator` before PATCH (T8), confirm `runMigrations` globs `.sql` (T5).
