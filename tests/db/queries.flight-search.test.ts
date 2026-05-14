import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { freshTempDb as fresh, sampleBooking } from './helpers.js';
import {
  getLatestSearch,
  getSummariesForSearch,
  insertBooking,
  insertSearch,
  insertSummaries,
  type FlightSearchSource,
  type FlightSummaryRow,
} from '../../src/db/queries.js';

const nowIso = (): string => new Date().toISOString();

const seedBooking = (db: ReturnType<typeof fresh>['db']): string =>
  insertBooking(db, sampleBooking()).bookingId;

const newSearchEntry = (
  bookingId: string,
  source: FlightSearchSource = 'initial',
  createdAt: string = nowIso(),
) => ({
  id: `fs-${randomUUID().slice(0, 12)}`,
  bookingId,
  paramsJson: JSON.stringify({ from: 'KBP', to: 'LIS' }),
  source,
  createdAt,
});

const newSummary = (
  searchId: string,
  rank: number,
  overrides: Partial<FlightSummaryRow> = {},
): FlightSummaryRow => ({
  id: `fss-${randomUUID().slice(0, 12)}`,
  searchId,
  rank,
  airline: 'TP',
  flightNumber: `TP${100 + rank}`,
  departIata: 'KBP',
  arriveIata: 'LIS',
  departAt: '2026-06-01T08:00:00Z',
  arriveAt: '2026-06-01T12:00:00Z',
  segments: 1,
  baggageOutbound: 'checked',
  baggageReturn: 'carry-on',
  priceUsd: 450 + rank,
  routeJson: JSON.stringify([{ from: 'KBP', to: 'LIS' }]),
  rawSummaryJson: JSON.stringify({ ref: rank }),
  ...overrides,
});

describe('insertSearch', () => {
  it('inserts a row with source=initial and returns it', () => {
    const { db } = fresh();
    const bookingId = seedBooking(db);
    const entry = newSearchEntry(bookingId, 'initial');
    const row = insertSearch(db, entry);
    expect(row.id).toBe(entry.id);
    expect(row.bookingId).toBe(bookingId);
    expect(row.source).toBe('initial');
    expect(row.paramsJson).toBe(entry.paramsJson);
    expect(row.createdAt).toBe(entry.createdAt);
  });

  it('rejects source=unknown via CHECK constraint', () => {
    const { db } = fresh();
    const bookingId = seedBooking(db);
    const entry = {
      ...newSearchEntry(bookingId),
      source: 'unknown' as unknown as FlightSearchSource,
    };
    expect(() => insertSearch(db, entry)).toThrow(/CHECK/i);
  });

  it('rejects unknown bookingId via FK constraint', () => {
    const { db } = fresh();
    const entry = newSearchEntry('does-not-exist');
    expect(() => insertSearch(db, entry)).toThrow(/FOREIGN KEY/i);
  });
});

describe('insertSummaries', () => {
  it('inserts multiple rows in a transaction and returns them in order', () => {
    const { db } = fresh();
    const bookingId = seedBooking(db);
    const search = insertSearch(db, newSearchEntry(bookingId));
    const inputs = [
      newSummary(search.id, 1),
      newSummary(search.id, 2),
      newSummary(search.id, 3),
    ];
    const result = insertSummaries(db, inputs);
    expect(result).toEqual(inputs);
    const stored = getSummariesForSearch(db, search.id);
    expect(stored.map((s) => s.id)).toEqual(inputs.map((i) => i.id));
  });

  it('returns [] and does not open a transaction when input is empty', () => {
    const { db } = fresh();
    const txSpy = vi.spyOn(db, 'transaction');
    const result = insertSummaries(db, []);
    expect(result).toEqual([]);
    expect(txSpy).not.toHaveBeenCalled();
    txSpy.mockRestore();
  });
});

describe('getLatestSearch', () => {
  it('returns the most recent search by created_at', () => {
    const { db } = fresh();
    const bookingId = seedBooking(db);
    const older = insertSearch(db, newSearchEntry(bookingId, 'initial', '2026-05-01T00:00:00Z'));
    const newer = insertSearch(db, newSearchEntry(bookingId, 'refresh', '2026-05-02T00:00:00Z'));
    const found = getLatestSearch(db, bookingId);
    expect(found?.id).toBe(newer.id);
    expect(found?.id).not.toBe(older.id);
  });

  it('returns null when no rows match the bookingId', () => {
    const { db } = fresh();
    const bookingId = seedBooking(db);
    expect(getLatestSearch(db, bookingId)).toBeNull();
  });
});

describe('getSummariesForSearch', () => {
  it('returns rows ordered by rank ASC', () => {
    const { db } = fresh();
    const bookingId = seedBooking(db);
    const search = insertSearch(db, newSearchEntry(bookingId));
    insertSummaries(db, [
      newSummary(search.id, 3),
      newSummary(search.id, 1),
      newSummary(search.id, 2),
    ]);
    const rows = getSummariesForSearch(db, search.id);
    expect(rows.map((r) => r.rank)).toEqual([1, 2, 3]);
  });
});

describe('flight_searches schema', () => {
  it('ON DELETE CASCADE removes searches when booking is deleted', () => {
    const { db } = fresh();
    const bookingId = seedBooking(db);
    insertSearch(db, newSearchEntry(bookingId, 'initial'));
    insertSearch(db, newSearchEntry(bookingId, 'refresh'));
    db.prepare('DELETE FROM bookings WHERE id = ?').run(bookingId);
    const remaining = db
      .prepare('SELECT COUNT(*) AS c FROM flight_searches WHERE booking_id = ?')
      .get(bookingId) as { c: number };
    expect(remaining.c).toBe(0);
  });

  it('ON DELETE CASCADE removes summaries when parent search is deleted', () => {
    const { db } = fresh();
    const bookingId = seedBooking(db);
    const search = insertSearch(db, newSearchEntry(bookingId));
    insertSummaries(db, [
      newSummary(search.id, 1),
      newSummary(search.id, 2),
    ]);
    db.prepare('DELETE FROM flight_searches WHERE id = ?').run(search.id);
    const remaining = db
      .prepare('SELECT COUNT(*) AS c FROM flight_search_summaries WHERE search_id = ?')
      .get(search.id) as { c: number };
    expect(remaining.c).toBe(0);
  });
});
