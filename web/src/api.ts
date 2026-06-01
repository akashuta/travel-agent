const json = async <T>(path: string, init?: RequestInit): Promise<T> => {
  const res = await fetch(path, {
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    ...init,
  });
  if (!res.ok) throw new Error(`${res.status}`);
  return res.json() as Promise<T>;
};

export type FlightDates = { from: string; to?: string; return?: string };

export type BaggageType = 'carry-on' | 'checked' | 'none';

export type FlightOption = {
  id: string;
  carrier: string;
  flightNumber?: string;
  priceUsd: number;
  durationMinutes: number;
  segments: number;
  summary: string;
  departAt: string | null;
  arriveAt: string | null;
  departIata: string | null;
  arriveIata: string | null;
  carryOnIncluded: boolean;
  checkedBagsIncluded: boolean;
};

export type VisaStatus = 'no_visa' | 'e_visa' | 'visa_on_arrival' | 'full_visa' | 'unknown';

export type VisaCheckResult = {
  required: boolean;
  source: 'sqlite' | 'unknown';
  notes: string | null;
  status?: VisaStatus;
  maxStayDays?: number | null;
  passportValidityMonths?: number | null;
  returnTicketRequired?: boolean;
  onwardTravelRequired?: boolean;
};

export type ReceiptData = {
  amountUsd: number;
  currency: string;
  vendor: string;
  capturedAt: string;
};

export type Booking = {
  bookingId: string;
  employeeId: string;
  status: string;
  departureCity: string;
  returnCity: string | null;
  departureAirports: readonly string[];
  returnAirports: readonly string[];
  destination: string;
  dates: FlightDates;
  baggageOutbound: BaggageType;
  baggageReturn: BaggageType;
  passportCountry: string;
  travelingWithPlus1: boolean;
  ppApproved: 'yes' | 'no' | 'pending';
  flightOptions: readonly FlightOption[];
  selectedOption: FlightOption | null;
  visaStatus: VisaCheckResult | null;
  escalationReason: string | null;
  selfPurchase: boolean;
  receiptData: ReceiptData | null;
  assignedCoordinator: string | null;
  createdAt: string;
  updatedAt: string;
};

export type Actor = 'agent' | 'employee' | 'coordinator' | 'system';

export type AuditEntry = {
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

export type Summary = {
  total: number;
  planned: number;
  awaitingEmployee: number;
  awaitingCoordinator: number;
  needsAttention: number;
  purchased: number;
  byStatus: Record<string, number>;
};

export const api = {
  listBookings: (qs = '') => json<{ bookings: Booking[] }>(`/api/bookings${qs}`),
  getBooking: (id: string) => json<{ booking: Booking }>(`/api/bookings/${id}`),
  createBooking: (body: unknown) =>
    json<{ bookingId: string; status: string }>(`/api/bookings`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  summary: () => json<{ summary: Summary }>(`/api/dashboard/summary`),
  auditLog: (bookingId: string) =>
    json<{ entries: AuditEntry[] }>(`/api/audit-log?bookingId=${bookingId}`),
  bookingsByStatus: () =>
    json<{ byStatus: Record<string, number> }>(`/api/dashboard/bookings-by-status`),
  awaitingAction: () =>
    json<{ awaitingEmployee: Booking[]; awaitingCoordinator: Booking[] }>(
      `/api/dashboard/awaiting-action`,
    ),
  getCoordinatorPrompt: () => json<{ prompt: string }>(`/api/config/coordinator-prompt`),
  setCoordinatorPrompt: (prompt: string) =>
    json<{ prompt: string }>(`/api/config/coordinator-prompt`, {
      method: 'PUT',
      body: JSON.stringify({ prompt }),
    }),
  slackUsers: () => json<{ users: { id: string; name: string }[] }>(`/api/slack/users`),
  airports: () =>
    json<{ airports: { city: string; country: string; iata: string[] }[] }>(`/api/airports`),
};
