export const SHEETS_TABS = Object.freeze({
  bookings: 'Bookings',
  config: 'Config',
  auditLog: 'Audit log',
  budget: 'Budget summary',
});

export const BOOKINGS_HEADER_ROW = 1;
export const BOOKINGS_FIRST_DATA_ROW = 2;
export const BOOKINGS_LAST_COL = 'AC';

export const BOOKING_COLUMNS = Object.freeze([
  'employeeId',
  'employeeName',
  'email',
  'slackHandle',
  'department',
  'team',
  'departureCity',
  'departureAirportPref',
  'destination',
  'departureFrom',
  'departureTo',
  'returnDate',
  'returnCity',
  'returnAirportPref',
  'passportCountry',
  'baggageOutbound',
  'baggageReturn',
  'arrivalConstraint',
  'departureConstraint',
  'plus1',
  'ppApproved',
  'notes',
  'escalationReason',
  'assignedCoordinator',
  'trigger',
  'status',
  'bookingLink',
  'confirmedFlightDetails',
  'bookingId',
] as const);

export type BookingColumn = (typeof BOOKING_COLUMNS)[number];

export type PpApproved = 'yes' | 'no' | 'pending';

export type BookingRow = Readonly<{
  rowNumber: number;
  employeeId: string;
  employeeName: string;
  email: string;
  slackHandle: string;
  department: string;
  team: string;
  departureCity: string;
  departureAirportPref: string;
  destination: string;
  departureFrom: string;
  departureTo: string;
  returnDate: string;
  returnCity: string;
  returnAirportPref: string;
  passportCountry: string;
  baggageOutbound: string;
  baggageReturn: string;
  arrivalConstraint: string;
  departureConstraint: string;
  plus1: boolean;
  ppApproved: PpApproved;
  notes: string;
  escalationReason: string;
  assignedCoordinator: string;
  trigger: string;
  status: string;
  bookingLink: string;
  confirmedFlightDetails: string;
  bookingId: string;
}>;

export const AGENT_WRITABLE_COLUMNS: ReadonlySet<BookingColumn> = new Set<BookingColumn>([
  'status',
  'escalationReason',
  'bookingLink',
  'confirmedFlightDetails',
  'baggageOutbound',
  'baggageReturn',
  'bookingId',
]);

export type AgentWritableFields = Partial<
  Pick<
    BookingRow,
    | 'status'
    | 'escalationReason'
    | 'bookingLink'
    | 'confirmedFlightDetails'
    | 'baggageOutbound'
    | 'baggageReturn'
    | 'bookingId'
  >
>;

export const BOOKING_COLUMN_LABELS: Readonly<Record<BookingColumn, string>> = Object.freeze({
  employeeId: 'Employee Slack ID',
  employeeName: 'Employee name',
  email: 'Email',
  slackHandle: 'Slack handle',
  department: 'Department',
  team: 'Team',
  departureCity: 'Departure city',
  departureAirportPref: 'Departure airport (pref)',
  destination: 'Destination',
  departureFrom: 'Depart date (from)',
  departureTo: 'Depart date (to)',
  returnDate: 'Return date',
  returnCity: 'Return city',
  returnAirportPref: 'Return airport (pref)',
  passportCountry: 'Passport country',
  baggageOutbound: 'Baggage outbound',
  baggageReturn: 'Baggage return',
  arrivalConstraint: 'Arrival constraint',
  departureConstraint: 'Departure constraint',
  plus1: '+1 traveller',
  ppApproved: 'PP approved',
  notes: 'Notes',
  escalationReason: 'Escalation reason',
  assignedCoordinator: 'Assigned coordinator',
  trigger: 'Trigger',
  status: 'Status',
  bookingLink: 'Booking link',
  confirmedFlightDetails: 'Confirmed flight details',
  bookingId: 'Booking ID',
});

export type TripConfig = Readonly<{
  coordinatorPrompt: string;
  budgetCapUsd: number;
  candidateDestinations: readonly string[];
}>;

export type AuditSheetEntry = Readonly<{
  timestamp: string;
  employeeId: string;
  employeeName: string;
  step: string;
  action: string;
  details: string;
  actor: string;
}>;

export type BudgetSummaryRow = Readonly<{
  location: string;
  employees: number;
  estCostPerPerson: number;
  totalEstCost: number;
  actualCostPerPerson: number | null;
  totalActualCost: number | null;
  percentOfTotal: number | null;
  planVsFactDelta: number | null;
}>;

const cellAt = (row: readonly string[], idx: number): string => (row[idx] ?? '').toString().trim();

const parsePlus1 = (raw: string): boolean => {
  const normalised = raw.toLowerCase();
  return normalised === 'yes' || normalised === 'true' || normalised === 'y';
};

const parsePp = (raw: string): PpApproved => {
  const normalised = raw.toLowerCase();
  if (normalised === 'yes' || normalised === 'y' || normalised === 'true') return 'yes';
  if (normalised === 'no' || normalised === 'n' || normalised === 'false') return 'no';
  return 'pending';
};

export const decodeBookingRow = (rowNumber: number, raw: readonly string[]): BookingRow =>
  Object.freeze({
    rowNumber,
    employeeId: cellAt(raw, 0),
    employeeName: cellAt(raw, 1),
    email: cellAt(raw, 2),
    slackHandle: cellAt(raw, 3),
    department: cellAt(raw, 4),
    team: cellAt(raw, 5),
    departureCity: cellAt(raw, 6),
    departureAirportPref: cellAt(raw, 7),
    destination: cellAt(raw, 8),
    departureFrom: cellAt(raw, 9),
    departureTo: cellAt(raw, 10),
    returnDate: cellAt(raw, 11),
    returnCity: cellAt(raw, 12),
    returnAirportPref: cellAt(raw, 13),
    passportCountry: cellAt(raw, 14),
    baggageOutbound: cellAt(raw, 15),
    baggageReturn: cellAt(raw, 16),
    arrivalConstraint: cellAt(raw, 17),
    departureConstraint: cellAt(raw, 18),
    plus1: parsePlus1(cellAt(raw, 19)),
    ppApproved: parsePp(cellAt(raw, 20)),
    notes: cellAt(raw, 21),
    escalationReason: cellAt(raw, 22),
    assignedCoordinator: cellAt(raw, 23),
    trigger: cellAt(raw, 24),
    status: cellAt(raw, 25),
    bookingLink: cellAt(raw, 26),
    confirmedFlightDetails: cellAt(raw, 27),
    bookingId: cellAt(raw, 28),
  });

export type BookingRowInput = Partial<Record<BookingColumn, string>>;

export const encodeRow = (fields: BookingRowInput): string[] =>
  BOOKING_COLUMNS.map((col) => fields[col] ?? '');

const columnLetter = (index0: number): string => {
  const base = 'A'.charCodeAt(0);
  const first = Math.floor(index0 / 26);
  const second = index0 % 26;
  return first === 0
    ? String.fromCharCode(base + second)
    : `${String.fromCharCode(base + first - 1)}${String.fromCharCode(base + second)}`;
};

export const COLUMN_INDEX: Readonly<Record<BookingColumn, number>> = Object.freeze(
  BOOKING_COLUMNS.reduce<Record<string, number>>(
    (acc, name, idx) => ({ ...acc, [name]: idx }),
    {},
  ) as Record<BookingColumn, number>,
);

export const cellRange = (tab: string, column: BookingColumn, rowNumber: number): string =>
  `${tab}!${columnLetter(COLUMN_INDEX[column])}${rowNumber}`;

export const rowRange = (tab: string, rowNumber: number): string =>
  `${tab}!A${rowNumber}:${BOOKINGS_LAST_COL}${rowNumber}`;

export const fullRange = (tab: string): string =>
  `${tab}!A${BOOKINGS_FIRST_DATA_ROW}:${BOOKINGS_LAST_COL}`;
