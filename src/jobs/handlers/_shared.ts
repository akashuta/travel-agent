import type { Booking } from '../../graph/state.js';
import type { HandlerDeps, JobData } from '../types.js';
import type { Job } from 'bullmq';

export type LoadResult = Readonly<
  { kind: 'missing' } | { kind: 'skipped' } | { kind: 'ok'; booking: Booking }
>;

export const loadAndGuard = (
  deps: HandlerDeps,
  job: Job<JobData>,
  allowed: readonly Booking['status'][],
): LoadResult => {
  const booking = deps.queries.getBookingById(deps.db, job.data.bookingId);
  if (!booking) {
    deps.logger.warn(
      { event: 'job-skip-missing', bookingId: job.data.bookingId, queue: job.name },
      'booking not found',
    );
    return { kind: 'missing' };
  }
  if (!allowed.includes(booking.status)) {
    deps.logger.info(
      {
        event: 'job-skip-status',
        bookingId: booking.bookingId,
        status: booking.status,
        queue: job.name,
      },
      'status moved on, skipping',
    );
    return { kind: 'skipped' };
  }
  return { kind: 'ok', booking };
};

export const minimalState = (booking: Booking): Readonly<{ booking: Booking }> =>
  Object.freeze({ booking });
