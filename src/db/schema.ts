import type {
  BaggageType,
  Booking as BookingStateRecord,
  FlightDates,
  FlightOption,
  ReceiptData,
  VisaCheckResult,
} from '../graph/state.js';
import type { BookingStatus } from '../services/state-machine.js';

export type { BaggageType, BookingStatus, FlightDates, FlightOption, ReceiptData, VisaCheckResult };

export type PpApproved = 'yes' | 'no' | 'pending';
export type Actor = 'agent' | 'employee' | 'coordinator' | 'system';

export type Booking = BookingStateRecord & {
  flightOptions: readonly FlightOption[];
  selectedOption: FlightOption | null;
  visaStatus: VisaCheckResult | null;
  escalationReason: string | null;
  receiptData: ReceiptData | null;
  assignedCoordinator: string | null;
  createdAt: string;
  updatedAt: string;
};

export type NewBooking = Omit<Booking, 'createdAt' | 'updatedAt'>;

export type BookingPatch = Partial<
  Omit<Booking, 'bookingId' | 'status' | 'createdAt' | 'updatedAt'>
>;

export type BookingRow = {
  id: string;
  employee_id: string;
  status: BookingStatus;
  departure_city: string;
  return_city: string | null;
  departure_airports: string;
  return_airports: string;
  destination: string;
  dates: string;
  baggage_outbound: BaggageType;
  baggage_return: BaggageType;
  passport_country: string;
  plus1: 0 | 1;
  pp_approved: PpApproved;
  flight_options: string;
  selected_option: string | null;
  visa_status: string | null;
  escalation_reason: string | null;
  self_purchase: 0 | 1;
  receipt_data: string | null;
  assigned_coordinator: string | null;
  created_at: string;
  updated_at: string;
};

export type AuditEntry = {
  bookingId: string;
  employeeId: string;
  employeeName: string;
  step: string;
  action: string;
  details: unknown;
  actor: Actor;
};

export type AuditLogRow = {
  id: number;
  booking_id: string;
  employee_id: string;
  employee_name: string;
  step: string;
  action: string;
  details: string | null;
  actor: Actor;
  timestamp: string;
};

export type ConfigRow = {
  key: string;
  value: string;
  updated_at: string;
};

const parseJson = <T>(raw: string): T => JSON.parse(raw) as T;

const parseNullable = <T>(raw: string | null): T | null =>
  raw === null ? null : (JSON.parse(raw) as T);

const intToBool = (v: 0 | 1): boolean => v === 1;
const boolToInt = (v: boolean): 0 | 1 => (v ? 1 : 0);

export const decodeBooking = (row: BookingRow): Booking => ({
  bookingId: row.id,
  employeeId: row.employee_id,
  status: row.status,
  departureCity: row.departure_city,
  returnCity: row.return_city,
  departureAirports: parseJson<string[]>(row.departure_airports),
  returnAirports: parseJson<string[]>(row.return_airports),
  destination: row.destination,
  dates: parseJson<FlightDates>(row.dates),
  baggageOutbound: row.baggage_outbound,
  baggageReturn: row.baggage_return,
  passportCountry: row.passport_country,
  travelingWithPlus1: intToBool(row.plus1),
  ppApproved: row.pp_approved,
  flightOptions: parseJson<FlightOption[]>(row.flight_options),
  selectedOption: parseNullable<FlightOption>(row.selected_option),
  visaStatus: parseNullable<VisaCheckResult>(row.visa_status),
  escalationReason: row.escalation_reason,
  selfPurchase: intToBool(row.self_purchase),
  receiptData: parseNullable<ReceiptData>(row.receipt_data),
  assignedCoordinator: row.assigned_coordinator,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export const encodeBookingInsert = (
  input: NewBooking,
): Omit<BookingRow, 'created_at' | 'updated_at'> => ({
  id: input.bookingId,
  employee_id: input.employeeId,
  status: input.status,
  departure_city: input.departureCity,
  return_city: input.returnCity,
  departure_airports: JSON.stringify(input.departureAirports),
  return_airports: JSON.stringify(input.returnAirports),
  destination: input.destination,
  dates: JSON.stringify(input.dates),
  baggage_outbound: input.baggageOutbound,
  baggage_return: input.baggageReturn,
  passport_country: input.passportCountry,
  plus1: boolToInt(input.travelingWithPlus1),
  pp_approved: input.ppApproved,
  flight_options: JSON.stringify(input.flightOptions),
  selected_option: input.selectedOption === null ? null : JSON.stringify(input.selectedOption),
  visa_status: input.visaStatus === null ? null : JSON.stringify(input.visaStatus),
  escalation_reason: input.escalationReason,
  self_purchase: boolToInt(input.selfPurchase),
  receipt_data: input.receiptData === null ? null : JSON.stringify(input.receiptData),
  assigned_coordinator: input.assignedCoordinator,
});

export const decodeAuditRow = (row: AuditLogRow): AuditLogRow => row;
