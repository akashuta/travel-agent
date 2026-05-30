import { describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import { buildServer } from '../../src/server.js';
import { freshTempDb } from '../db/helpers.js';
import { getBookingById } from '../../src/db/queries.js';

const logger = pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

const validBody = {
  employeeSlackId: 'U1',
  departureCity: 'Kyiv',
  destination: 'Lisbon',
  dateFrom: '2026-06-01',
  passportCountry: 'UA',
  baggageOutbound: 'carry-on',
};

describe('POST /dev/bookings', () => {
  it('inserts a Pending booking and invokes runBooking (non-production)', async () => {
    const { db } = freshTempDb();
    const runBooking = vi.fn(async () => undefined);
    const app = buildServer({ logger, nodeEnv: 'development', version: '0', db, runBooking });

    const res = await app.inject({ method: 'POST', url: '/dev/bookings', payload: validBody });

    expect(res.statusCode).toBe(200);
    const json = res.json() as { bookingId: string; status: string };
    expect(typeof json.bookingId).toBe('string');
    expect(getBookingById(db, json.bookingId)).not.toBeNull();
    expect(runBooking).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it('rejects an invalid body with 400', async () => {
    const { db } = freshTempDb();
    const app = buildServer({ logger, nodeEnv: 'development', version: '0', db, runBooking: vi.fn() });

    const res = await app.inject({ method: 'POST', url: '/dev/bookings', payload: { destination: 'X' } });

    expect(res.statusCode).toBe(400);
    await app.close();
  });

  it('is not registered in production', async () => {
    const { db } = freshTempDb();
    const app = buildServer({ logger, nodeEnv: 'production', version: '0', db, runBooking: vi.fn() });

    const res = await app.inject({ method: 'POST', url: '/dev/bookings', payload: validBody });

    expect(res.statusCode).toBe(404);
    await app.close();
  });
});
