import { describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import type { BookingRow } from '../../src/integrations/sheets-schema.js';
import { freshTempDb, sampleBooking } from '../db/helpers.js';
import { insertBooking, listBookingsByEmployee } from '../../src/db/queries.js';
import { createSheetsFake } from '../_fakes/index.js';
import { sheetRowToNewBooking, buildSheetIntake } from '../../src/services/sheet-intake.js';

const logger = pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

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
  bookingId: '',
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
    const nb = sheetRowToNewBooking(
      () => 'x',
      row({ returnCity: '', returnDate: '', departureTo: '', baggageReturn: '' }),
    );
    expect(nb?.returnCity).toBeNull();
    expect(nb?.dates).toEqual({ from: '2026-07-01' });
    expect(nb?.baggageReturn).toBe('none');
  });
});

describe('buildSheetIntake', () => {
  it('creates a booking, clears the trigger, and starts the graph for a trigger=start row', async () => {
    const { db } = freshTempDb();
    const sheets = createSheetsFake();
    sheets.readAllRows.mockResolvedValueOnce([row({ employeeId: 'U_new', trigger: 'start' })]);
    const startBooking = vi.fn(async () => undefined);
    const intake = buildSheetIntake({
      db,
      sheets,
      startBooking,
      ids: { newId: () => 'bk-new' },
      logger,
    });

    await intake();

    expect(listBookingsByEmployee(db, 'U_new')).toHaveLength(1);
    expect(sheets.clearTrigger).toHaveBeenCalledWith(2);
    expect(startBooking).toHaveBeenCalledTimes(1);
  });

  it('writes the new bookingId back to the row before starting the graph', async () => {
    const { db } = freshTempDb();
    const sheets = createSheetsFake();
    sheets.readAllRows.mockResolvedValueOnce([row({ employeeId: 'U_wb', trigger: 'start' })]);
    const startBooking = vi.fn(async () => undefined);
    const intake = buildSheetIntake({
      db,
      sheets,
      startBooking,
      ids: { newId: () => 'bk-wb' },
      logger,
    });

    await intake();

    expect(sheets.updateRow).toHaveBeenCalledWith(2, { bookingId: 'bk-wb' });
    const writeOrder = sheets.updateRow.mock.invocationCallOrder[0] ?? Infinity;
    const startOrder = startBooking.mock.invocationCallOrder[0] ?? -Infinity;
    expect(writeOrder).toBeLessThan(startOrder);
  });

  it('skips a row whose employee already has an active booking', async () => {
    const { db } = freshTempDb();
    insertBooking(db, sampleBooking({ employeeId: 'U_busy', status: 'Searching', ppApproved: 'yes' }));
    const sheets = createSheetsFake();
    sheets.readAllRows.mockResolvedValueOnce([row({ employeeId: 'U_busy', trigger: 'start' })]);
    const startBooking = vi.fn(async () => undefined);
    const intake = buildSheetIntake({
      db,
      sheets,
      startBooking,
      ids: { newId: () => 'bk-x' },
      logger,
    });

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
    const intake = buildSheetIntake({
      db,
      sheets,
      startBooking,
      ids: { newId: () => 'bk-y' },
      logger,
    });

    await intake();

    expect(startBooking).not.toHaveBeenCalled();
    expect(listBookingsByEmployee(db, 'U_b')).toHaveLength(0);
  });
});
