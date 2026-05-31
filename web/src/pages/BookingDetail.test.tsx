import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@tanstack/react-router', () => ({ useParams: () => ({ id: 'b1' }) }));

import { BookingDetail } from './BookingDetail';
import { api } from '../api';

describe('BookingDetail', () => {
  it('shows the escalation reason when the booking has one', async () => {
    vi.spyOn(api, 'getBooking').mockResolvedValue({
      booking: {
        bookingId: 'b1',
        employeeId: 'U1',
        status: 'Escalated',
        destination: 'Lisbon',
        departureCity: 'Moscow',
        escalationReason: 'duffel error: departure_date invalid',
      },
    });
    vi.spyOn(api, 'auditLog').mockResolvedValue({ entries: [] });
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <BookingDetail />
      </QueryClientProvider>,
    );
    expect(await screen.findByText(/duffel error: departure_date invalid/)).toBeInTheDocument();
  });
});
