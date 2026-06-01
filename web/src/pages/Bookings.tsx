import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { api } from '../api';
import { BOOKING_STATUSES, STATUS_GROUPS } from '../lib/status';
import type { GroupKey } from '../lib/status';
import { Select } from '../components/ui/Select';
import { StatusBadge } from '../components/ui/StatusBadge';
import { EmptyState } from '../components/ui/EmptyState';
import { Skeleton } from '../components/ui/Skeleton';
import { Table, THead, TBody, TR, TH, TD } from '../components/ui/Table';

const PAGE = 25;

const GROUP_KEYS = Object.keys(STATUS_GROUPS) as GroupKey[];
const isGroupKey = (g: string | undefined): g is GroupKey =>
  g !== undefined && (GROUP_KEYS as string[]).includes(g);

export const Bookings = () => {
  const { status, group } = useSearch({ from: '/bookings' });
  const nav = useNavigate();
  const [page, setPage] = useState(0);
  const q = useQuery({
    queryKey: ['bookings', status ?? '', group ?? ''],
    queryFn: () =>
      api.listBookings(status ? `?status=${encodeURIComponent(status)}` : ''),
  });
  const fetched = q.data?.bookings ?? [];
  const groupSet = isGroupKey(group) ? new Set(STATUS_GROUPS[group]) : null;
  const all = groupSet ? fetched.filter((b) => groupSet.has(b.status)) : fetched;
  const shown = all.slice(page * PAGE, page * PAGE + PAGE);
  return (
    <div className="space-y-4 p-8">
      <Select
        aria-label="Filter by status"
        value={status ?? ''}
        onChange={(e) => {
          setPage(0);
          void nav({
            to: '/bookings',
            search: { status: e.target.value || undefined, group: undefined },
          });
        }}
        className="max-w-xs"
      >
        <option value="">All statuses</option>
        {BOOKING_STATUSES.map((sName) => (
          <option key={sName} value={sName}>
            {sName}
          </option>
        ))}
      </Select>
      {q.isPending ? (
        <Skeleton className="h-48 w-full" />
      ) : all.length === 0 ? (
        <EmptyState title="No bookings" message="No bookings match this filter." />
      ) : (
        <Table>
          <THead>
            <TR>
              <TH>ID</TH>
              <TH>Employee</TH>
              <TH>Route</TH>
              <TH>Status</TH>
            </TR>
          </THead>
          <TBody>
            {shown.map((b) => (
              <TR key={b.bookingId}>
                <TD>
                  <Link to="/bookings/$id" params={{ id: b.bookingId }} className="text-info hover:underline">
                    {b.bookingId.slice(0, 8)}
                  </Link>
                </TD>
                <TD>{b.employeeId}</TD>
                <TD>
                  {b.departureCity} → {b.destination}
                </TD>
                <TD>
                  <StatusBadge status={b.status} />
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      {all.length > PAGE && (
        <div className="flex items-center gap-3 text-sm">
          <button className="text-info disabled:text-text-muted" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
            Previous
          </button>
          <span className="text-text-muted">Page {page + 1}</span>
          <button
            className="text-info disabled:text-text-muted"
            disabled={(page + 1) * PAGE >= all.length}
            onClick={() => setPage((p) => p + 1)}
          >
            Next
          </button>
        </div>
      )}
    </div>
  );
};
