import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { onTestFinished } from 'vitest';
import { openDatabase, type SqliteDatabase } from '../../src/db/connection.js';
import { runMigrations } from '../../src/db/migrate.js';
import type { NewBooking } from '../../src/db/schema.js';

export type TempDb = {
  readonly db: SqliteDatabase;
  readonly path: string;
  readonly cleanup: () => void;
};

export const createTempDb = (): TempDb => {
  const dir = mkdtempSync(join(tmpdir(), 'tba26-'));
  const path = join(dir, 'test.db');
  const db = openDatabase(path);
  runMigrations(db);
  return {
    db,
    path,
    cleanup: () => {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
};

/**
 * Opens a fresh tmpdir-backed SQLite, applies migrations, registers
 * cleanup with vitest's `onTestFinished`, and returns the handle. Each
 * caller gets a unique DB — no shared state across tests, no `let`
 * cleanup registry to mutate.
 */
export const freshTempDb = (): TempDb => {
  const t = createTempDb();
  onTestFinished(() => t.cleanup());
  return t;
};

export const sampleBooking = (overrides: Partial<NewBooking> = {}): NewBooking => {
  return {
    bookingId: `bk-${randomUUID().slice(0, 12)}`,
    employeeId: 'emp-1',
    status: 'Pending',
    departureCity: 'Kyiv',
    returnCity: 'Kyiv',
    departureAirports: ['KBP', 'IEV'],
    returnAirports: ['KBP'],
    destination: 'Lisbon',
    dates: { from: '2026-06-01', to: '2026-06-07' },
    baggageOutbound: 'checked',
    baggageReturn: 'carry-on',
    passportCountry: 'UA',
    travelingWithPlus1: false,
    ppApproved: 'pending',
    flightOptions: [],
    selectedOption: null,
    visaStatus: null,
    escalationReason: null,
    selfPurchase: false,
    receiptData: null,
    assignedCoordinator: null,
    ...overrides,
  };
};
