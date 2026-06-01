import { Link } from '@tanstack/react-router';
import type { Booking } from '../api';
import { Card } from './ui/Card';
import { StatusBadge } from './ui/StatusBadge';
import { EmptyState } from './ui/EmptyState';

const List = ({ bookings }: { bookings: readonly Booking[] }) =>
  bookings.length === 0 ? (
    <EmptyState title="Nothing here" message="No bookings need action." />
  ) : (
    <ul className="space-y-2">
      {bookings.map((b) => (
        <li key={b.bookingId} className="flex items-center justify-between gap-2 text-sm">
          <Link to="/bookings/$id" params={{ id: b.bookingId }} className="text-info hover:underline">
            {b.departureCity} → {b.destination}
          </Link>
          <StatusBadge status={b.status} />
        </li>
      ))}
    </ul>
  );

type Props = { awaitingEmployee: readonly Booking[]; awaitingCoordinator: readonly Booking[] };

export const ActionItems = ({ awaitingEmployee, awaitingCoordinator }: Props) => (
  <div className="grid gap-4 md:grid-cols-2">
    <Card header="Awaiting employee">
      <List bookings={awaitingEmployee} />
    </Card>
    <Card header="Awaiting coordinator">
      <List bookings={awaitingCoordinator} />
    </Card>
  </div>
);
