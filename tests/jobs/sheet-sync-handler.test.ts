import { describe, expect, it, vi } from 'vitest';
import type { Job } from 'bullmq';
import pino from 'pino';
import { freshTempDb } from '../db/helpers.js';
import { listBookingsByEmployee } from '../../src/db/queries.js';
import type { BookingRow } from '../../src/integrations/sheets-schema.js';
import { createSheetsFake } from '../_fakes/index.js';
import { makeSheetSyncHandler } from '../../src/jobs/handlers/sheet-sync.js';
import type { HandlerDeps, JobData } from '../../src/jobs/types.js';

const logger = pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

const sheetRow = (employeeId: string): BookingRow => ({
  rowNumber: 2,
  employeeId,
  employeeName: '',
  email: '',
  slackHandle: '',
  department: '',
  team: '',
  departureCity: 'Kyiv',
  departureAirportPref: '',
  destination: 'Lisbon',
  departureFrom: '2026-07-01',
  departureTo: '',
  returnDate: '',
  returnCity: '',
  returnAirportPref: '',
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
  bookingId: '',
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
