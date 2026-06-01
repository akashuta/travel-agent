import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@tanstack/react-router', () => ({
  useSearch: () => ({ status: undefined, group: undefined }),
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}));

import { Bookings } from './Bookings';
import { api } from '../api';
import type { Booking } from '../api';

const row = (over: Partial<Booking>): Booking => ({
  bookingId: 'abc12345',
  employeeId: 'U1',
  status: 'Purchased',
  departureCity: 'London',
  returnCity: null,
  departureAirports: [],
  returnAirports: [],
  destination: 'Lisbon',
  dates: { from: '2026-09-01' },
  baggageOutbound: 'none',
  baggageReturn: 'none',
  passportCountry: 'GB',
  travelingWithPlus1: false,
  ppApproved: 'yes',
  flightOptions: [],
  selectedOption: null,
  visaStatus: null,
  escalationReason: null,
  selfPurchase: false,
  receiptData: null,
  assignedCoordinator: null,
  createdAt: '2026-09-01T10:00:00Z',
  updatedAt: '2026-09-01T10:00:00Z',
  ...over,
});

const renderBookings = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <Bookings />
    </QueryClientProvider>,
  );
};

describe('Bookings', () => {
  it('renders a status badge per booking', async () => {
    vi.spyOn(api, 'listBookings').mockResolvedValue({ bookings: [row({})] });
    renderBookings();
    expect(await screen.findByText('Purchased')).toBeInTheDocument();
  });

  it('shows an empty state when there are no bookings', async () => {
    vi.spyOn(api, 'listBookings').mockResolvedValue({ bookings: [] });
    renderBookings();
    expect(await screen.findByText('No bookings')).toBeInTheDocument();
  });
});
