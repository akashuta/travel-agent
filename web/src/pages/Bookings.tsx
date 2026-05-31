import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { api } from '../api';

export const Bookings = () => {
  const [status, setStatus] = useState('');
  const { data } = useQuery({ queryKey: ['bookings', status], queryFn: () => api.listBookings(status ? `?status=${encodeURIComponent(status)}` : '') });
  return (
    <div className="p-8">
      <input className="border p-2 rounded mb-4" placeholder="Filter by status" value={status} onChange={(e) => setStatus(e.target.value)} />
      <table className="w-full text-sm">
        <thead><tr className="text-left border-b"><th className="p-2">ID</th><th>Employee</th><th>Route</th><th>Status</th></tr></thead>
        <tbody>
          {data?.bookings.map((b) => (
            <tr key={b.bookingId} className="border-b">
              <td className="p-2"><Link to="/bookings/$id" params={{ id: b.bookingId }}>{b.bookingId.slice(0, 8)}</Link></td>
              <td>{b.employeeId}</td><td>{b.departureCity} → {b.destination}</td><td>{b.status}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};
