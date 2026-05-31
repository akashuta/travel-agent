import { describe, expect, it } from 'vitest';
import pino from 'pino';
import { freshTempDb } from '../db/helpers.js';
import type { SqliteDatabase } from '../../src/db/connection.js';
import type { Booking } from '../../src/db/schema.js';
import { getBookingById, appendAuditEntry, listBookingsByEmployee } from '../../src/db/queries.js';
import { transition as smTransition } from '../../src/services/state-machine.js';
import { resolve } from '../../src/services/airport-resolver.js';
import { buildAgentNodes } from '../../src/agents/index.js';
import { buildGraph } from '../../src/graph/builder.js';
import { initialBookingState, type BookingStatus } from '../../src/graph/state.js';
import { assembleAgentDeps } from '../../src/integrations/wire-agents.js';
import { buildSheetIntake } from '../../src/services/sheet-intake.js';
import { buildSheetSync } from '../../src/services/sheet-sync.js';
import type { BookingRow } from '../../src/integrations/sheets-schema.js';
import { createPortsFake } from '../_fakes/index.js';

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

describe('sheet intake e2e (real graph, fake ports)', () => {
  it('a trigger=start row becomes a booking, the graph drives it to Awaiting confirmation, and the row is synced', async () => {
    const { db } = freshTempDb();
    const ports = createPortsFake();
    ports.sheets.readAllRows.mockResolvedValueOnce([sheetRow('U_e2e')]);
    ports.sheets.findRowByEmployeeId.mockResolvedValue({ rowNumber: 2, trigger: '' });
    const realTransition = async (
      bookingId: string,
      _from: BookingStatus,
      to: BookingStatus,
      reason?: string,
    ): Promise<void> => {
      await smTransition(
        {
          db,
          appendAudit: appendAuditEntry,
          emitSheetSync: buildSheetSync({ db, sheets: ports.sheets, logger }),
          now: () => new Date(),
          logger,
        },
        bookingId,
        to,
        reason,
      );
    };
    const agents = buildAgentNodes(
      logger,
      assembleAgentDeps({
        db,
        ports,
        transition: realTransition,
        resolver: { resolve },
        ids: { newId: () => 'id-1' },
        clock: { nowIso: () => '2026-01-01T00:00:00.000Z' },
        logger,
      }),
    );
    const graph = buildGraph({ agents });
    const startBooking = async (booking: Booking): Promise<void> => {
      await graph.invoke(initialBookingState(booking));
    };
    const intake = buildSheetIntake({
      db,
      sheets: ports.sheets,
      startBooking,
      ids: { newId: () => 'bk-e2e' },
      logger,
    });

    await intake();

    const created = listBookingsByEmployee(db, 'U_e2e')[0];
    expect(created).toBeDefined();
    expect(getBookingById(db, created!.bookingId)?.status).toBe('Awaiting confirmation');
    expect(ports.slack.sendEmployeeDm).toHaveBeenCalledTimes(1);
    expect(ports.sheets.clearTrigger).toHaveBeenCalledWith(2);
    expect(ports.sheets.updateRow).toHaveBeenCalled();
  });
});
