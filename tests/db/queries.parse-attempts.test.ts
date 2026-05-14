import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { freshTempDb as fresh, sampleBooking } from './helpers.js';
import { insertBooking } from '../../src/db/queries.js';
import {
  countParseAttempts,
  findParseAttemptByHash,
  recordParseAttempt,
  type ParseAttemptAgent,
} from '../../src/db/parse-attempts.js';

const nowIso = (): string => new Date().toISOString();

const seedBooking = (db: ReturnType<typeof fresh>['db']): string =>
  insertBooking(db, sampleBooking()).bookingId;

const attempt = (
  bookingId: string,
  agent: ParseAttemptAgent,
  error: string | null = null,
) => ({
  id: `pa-${randomUUID().slice(0, 12)}`,
  bookingId,
  agent,
  rawInputHash: 'a'.repeat(64),
  error,
  createdAt: nowIso(),
});

describe('countParseAttempts', () => {
  it('returns 0 when no rows exist', () => {
    const { db } = fresh();
    const bookingId = seedBooking(db);
    expect(countParseAttempts(db, bookingId, 'confirmation')).toBe(0);
  });
});

describe('recordParseAttempt', () => {
  it('inserts a row with attempt=1 on first call', () => {
    const { db } = fresh();
    const bookingId = seedBooking(db);
    const row = recordParseAttempt(db, attempt(bookingId, 'confirmation'));
    expect(row.attempt).toBe(1);
    expect(row.bookingId).toBe(bookingId);
    expect(row.agent).toBe('confirmation');
    expect(countParseAttempts(db, bookingId, 'confirmation')).toBe(1);
  });

  it('increments attempt per (bookingId, agent) pair', () => {
    const { db } = fresh();
    const bookingId = seedBooking(db);
    const a = recordParseAttempt(db, attempt(bookingId, 'confirmation'));
    const b = recordParseAttempt(db, attempt(bookingId, 'confirmation'));
    const c = recordParseAttempt(db, attempt(bookingId, 'confirmation'));
    expect([a.attempt, b.attempt, c.attempt]).toEqual([1, 2, 3]);
    expect(countParseAttempts(db, bookingId, 'confirmation')).toBe(3);
  });

  it('independently tracks attempt per agent for the same booking', () => {
    const { db } = fresh();
    const bookingId = seedBooking(db);
    const c1 = recordParseAttempt(db, attempt(bookingId, 'confirmation'));
    const p1 = recordParseAttempt(db, attempt(bookingId, 'presentation'));
    const c2 = recordParseAttempt(db, attempt(bookingId, 'confirmation'));
    expect(c1.attempt).toBe(1);
    expect(p1.attempt).toBe(1);
    expect(c2.attempt).toBe(2);
    expect(countParseAttempts(db, bookingId, 'confirmation')).toBe(2);
    expect(countParseAttempts(db, bookingId, 'presentation')).toBe(1);
    expect(countParseAttempts(db, bookingId, 'purchase')).toBe(0);
  });

  it('stores error message when provided', () => {
    const { db } = fresh();
    const bookingId = seedBooking(db);
    const row = recordParseAttempt(
      db,
      attempt(bookingId, 'confirmation', 'ZodError: expected boolean'),
    );
    expect(row.error).toBe('ZodError: expected boolean');
  });

  it('stores NULL error on success', () => {
    const { db } = fresh();
    const bookingId = seedBooking(db);
    const row = recordParseAttempt(db, attempt(bookingId, 'presentation', null));
    expect(row.error).toBeNull();
  });
});

describe('findParseAttemptByHash', () => {
  it('returns the matching row when hash exists', () => {
    const { db } = fresh();
    const bookingId = seedBooking(db);
    const row = recordParseAttempt(db, {
      ...attempt(bookingId, 'confirmation'),
      rawInputHash: 'b'.repeat(64),
    });
    const found = findParseAttemptByHash(db, bookingId, 'confirmation', 'b'.repeat(64));
    expect(found?.id).toBe(row.id);
  });

  it('returns null when no row matches', () => {
    const { db } = fresh();
    const bookingId = seedBooking(db);
    recordParseAttempt(db, attempt(bookingId, 'confirmation'));
    expect(findParseAttemptByHash(db, bookingId, 'confirmation', 'c'.repeat(64))).toBeNull();
  });
});

describe('llm_parse_attempts schema', () => {
  it('CHECK constraint rejects unknown agent values', () => {
    const { db } = fresh();
    const bookingId = seedBooking(db);
    expect(() =>
      recordParseAttempt(
        db,
        attempt(bookingId, 'unknown' as unknown as ParseAttemptAgent),
      ),
    ).toThrow(/CHECK/i);
  });

  it('ON DELETE CASCADE removes rows when booking is deleted', () => {
    const { db } = fresh();
    const bookingId = seedBooking(db);
    recordParseAttempt(db, attempt(bookingId, 'confirmation'));
    recordParseAttempt(db, attempt(bookingId, 'presentation'));
    db.prepare('DELETE FROM bookings WHERE id = ?').run(bookingId);
    expect(countParseAttempts(db, bookingId, 'confirmation')).toBe(0);
    expect(countParseAttempts(db, bookingId, 'presentation')).toBe(0);
  });
});
