import { useQuery } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { api } from '../api';
import { Breadcrumbs } from '../components/ui/Breadcrumbs';
import { Card } from '../components/ui/Card';
import { StatusBadge } from '../components/ui/StatusBadge';
import { Skeleton } from '../components/ui/Skeleton';
import { EmptyState } from '../components/ui/EmptyState';

const DASH = '—';

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex justify-between gap-4 border-b border-border py-2 text-sm last:border-0">
    <span className="text-text-muted">{label}</span>
    <span className="text-right text-text">{children}</span>
  </div>
);

export const BookingDetail = () => {
  const { id } = useParams({ from: '/bookings/$id' });
  const bookingQ = useQuery({ queryKey: ['booking', id], queryFn: () => api.getBooking(id) });
  const auditQ = useQuery({ queryKey: ['audit', id], queryFn: () => api.auditLog(id) });
  if (bookingQ.isError) return <p className="p-8 text-danger">Could not load this booking.</p>;
  const b = bookingQ.data?.booking;
  if (!b)
    return (
      <div className="p-8">
        <Skeleton className="h-40 w-full" />
      </div>
    );
  const dates = [b.dates?.from, b.dates?.return].filter(Boolean).join(' → ') || DASH;
  const visa = b.visaStatus
    ? `${b.visaStatus.required ? 'Required' : 'Not required'}${b.visaStatus.notes ? ` — ${b.visaStatus.notes}` : ''}`
    : DASH;
  const receipt = b.receiptData
    ? `${b.receiptData.vendor} · ${b.receiptData.amountUsd} ${b.receiptData.currency}`
    : DASH;
  const entries = auditQ.data?.entries ?? [];
  return (
    <div className="space-y-4 p-8">
      <Breadcrumbs items={[{ label: 'Bookings', to: '/bookings' }, { label: b.bookingId.slice(0, 8) }]} />
      <div className="flex items-center gap-3">
        <h1 className="text-xl font-semibold">
          {b.departureCity} → {b.destination}
        </h1>
        <StatusBadge status={b.status} />
      </div>
      {b.escalationReason && (
        <p className="rounded border border-danger bg-danger-bg p-2 text-sm text-danger">
          Reason: {b.escalationReason}
        </p>
      )}
      <Card header="Details">
        <Row label="Employee">{b.employeeId}</Row>
        <Row label="Dates">{dates}</Row>
        <Row label="Departure airports">{b.departureAirports?.length ? b.departureAirports.join(', ') : DASH}</Row>
        <Row label="Baggage (outbound)">{b.baggageOutbound ?? DASH}</Row>
        <Row label="Passport country">{b.passportCountry ?? DASH}</Row>
        <Row label="Selected option">{b.selectedOption?.summary ?? DASH}</Row>
        <Row label="Flight options">{b.flightOptions?.length ? `${b.flightOptions.length} found` : DASH}</Row>
        <Row label="Coordinator">{b.assignedCoordinator ?? DASH}</Row>
        <Row label="Visa">{visa}</Row>
        <Row label="Receipt">{receipt}</Row>
      </Card>
      <Card header="Status timeline">
        {entries.length === 0 ? (
          <EmptyState title="No history yet" message="No audit entries for this booking." />
        ) : (
          <ol className="space-y-2 text-sm">
            {entries.map((e) => (
              <li key={e.id} className="flex justify-between gap-4 border-b border-border py-1 last:border-0">
                <span className="text-text">
                  {e.step}: {e.action} <span className="text-text-muted">({e.actor})</span>
                </span>
                <span className="text-text-muted">{e.timestamp.slice(0, 10)}</span>
              </li>
            ))}
          </ol>
        )}
      </Card>
    </div>
  );
};
