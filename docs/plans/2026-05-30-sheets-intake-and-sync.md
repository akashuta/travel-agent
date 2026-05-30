# Google Sheets Intake + Status Sync — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax. End every commit message with the repo's `Co-Authored-By` trailer.

**Goal:** Make the Google Sheet bidirectional — a `trigger=start` row creates and runs a booking (intake), and every booking-status change pushes back to that employee's row (sync) — wiring the real Sheets client when Google creds are present, else keeping the stub.

**Architecture:** Status sync runs inline in the state machine via the existing post-commit `emitSheetSync(bookingId)` seam (errors swallowed). Intake runs in the existing periodic `sheet-sync` BullMQ tick: read rows → `trigger=start` + no active booking → map → insert(`Pending`) → clearTrigger → run graph. Real-vs-stub is decided once in `boot()` and threaded into both the agents (`wire-boot`) and the scheduler.

**Tech Stack:** TypeScript (NodeNext, strict), better-sqlite3, BullMQ, googleapis (already implemented in `sheets.ts`), Vitest, pino.

Spec: `docs/specs/2026-05-30-sheets-intake-and-sync.md`.

---

### Task 1: Expose `readAllRows` on `SheetsPort` (plumbing)

**Files:**
- Modify: `src/integrations/ports.ts` (SheetsPort type + BookingRow import)
- Modify: `src/integrations/wire.ts:72-80` (buildSheetsPort)
- Modify: `src/integrations/stub-ports.ts:4-16` (stubSheetsPort)
- Modify: `tests/_fakes/sheets.ts` (createSheetsFake)

This is structural glue (the real client already has `readAllRows`); it is verified by `pnpm typecheck`, and exercised behaviourally by Tasks 3–4.

- [ ] **Step 1: Add `readAllRows` to the port type.** In `src/integrations/ports.ts`, ensure `BookingRow` is imported from `./sheets-schema.js` (alongside the existing `AgentWritableFields` / `AuditSheetEntry` imports), then add the first member:

```ts
export type SheetsPort = Readonly<{
  readAllRows(): Promise<readonly BookingRow[]>;
  updateRow(rowNumber: number, fields: AgentWritableFields): Promise<void>;
  clearTrigger(rowNumber: number): Promise<void>;
  appendAuditLog(entry: AuditSheetEntry): Promise<void>;
  findRowByEmployeeId(employeeId: string): Promise<SheetsBookingLocator | null>;
}>;
```

- [ ] **Step 2: Forward it in `buildSheetsPort`** (`src/integrations/wire.ts`):

```ts
export const buildSheetsPort = (client: SheetsClient): SheetsPort => {
  const port: SheetsPort = {
    readAllRows: () => client.readAllRows(),
    updateRow: (rowNumber, fields) => client.updateRow(rowNumber, fields),
    clearTrigger: (rowNumber) => client.clearTrigger(rowNumber),
    appendAuditLog: (entry) => client.appendAuditLog(entry),
    findRowByEmployeeId: (employeeId) => client.findRowByEmployeeId(employeeId),
  };
  return Object.freeze(port);
};
```

- [ ] **Step 3: Implement it in the stub** (`src/integrations/stub-ports.ts`), as the first member of `stubSheetsPort`:

```ts
    readAllRows: async () => {
      logger.debug({ event: 'sheets-stub', op: 'readAllRows' }, 'stub sheets: readAllRows -> []');
      return [];
    },
```

- [ ] **Step 4: Add it to the test fake** (`tests/_fakes/sheets.ts`): add `readAllRows: ReturnType<typeof vi.fn>` to `SheetsFake`, and in `createSheetsFake` add `const readAllRows = vi.fn(async (): Promise<readonly import('../../src/integrations/sheets-schema.js').BookingRow[]> => []);` returning it in the frozen object (first key).

- [ ] **Step 5: Verify typecheck.** Run: `pnpm typecheck` — Expected: clean (no errors).

- [ ] **Step 6: Commit.** `git add -A && git commit -m "feat(sheets): expose readAllRows on SheetsPort"`

---

### Task 2: `sheetRowToNewBooking` mapper

**Files:**
- Create: `src/services/sheet-intake.ts`
- Create: `tests/services/sheet-intake.test.ts`

- [ ] **Step 1: Write the failing test** (`tests/services/sheet-intake.test.ts`):

```ts
import { describe, expect, it } from 'vitest';
import type { BookingRow } from '../../src/integrations/sheets-schema.js';
import { sheetRowToNewBooking } from '../../src/services/sheet-intake.js';

const row = (overrides: Partial<BookingRow> = {}): BookingRow => ({
  rowNumber: 2,
  employeeId: 'U_emp_1',
  employeeName: 'Alex',
  email: 'a@b.com',
  slackHandle: '@alex',
  department: 'Eng',
  team: 'Core',
  departureCity: 'Kyiv',
  departureAirportPref: 'KBP',
  destination: 'Lisbon',
  departureFrom: '2026-07-01',
  departureTo: '2026-07-08',
  returnDate: '2026-07-08',
  returnCity: 'Kyiv',
  returnAirportPref: 'KBP',
  passportCountry: 'UA',
  baggageOutbound: 'carry-on',
  baggageReturn: 'none',
  arrivalConstraint: '',
  departureConstraint: '',
  plus1: false,
  ppApproved: 'yes',
  notes: '',
  escalationReason: '',
  assignedCoordinator: '',
  trigger: 'start',
  status: '',
  bookingLink: '',
  confirmedFlightDetails: '',
  ...overrides,
});

describe('sheetRowToNewBooking', () => {
  it('maps a complete row to a Pending NewBooking', () => {
    const nb = sheetRowToNewBooking(() => 'bk-1', row());
    expect(nb).not.toBeNull();
    expect(nb).toMatchObject({
      bookingId: 'bk-1',
      employeeId: 'U_emp_1',
      status: 'Pending',
      departureCity: 'Kyiv',
      destination: 'Lisbon',
      departureAirports: ['KBP'],
      returnAirports: ['KBP'],
      returnCity: 'Kyiv',
      dates: { from: '2026-07-01', to: '2026-07-08', return: '2026-07-08' },
      baggageOutbound: 'carry-on',
      baggageReturn: 'none',
      passportCountry: 'UA',
      travelingWithPlus1: false,
      ppApproved: 'yes',
    });
  });

  it('returns null when a required field is missing', () => {
    expect(sheetRowToNewBooking(() => 'x', row({ destination: '' }))).toBeNull();
    expect(sheetRowToNewBooking(() => 'x', row({ departureFrom: '' }))).toBeNull();
    expect(sheetRowToNewBooking(() => 'x', row({ employeeId: '' }))).toBeNull();
  });

  it('returns null when passportCountry is not 2 letters', () => {
    expect(sheetRowToNewBooking(() => 'x', row({ passportCountry: 'UKR' }))).toBeNull();
  });

  it('returns null when baggageOutbound is not a valid enum', () => {
    expect(sheetRowToNewBooking(() => 'x', row({ baggageOutbound: 'huge' }))).toBeNull();
  });

  it('defaults optional fields (no return, invalid return baggage -> none)', () => {
    const nb = sheetRowToNewBooking(() => 'x', row({ returnCity: '', returnDate: '', departureTo: '', baggageReturn: '' }));
    expect(nb?.returnCity).toBeNull();
    expect(nb?.dates).toEqual({ from: '2026-07-01' });
    expect(nb?.baggageReturn).toBe('none');
  });
});
```

- [ ] **Step 2: Run test to verify it fails.** Run: `pnpm vitest run tests/services/sheet-intake.test.ts` — Expected: FAIL, "Cannot find module '../../src/services/sheet-intake.js'".

- [ ] **Step 3: Write the mapper** (`src/services/sheet-intake.ts`):

```ts
import type { BookingRow } from '../integrations/sheets-schema.js';
import type { NewBooking, BaggageType } from '../db/schema.js';

const BAGGAGE = new Set<BaggageType>(['carry-on', 'checked', 'none']);

const asBaggage = (raw: string, fallback: BaggageType): BaggageType =>
  BAGGAGE.has(raw as BaggageType) ? (raw as BaggageType) : fallback;

export const sheetRowToNewBooking = (
  newId: () => string,
  row: BookingRow,
): NewBooking | null => {
  const required = [
    row.employeeId,
    row.departureCity,
    row.destination,
    row.departureFrom,
    row.passportCountry,
    row.baggageOutbound,
  ];
  if (required.some((v) => v.length === 0)) return null;
  if (row.passportCountry.length !== 2) return null;
  if (!BAGGAGE.has(row.baggageOutbound as BaggageType)) return null;
  return {
    bookingId: newId(),
    employeeId: row.employeeId,
    status: 'Pending',
    departureCity: row.departureCity,
    returnCity: row.returnCity.length > 0 ? row.returnCity : null,
    departureAirports: row.departureAirportPref.length > 0 ? [row.departureAirportPref] : [],
    returnAirports: row.returnAirportPref.length > 0 ? [row.returnAirportPref] : [],
    destination: row.destination,
    dates: {
      from: row.departureFrom,
      ...(row.departureTo.length > 0 ? { to: row.departureTo } : {}),
      ...(row.returnDate.length > 0 ? { return: row.returnDate } : {}),
    },
    baggageOutbound: row.baggageOutbound as BaggageType,
    baggageReturn: asBaggage(row.baggageReturn, 'none'),
    passportCountry: row.passportCountry,
    travelingWithPlus1: row.plus1,
    ppApproved: row.ppApproved,
    flightOptions: [],
    selectedOption: null,
    visaStatus: null,
    escalationReason: null,
    selfPurchase: false,
    receiptData: null,
    assignedCoordinator: row.assignedCoordinator.length > 0 ? row.assignedCoordinator : null,
  };
};
```

- [ ] **Step 4: Run test to verify it passes.** Run: `pnpm vitest run tests/services/sheet-intake.test.ts` — Expected: PASS (5 tests).

- [ ] **Step 5: Commit.** `git add -A && git commit -m "feat(sheets): sheetRowToNewBooking mapper"`

---

### Task 3: `buildSheetSync` (status push)

**Files:**
- Create: `src/services/sheet-sync.ts`
- Create: `tests/services/sheet-sync.test.ts`

- [ ] **Step 1: Write the failing test** (`tests/services/sheet-sync.test.ts`):

```ts
import { describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import { freshTempDb, sampleBooking } from '../db/helpers.js';
import { insertBooking } from '../../src/db/queries.js';
import { transition as smTransition } from '../../src/services/state-machine.js';
import { appendAuditEntry } from '../../src/db/queries.js';
import { createSheetsFake } from '../_fakes/index.js';
import { buildSheetSync } from '../../src/services/sheet-sync.js';

const logger = pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

describe('buildSheetSync', () => {
  it('writes the status to the employee row when the row exists', async () => {
    const { db } = freshTempDb();
    const booking = insertBooking(db, sampleBooking({ ppApproved: 'yes' }));
    const sheets = createSheetsFake();
    sheets.findRowByEmployeeId.mockResolvedValueOnce({ rowNumber: 5, trigger: '' });
    const sync = buildSheetSync({ db, sheets, logger });

    await sync(booking.bookingId);

    expect(sheets.findRowByEmployeeId).toHaveBeenCalledWith(booking.employeeId);
    expect(sheets.updateRow).toHaveBeenCalledWith(5, { status: 'Pending' });
  });

  it('includes escalationReason when present', async () => {
    const { db } = freshTempDb();
    const booking = insertBooking(db, sampleBooking({ ppApproved: 'yes' }));
    await smTransition(
      { db, appendAudit: appendAuditEntry, emitSheetSync: async () => undefined, now: () => new Date(), logger },
      booking.bookingId,
      'Escalated',
      'missing required field: destination',
    );
    const sheets = createSheetsFake();
    sheets.findRowByEmployeeId.mockResolvedValueOnce({ rowNumber: 7, trigger: '' });
    const sync = buildSheetSync({ db, sheets, logger });

    await sync(booking.bookingId);

    expect(sheets.updateRow).toHaveBeenCalledWith(
      7,
      expect.objectContaining({ status: 'Escalated', escalationReason: expect.any(String) }),
    );
  });

  it('is a safe no-op when the booking has no sheet row', async () => {
    const { db } = freshTempDb();
    const booking = insertBooking(db, sampleBooking({ ppApproved: 'yes' }));
    const sheets = createSheetsFake();
    sheets.findRowByEmployeeId.mockResolvedValueOnce(null);
    const sync = buildSheetSync({ db, sheets, logger });

    await sync(booking.bookingId);

    expect(sheets.updateRow).not.toHaveBeenCalled();
  });

  it('is a safe no-op when the booking does not exist', async () => {
    const { db } = freshTempDb();
    const sheets = createSheetsFake();
    const sync = buildSheetSync({ db, sheets, logger });

    await sync('missing');

    expect(sheets.findRowByEmployeeId).not.toHaveBeenCalled();
    expect(sheets.updateRow).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test to verify it fails.** Run: `pnpm vitest run tests/services/sheet-sync.test.ts` — Expected: FAIL, "Cannot find module '../../src/services/sheet-sync.js'".

- [ ] **Step 3: Write the service** (`src/services/sheet-sync.ts`):

```ts
import type { Logger } from '../utils/logger.js';
import type { SqliteDatabase } from '../db/connection.js';
import type { SheetsPort } from '../integrations/ports.js';
import type { AgentWritableFields } from '../integrations/sheets-schema.js';
import { getBookingById } from '../db/queries.js';

export type SheetSyncDeps = Readonly<{
  db: SqliteDatabase;
  sheets: SheetsPort;
  logger: Logger;
}>;

const writableFor = (status: string, escalationReason: string | null): AgentWritableFields =>
  escalationReason && escalationReason.length > 0 ? { status, escalationReason } : { status };

export const buildSheetSync =
  (deps: SheetSyncDeps) =>
  async (bookingId: string): Promise<void> => {
    const booking = getBookingById(deps.db, bookingId);
    if (!booking) {
      deps.logger.debug({ event: 'sheet-sync.no_booking', bookingId }, 'sheet-sync: booking not found');
      return;
    }
    const loc = await deps.sheets.findRowByEmployeeId(booking.employeeId);
    if (!loc) {
      deps.logger.debug(
        { event: 'sheet-sync.no_row', bookingId, employeeId: booking.employeeId },
        'sheet-sync: no sheet row for employee',
      );
      return;
    }
    await deps.sheets.updateRow(loc.rowNumber, writableFor(booking.status, booking.escalationReason));
  };
```

- [ ] **Step 4: Run test to verify it passes.** Run: `pnpm vitest run tests/services/sheet-sync.test.ts` — Expected: PASS (4 tests).

- [ ] **Step 5: Commit.** `git add -A && git commit -m "feat(sheets): buildSheetSync pushes status to the employee row"`

---

### Task 4: `buildSheetIntake` (read → create → run)

**Files:**
- Modify: `src/services/sheet-intake.ts` (append the intake factory below the mapper)
- Modify: `tests/services/sheet-intake.test.ts` (add an `buildSheetIntake` describe block)

- [ ] **Step 1: Write the failing test** (append to `tests/services/sheet-intake.test.ts`):

```ts
import { vi } from 'vitest';
import pino from 'pino';
import { freshTempDb, sampleBooking } from '../db/helpers.js';
import { insertBooking, listBookingsByEmployee } from '../../src/db/queries.js';
import { createSheetsFake } from '../_fakes/index.js';
import { buildSheetIntake } from '../../src/services/sheet-intake.js';

const intakeLogger = pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

describe('buildSheetIntake', () => {
  it('creates a booking, clears the trigger, and starts the graph for a trigger=start row', async () => {
    const { db } = freshTempDb();
    const sheets = createSheetsFake();
    sheets.readAllRows.mockResolvedValueOnce([row({ employeeId: 'U_new', trigger: 'start' })]);
    const startBooking = vi.fn(async () => undefined);
    const intake = buildSheetIntake({ db, sheets, startBooking, ids: { newId: () => 'bk-new' }, logger: intakeLogger });

    await intake();

    expect(listBookingsByEmployee(db, 'U_new')).toHaveLength(1);
    expect(sheets.clearTrigger).toHaveBeenCalledWith(2);
    expect(startBooking).toHaveBeenCalledTimes(1);
  });

  it('skips a row whose employee already has an active booking', async () => {
    const { db } = freshTempDb();
    insertBooking(db, sampleBooking({ employeeId: 'U_busy', status: 'Searching', ppApproved: 'yes' }));
    const sheets = createSheetsFake();
    sheets.readAllRows.mockResolvedValueOnce([row({ employeeId: 'U_busy', trigger: 'start' })]);
    const startBooking = vi.fn(async () => undefined);
    const intake = buildSheetIntake({ db, sheets, startBooking, ids: { newId: () => 'bk-x' }, logger: intakeLogger });

    await intake();

    expect(startBooking).not.toHaveBeenCalled();
    expect(sheets.clearTrigger).not.toHaveBeenCalled();
  });

  it('skips rows without trigger=start and skips invalid rows', async () => {
    const { db } = freshTempDb();
    const sheets = createSheetsFake();
    sheets.readAllRows.mockResolvedValueOnce([
      row({ employeeId: 'U_a', trigger: '' }),
      row({ employeeId: 'U_b', trigger: 'start', destination: '' }),
    ]);
    const startBooking = vi.fn(async () => undefined);
    const intake = buildSheetIntake({ db, sheets, startBooking, ids: { newId: () => 'bk-y' }, logger: intakeLogger });

    await intake();

    expect(startBooking).not.toHaveBeenCalled();
    expect(listBookingsByEmployee(db, 'U_b')).toHaveLength(0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails.** Run: `pnpm vitest run tests/services/sheet-intake.test.ts` — Expected: FAIL, "buildSheetIntake is not a function".

- [ ] **Step 3: Append the intake factory** to `src/services/sheet-intake.ts`:

```ts
import type { Logger } from '../utils/logger.js';
import type { SqliteDatabase } from '../db/connection.js';
import type { SheetsPort } from '../integrations/ports.js';
import type { Booking } from '../db/schema.js';
import { insertBooking, listBookingsByEmployee } from '../db/queries.js';
import { TERMINAL_STATUSES } from '../services/state-machine.js';

export type SheetIntakeDeps = Readonly<{
  db: SqliteDatabase;
  sheets: SheetsPort;
  startBooking: (booking: Booking) => Promise<void>;
  ids: Readonly<{ newId: () => string }>;
  logger: Logger;
}>;

const hasActiveBooking = (deps: SheetIntakeDeps, employeeId: string): boolean =>
  listBookingsByEmployee(deps.db, employeeId).some((b) => !TERMINAL_STATUSES.has(b.status));

export const buildSheetIntake =
  (deps: SheetIntakeDeps) =>
  async (): Promise<void> => {
    const rows = await deps.sheets.readAllRows();
    const triggered = rows.filter((r) => r.trigger.trim().toLowerCase() === 'start');
    await triggered.reduce<Promise<void>>(async (prev, row) => {
      await prev;
      if (hasActiveBooking(deps, row.employeeId)) {
        deps.logger.info(
          { event: 'sheet-intake.skip_active', employeeId: row.employeeId },
          'intake skipped: active booking exists',
        );
        return;
      }
      const newBooking = sheetRowToNewBooking(deps.ids.newId, row);
      if (!newBooking) {
        deps.logger.warn(
          { event: 'sheet-intake.invalid_row', rowNumber: row.rowNumber, employeeId: row.employeeId },
          'intake skipped: row failed validation',
        );
        return;
      }
      const booking = insertBooking(deps.db, newBooking);
      await deps.sheets.clearTrigger(row.rowNumber);
      await deps.startBooking(booking);
      deps.logger.info(
        { event: 'sheet-intake.created', bookingId: booking.bookingId, employeeId: booking.employeeId },
        'intake: booking created and started',
      );
    }, Promise.resolve());
  };
```

Note: the `TERMINAL_STATUSES` import is the project's terminal-status set re-exported from `state-machine.ts`; a `+1 — manual handling` booking is NOT terminal, so it correctly counts as active and blocks re-intake.

- [ ] **Step 4: Run test to verify it passes.** Run: `pnpm vitest run tests/services/sheet-intake.test.ts` — Expected: PASS (all tests, mapper + intake).

- [ ] **Step 5: Commit.** `git add -A && git commit -m "feat(sheets): buildSheetIntake creates+runs bookings from trigger=start rows"`

---

### Task 5: Wire intake into the `sheet-sync` worker

**Files:**
- Modify: `src/jobs/types.ts` (HandlerDeps += `sheets`, `startBooking`)
- Modify: `src/jobs/handlers/sheet-sync.ts` (run intake)
- Modify: `src/jobs/scheduler.ts` (thread `sheets` + `startBooking` into HandlerDeps)
- Create: `tests/jobs/sheet-sync-handler.test.ts`

- [ ] **Step 1: Write the failing test** (`tests/jobs/sheet-sync-handler.test.ts`):

```ts
import { describe, expect, it, vi } from 'vitest';
import type { Job } from 'bullmq';
import pino from 'pino';
import { freshTempDb } from '../db/helpers.js';
import { listBookingsByEmployee } from '../../src/db/queries.js';
import { createSheetsFake } from '../_fakes/index.js';
import { makeSheetSyncHandler } from '../../src/jobs/handlers/sheet-sync.js';
import type { HandlerDeps, JobData } from '../../src/jobs/types.js';

const logger = pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

const sheetRow = (employeeId: string) => ({
  rowNumber: 2, employeeId, employeeName: '', email: '', slackHandle: '', department: '', team: '',
  departureCity: 'Kyiv', departureAirportPref: '', destination: 'Lisbon', departureFrom: '2026-07-01',
  departureTo: '', returnDate: '', returnCity: '', returnAirportPref: '', passportCountry: 'UA',
  baggageOutbound: 'carry-on', baggageReturn: 'none', arrivalConstraint: '', departureConstraint: '',
  plus1: false, ppApproved: 'yes' as const, notes: '', escalationReason: '', assignedCoordinator: '',
  trigger: 'start', status: '', bookingLink: '', confirmedFlightDetails: '',
});

describe('makeSheetSyncHandler', () => {
  it('runs intake on tick — creates a booking from a trigger=start row', async () => {
    const { db } = freshTempDb();
    const sheets = createSheetsFake();
    sheets.readAllRows.mockResolvedValueOnce([sheetRow('U_tick')]);
    const startBooking = vi.fn(async () => undefined);
    const deps = {
      env: {} as HandlerDeps['env'],
      db,
      queries: { healthCheck: () => true as const } as unknown as HandlerDeps['queries'],
      queues: {} as HandlerDeps['queues'],
      stateMachine: {} as HandlerDeps['stateMachine'],
      agents: {} as HandlerDeps['agents'],
      sheets,
      startBooking,
      logger,
    } satisfies HandlerDeps;

    await makeSheetSyncHandler(deps)({ data: { bookingId: 'sheet-sync', enqueuedAt: 0 } } as Job<JobData>);

    expect(listBookingsByEmployee(db, 'U_tick')).toHaveLength(1);
    expect(startBooking).toHaveBeenCalledTimes(1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails.** Run: `pnpm vitest run tests/jobs/sheet-sync-handler.test.ts` — Expected: FAIL (typecheck/runtime: `sheets`/`startBooking` not on HandlerDeps, handler ignores them).

- [ ] **Step 3: Extend `HandlerDeps`** (`src/jobs/types.ts`): add an import `import type { SheetsPort } from '../integrations/ports.js';` and two fields to `HandlerDeps`:

```ts
export type HandlerDeps = Readonly<{
  env: Env;
  db: DbHandle;
  queries: QueriesShim;
  queues: Queues;
  stateMachine: StateMachineShim;
  agents: AgentNodes;
  sheets: SheetsPort;
  startBooking: (booking: Booking) => Promise<void>;
  logger: pino.Logger;
}>;
```

- [ ] **Step 4: Rewrite the handler** (`src/jobs/handlers/sheet-sync.ts`):

```ts
import { randomUUID } from 'node:crypto';
import type { Job, Processor } from 'bullmq';
import type { HandlerDeps, JobData } from '../types.js';
import { buildSheetIntake } from '../../services/sheet-intake.js';

export const makeSheetSyncHandler = (deps: HandlerDeps): Processor<JobData> => {
  const intake = buildSheetIntake({
    db: deps.db,
    sheets: deps.sheets,
    startBooking: deps.startBooking,
    ids: { newId: () => randomUUID() },
    logger: deps.logger,
  });
  return async (_job: Job<JobData>): Promise<void> => {
    deps.queries.healthCheck(deps.db);
    await intake().catch((err: unknown) => {
      deps.logger.error(
        { event: 'sheet-sync.intake_failed', err: err instanceof Error ? err.message : String(err) },
        'sheet-sync intake failed',
      );
    });
  };
};
```

- [ ] **Step 5: Thread the new deps through the scheduler** (`src/jobs/scheduler.ts`): add `sheets: SheetsPort` and `startBooking: (booking: Booking) => Promise<void>` to `SchedulerStartInput` (import `SheetsPort` from `../integrations/ports.js` and `Booking` from `../db/schema.js`), then include them when building `deps: HandlerDeps`:

```ts
  const deps: HandlerDeps = {
    env: input.env,
    db: input.db,
    queries: input.queries,
    queues,
    stateMachine: input.stateMachine,
    agents: input.agents,
    sheets: input.sheets,
    startBooking: input.startBooking,
    logger: input.logger,
  };
```

- [ ] **Step 6: Run test + typecheck.** Run: `pnpm vitest run tests/jobs/sheet-sync-handler.test.ts` then `pnpm typecheck`. Expected: test PASS; typecheck will FAIL only at `src/index.ts` (startScheduler now needs `sheets`+`startBooking`) — fixed in Task 6.

- [ ] **Step 7: Commit.** `git add -A && git commit -m "feat(sheets): run sheet intake on the periodic sheet-sync tick"`

---

### Task 6: Boot wiring — real Sheets when creds present

**Files:**
- Modify: `src/integrations/wire-boot.ts` (optional `sheets` + `emitSheetSync` inputs)
- Modify: `src/index.ts` (build sheets port + emitSheetSync once; thread into agents, state-machine adapter, scheduler)

- [ ] **Step 1: Make `wire-boot` accept optional real Sheets + sync.** In `src/integrations/wire-boot.ts`:
  - Add to `WireBootInput`: `sheets?: SheetsPort;` and `emitSheetSync?: (bookingId: string) => Promise<void>;` (import `SheetsPort` from `./ports.js`).
  - Change `buildTransition` to take the sync:

```ts
const buildTransition =
  (db: SqliteDatabase, logger: Logger, emitSheetSync: (bookingId: string) => Promise<void>): AgentTransition =>
  async (bookingId, _from, to, reason) => {
    await runTransition(
      { db, appendAudit: appendAuditEntry, emitSheetSync, now: () => new Date(), logger },
      bookingId,
      to,
      reason,
    );
  };
```

  - In `buildWiredAgents`, resolve defaults and use them:

```ts
  const sheets = input.sheets ?? stubSheetsPort(logger);
  const emitSheetSync = input.emitSheetSync ?? (async () => undefined);
  const ports: Ports = {
    slack: buildSlackPort({ app: slackApp, logger, coordinatorChannelId }),
    duffel: buildDuffelPort(buildDuffelClient(env, logger)),
    sheets,
    gmail: stubGmailPort(logger),
    sherpa: buildSherpaPort(buildVisaChecker({ db })),
    jobs,
    llm: buildLlmPort(llm, env),
  };
  const deps = assembleAgentDeps({
    db,
    ports,
    transition: buildTransition(db, logger, emitSheetSync),
    resolver: { resolve },
    ids: buildIds(),
    clock: buildClock(),
    logger,
  });
```

- [ ] **Step 2: Build the real Sheets port + sync once in `boot()`** (`src/index.ts`). Add imports:

```ts
import { buildSheetsPort } from './integrations/wire.js';
import { buildSheetsApi, buildSheetsClient } from './integrations/sheets.js';
import { stubSheetsPort } from './integrations/stub-ports.js';
import { buildSheetSync } from './services/sheet-sync.js';
import type { SheetsPort } from './integrations/ports.js';
```

  Right after `const db = getDatabase(...)` + migrations and before building agents, add:

```ts
  const sheetId = env.GOOGLE_SHEET_ID;
  const saJson = env.GOOGLE_SERVICE_ACCOUNT_JSON;
  const sheetsPort: SheetsPort =
    sheetId && saJson
      ? buildSheetsPort(buildSheetsClient(buildSheetsApi(env), sheetId))
      : stubSheetsPort(logger);
  const emitSheetSync =
    sheetId && saJson ? buildSheetSync({ db, sheets: sheetsPort, logger }) : sheetSyncNoop;
  logger.info({ event: 'sheets-wired', real: Boolean(sheetId && saJson) }, 'sheets port resolved');
```

- [ ] **Step 3: Use them in the agents + state-machine adapter + scheduler.**
  - Pass into `buildWiredAgents({ ..., sheets: sheetsPort, emitSheetSync })`.
  - Change `buildStateMachineAdapter` to take `emitSheetSync` and use it instead of the hardcoded `sheetSyncNoop`:

```ts
const buildStateMachineAdapter = (
  db: SqliteDatabase,
  logger: Pick<import('pino').Logger, 'error'>,
  emitSheetSync: (bookingId: string) => Promise<void>,
): StateMachineShim =>
  Object.freeze({
    transition: async (bookingId, _from, to, reason) => {
      await realStateMachine.transition(
        { db, appendAudit: realQueries.appendAuditEntry, emitSheetSync, now: () => new Date(), logger },
        bookingId,
        to,
        reason,
      );
    },
    canTransition: realStateMachine.canTransition,
  });
```

  - Update the `startScheduler({...})` call: pass `stateMachine: buildStateMachineAdapter(db, logger, emitSheetSync)`, plus `sheets: sheetsPort` and `startBooking: runBooking`.

- [ ] **Step 4: Verify typecheck + the existing wire-boot test still passes** (it passes no `sheets`/`emitSheetSync`, so defaults to stub/no-op). Run: `pnpm typecheck` then `pnpm vitest run tests/integrations/wire-boot.test.ts`. Expected: clean typecheck; wire-boot test PASS.

- [ ] **Step 5: Commit.** `git add -A && git commit -m "feat(sheets): wire real Sheets port + emitSheetSync at boot when creds present"`

---

### Task 7: End-to-end — sheet row drives a real booking

**Files:**
- Create: `tests/jobs/sheet-intake-e2e.test.ts`

- [ ] **Step 1: Write the test** (`tests/jobs/sheet-intake-e2e.test.ts`):

```ts
import { describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import { freshTempDb } from '../db/helpers.js';
import type { SqliteDatabase } from '../../src/db/connection.js';
import { getBookingById, appendAuditEntry, listBookingsByEmployee } from '../../src/db/queries.js';
import { transition as smTransition } from '../../src/services/state-machine.js';
import { resolve } from '../../src/services/airport-resolver.js';
import { buildAgentNodes } from '../../src/agents/index.js';
import { buildGraph } from '../../src/graph/builder.js';
import { initialBookingState, type BookingStatus } from '../../src/graph/state.js';
import { assembleAgentDeps } from '../../src/integrations/wire-agents.js';
import { buildSheetIntake } from '../../src/services/sheet-intake.js';
import { buildSheetSync } from '../../src/services/sheet-sync.js';
import { createPortsFake } from '../_fakes/index.js';

const logger = pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

const sheetRow = (employeeId: string) => ({
  rowNumber: 2, employeeId, employeeName: '', email: '', slackHandle: '', department: '', team: '',
  departureCity: 'Kyiv', departureAirportPref: '', destination: 'Lisbon', departureFrom: '2026-07-01',
  departureTo: '', returnDate: '', returnCity: '', returnAirportPref: '', passportCountry: 'UA',
  baggageOutbound: 'carry-on', baggageReturn: 'none', arrivalConstraint: '', departureConstraint: '',
  plus1: false, ppApproved: 'yes' as const, notes: '', escalationReason: '', assignedCoordinator: '',
  trigger: 'start', status: '', bookingLink: '', confirmedFlightDetails: '',
});

describe('sheet intake e2e (real graph, fake ports)', () => {
  it('a trigger=start row becomes a booking and the graph drives it to Awaiting confirmation, syncing the row', async () => {
    const { db } = freshTempDb();
    const ports = createPortsFake();
    ports.sheets.readAllRows.mockResolvedValueOnce([sheetRow('U_e2e')]);
    const realTransition =
      async (bookingId: string, _from: BookingStatus, to: BookingStatus, reason?: string): Promise<void> => {
        await smTransition(
          { db, appendAudit: appendAuditEntry, emitSheetSync: buildSheetSync({ db, sheets: ports.sheets, logger }), now: () => new Date(), logger },
          bookingId, to, reason,
        );
      };
    const agents = buildAgentNodes(
      logger,
      assembleAgentDeps({ db, ports, transition: realTransition, resolver: { resolve }, ids: { newId: () => 'id-1' }, clock: { nowIso: () => '2026-01-01T00:00:00.000Z' }, logger }),
    );
    const graph = buildGraph({ agents });
    const startBooking = async (booking: import('../../src/db/schema.js').Booking) => {
      await graph.invoke(initialBookingState(booking));
    };
    const intake = buildSheetIntake({ db, sheets: ports.sheets, startBooking, ids: { newId: () => 'bk-e2e' }, logger });

    await intake();

    const created = listBookingsByEmployee(db, 'U_e2e')[0];
    expect(created).toBeDefined();
    expect(getBookingById(db, created!.bookingId)?.status).toBe('Awaiting confirmation');
    expect(ports.slack.sendEmployeeDm).toHaveBeenCalledTimes(1);
    expect(ports.sheets.clearTrigger).toHaveBeenCalledWith(2);
    expect(ports.sheets.updateRow).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run it.** Run: `pnpm vitest run tests/jobs/sheet-intake-e2e.test.ts` — Expected: PASS (the row creates a booking, orchestrator routes `Pending → Awaiting confirmation`, confirmation DM fires, the trigger is cleared, and the sync wrote the row at least once).

- [ ] **Step 3: Full verification.** Run: `pnpm typecheck` then `REDIS_URL=redis://localhost:6379 pnpm test:run`. Expected: clean typecheck; whole suite green.

- [ ] **Step 4: Commit.** `git add -A && git commit -m "test(sheets): e2e — trigger=start row drives a real booking + sync"`

---

## Self-review

- **Spec coverage:** intake (Tasks 2,4,5,7), status sync (Task 3, wired in 6), `readAllRows` port (Task 1), creds-gated real-vs-stub wiring (Task 6), Gmail untouched (stub kept in `wire-boot`), required-field mapping + validation (Task 2). dev `/dev/bookings` untouched (coexists).
- **Type consistency:** `buildSheetSync(deps) => (bookingId) => Promise<void>` matches `emitSheetSync` signature in `TransitionDeps`; `buildSheetIntake(deps) => () => Promise<void>`; `HandlerDeps.startBooking: (booking: Booking) => Promise<void>` matches `index.ts` `runBooking`; `sheetRowToNewBooking(newId, row)` used by intake with `deps.ids.newId`.
- **No placeholders:** every code step is complete.
- **Risk:** Task 5 step 6 typecheck is expected to fail at `index.ts` until Task 6 — called out explicitly so the executor doesn't treat it as a regression.

## Then
After this slice merges, proceed to slice 2 (free-text DM handling) and slice 3 (coordinator buttons + channel), each its own spec → plan → PR.
