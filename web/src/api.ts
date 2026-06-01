const json = async <T>(path: string, init?: RequestInit): Promise<T> => {
  const res = await fetch(path, {
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    ...init,
  });
  if (!res.ok) throw new Error(`${res.status}`);
  return res.json() as Promise<T>;
};

export type Booking = {
  bookingId: string;
  employeeId: string;
  status: string;
  destination: string;
  departureCity: string;
  escalationReason?: string | null;
  visaStatus?: { required?: boolean; status?: string; notes?: string } | null;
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
    json<{ entries: { id: number; step: string; action: string; actor: string }[] }>(
      `/api/audit-log?bookingId=${bookingId}`,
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
