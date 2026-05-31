import { useQuery } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { api } from '../api';

export const BookingDetail = () => {
  const { id } = useParams({ from: '/bookings/$id' });
  const booking = useQuery({ queryKey: ['booking', id], queryFn: () => api.getBooking(id) });
  const audit = useQuery({ queryKey: ['audit', id], queryFn: () => api.auditLog(id) });
  const b = booking.data?.booking;
  return (
    <div className="p-8 space-y-4">
      <h1 className="text-xl font-semibold">{b ? `${b.departureCity} → ${b.destination}` : 'Loading…'}</h1>
      {b && <p>Status: <b>{b.status}</b> · Employee: {b.employeeId}</p>}
      {b?.escalationReason && (
        <p className="text-red-700 bg-red-50 border border-red-200 rounded p-2 text-sm">
          Reason: {b.escalationReason}
        </p>
      )}
      {b?.visaStatus?.status && (
        <p className="text-sm text-gray-700">
          Visa: {b.visaStatus.status}
          {b.visaStatus.notes ? ` — ${b.visaStatus.notes}` : ''}
        </p>
      )}
      <h2 className="font-semibold mt-4">Audit</h2>
      <ul className="text-sm space-y-1">
        {audit.data?.entries.map((e) => <li key={e.id}>{e.step}: {e.action} ({e.actor})</li>)}
      </ul>
    </div>
  );
};
