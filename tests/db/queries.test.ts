import { afterEach, describe, expect, it } from 'vitest';
import { createTempDb, sampleBooking, type TempDb } from './helpers.js';
import {
  appendAuditEntry,
  getBookingById,
  getConfig,
  healthCheck,
  insertBooking,
  listBookingsByEmployee,
  listBookingsByStatus,
  setConfig,
  updateBookingFields,
} from '../../src/db/queries.js';
import type { BookingStatus } from '../../src/db/schema.js';

const cleanups: TempDb[] = [];
const fresh = (): TempDb => {
  const t = createTempDb();
  cleanups.push(t);
  return t;
};

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.cleanup();
});

describe('insertBooking + getBookingById', () => {
  it('round-trips a full booking record', () => {
    const { db } = fresh();
    const input = sampleBooking({
      employeeId: 'emp-42',
      flightOptions: [
        {
          id: 'opt-1',
          carrier: 'LOT',
          priceUsd: 422.5,
          durationMinutes: 240,
          segments: 1,
          summary: 'Direct LOT flight',
        },
      ],
      visaStatus: { required: false, source: 'static-mapping', notes: null },
    });
    const inserted = insertBooking(db, input);
    expect(inserted.bookingId).toBe(input.bookingId);
    expect(inserted.flightOptions).toHaveLength(1);
    expect(inserted.flightOptions[0]?.carrier).toBe('LOT');
    expect(inserted.visaStatus?.source).toBe('static-mapping');
    const reread = getBookingById(db, input.bookingId);
    expect(reread).toEqual(inserted);
  });

  it('returns null for a missing id', () => {
    const { db } = fresh();
    expect(getBookingById(db, 'nope')).toBeNull();
  });
});

describe('updateBookingFields', () => {
  it('patches an arbitrary subset and advances updated_at', async () => {
    const { db } = fresh();
    const inserted = insertBooking(db, sampleBooking());
    await new Promise((r) => setTimeout(r, 5));
    const updated = updateBookingFields(db, inserted.bookingId, {
      departureCity: 'Lviv',
      travelingWithPlus1: true,
    });
    expect(updated.departureCity).toBe('Lviv');
    expect(updated.travelingWithPlus1).toBe(true);
    expect(updated.updatedAt > inserted.updatedAt).toBe(true);
  });

  it('throws on an empty patch', () => {
    const { db } = fresh();
    const inserted = insertBooking(db, sampleBooking());
    expect(() => updateBookingFields(db, inserted.bookingId, {})).toThrow(/non-empty/);
  });

  it('does not accept status (compile-time excluded)', () => {
    const { db } = fresh();
    const inserted = insertBooking(db, sampleBooking());
    expect(() =>
      updateBookingFields(db, inserted.bookingId, {
        // @ts-expect-error status writes must flow through state-machine.ts
        status: 'Searching',
      }),
    ).toThrow();
  });
});

describe('CHECK constraints', () => {
  it('rejects bogus status', () => {
    const { db } = fresh();
    expect(() =>
      insertBooking(db, sampleBooking({ status: 'bogus' as unknown as BookingStatus })),
    ).toThrow(/CHECK/i);
  });

  it('accepts each canonical status', () => {
    const { db } = fresh();
    const statuses: readonly BookingStatus[] = [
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
    ];
    expect(() => {
      statuses.forEach((s) => insertBooking(db, sampleBooking({ status: s })));
    }).not.toThrow();
  });

  it('rejects passport_country of length != 2', () => {
    const { db } = fresh();
    expect(() => insertBooking(db, sampleBooking({ passportCountry: 'UAE' }))).toThrow(/CHECK/i);
    expect(() => insertBooking(db, sampleBooking({ passportCountry: '' }))).toThrow(/CHECK/i);
  });

  it('accepts a valid two-letter passport country', () => {
    const { db } = fresh();
    expect(() => insertBooking(db, sampleBooking({ passportCountry: 'IL' }))).not.toThrow();
  });
});

describe('list helpers', () => {
  it('listBookingsByStatus returns matches ordered by updated_at DESC', async () => {
    const { db } = fresh();
    const a = insertBooking(db, sampleBooking({ status: 'Pending' }));
    await new Promise((r) => setTimeout(r, 5));
    const b = insertBooking(db, sampleBooking({ status: 'Pending' }));
    insertBooking(db, sampleBooking({ status: 'Cancelled' }));
    const matches = listBookingsByStatus(db, 'Pending');
    expect(matches.map((m) => m.bookingId)).toEqual([b.bookingId, a.bookingId]);
  });

  it('listBookingsByEmployee filters by employee_id', () => {
    const { db } = fresh();
    insertBooking(db, sampleBooking({ employeeId: 'emp-1' }));
    insertBooking(db, sampleBooking({ employeeId: 'emp-2' }));
    insertBooking(db, sampleBooking({ employeeId: 'emp-1' }));
    const matches = listBookingsByEmployee(db, 'emp-1');
    expect(matches).toHaveLength(2);
    expect(matches.every((m) => m.employeeId === 'emp-1')).toBe(true);
  });
});

describe('appendAuditEntry', () => {
  it('writes a row with all fields and serializes details', () => {
    const { db } = fresh();
    const booking = insertBooking(db, sampleBooking());
    const row = appendAuditEntry(db, {
      bookingId: booking.bookingId,
      employeeId: booking.employeeId,
      employeeName: 'Alice',
      step: 'orchestrator',
      action: 'status_change',
      details: { from: 'Pending', to: 'Searching' },
      actor: 'agent',
    });
    expect(row.booking_id).toBe(booking.bookingId);
    expect(row.actor).toBe('agent');
    expect(JSON.parse(row.details ?? 'null')).toEqual({ from: 'Pending', to: 'Searching' });
  });

  it('rejects an invalid actor via CHECK', () => {
    const { db } = fresh();
    const booking = insertBooking(db, sampleBooking());
    expect(() =>
      appendAuditEntry(db, {
        bookingId: booking.bookingId,
        employeeId: booking.employeeId,
        employeeName: 'Alice',
        step: 's',
        action: 'a',
        details: null,
        actor: 'rogue' as unknown as 'agent',
      }),
    ).toThrow(/CHECK/i);
  });

  it('is synchronous and usable inside db.transaction', () => {
    const { db } = fresh();
    const booking = insertBooking(db, sampleBooking());
    const tx = db.transaction(() =>
      appendAuditEntry(db, {
        bookingId: booking.bookingId,
        employeeId: booking.employeeId,
        employeeName: 'Bob',
        step: 'state-machine',
        action: 'transition',
        details: { reason: 'test' },
        actor: 'system',
      }),
    );
    const row = tx();
    expect(row.id).toBeGreaterThan(0);
  });

  it('cascades on booking delete', () => {
    const { db } = fresh();
    const booking = insertBooking(db, sampleBooking());
    appendAuditEntry(db, {
      bookingId: booking.bookingId,
      employeeId: booking.employeeId,
      employeeName: 'Alice',
      step: 'x',
      action: 'y',
      details: null,
      actor: 'system',
    });
    db.prepare('DELETE FROM bookings WHERE id = ?').run(booking.bookingId);
    const count = db
      .prepare('SELECT count(*) AS c FROM audit_log WHERE booking_id = ?')
      .get(booking.bookingId) as { c: number };
    expect(count.c).toBe(0);
  });
});

describe('config', () => {
  it('round-trips and upserts JSON values', () => {
    const { db } = fresh();
    setConfig(db, 'budget_cap_usd', 1500);
    expect(getConfig(db, 'budget_cap_usd')).toBe(1500);
    setConfig(db, 'budget_cap_usd', 2000);
    expect(getConfig(db, 'budget_cap_usd')).toBe(2000);
    setConfig(db, 'destinations', ['Lisbon', 'Berlin']);
    expect(getConfig(db, 'destinations')).toEqual(['Lisbon', 'Berlin']);
    expect(getConfig(db, 'missing')).toBeNull();
  });
});

describe('transactional safety', () => {
  it('rolls back a failed multi-statement write', () => {
    const { db } = fresh();
    const before = (
      db.prepare('SELECT count(*) AS c FROM bookings').get() as { c: number }
    ).c;
    expect(() => {
      const tx = db.transaction(() => {
        insertBooking(db, sampleBooking());
        insertBooking(db, sampleBooking({ passportCountry: 'BAD' }));
      });
      tx();
    }).toThrow();
    const after = (
      db.prepare('SELECT count(*) AS c FROM bookings').get() as { c: number }
    ).c;
    expect(after).toBe(before);
  });

  it('healthCheck returns true on a live DB', () => {
    const { db } = fresh();
    expect(healthCheck(db)).toBe(true);
  });
});
