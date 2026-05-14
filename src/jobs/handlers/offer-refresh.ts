import type { Job, Processor } from 'bullmq';
import type { HandlerDeps, JobData } from '../types.js';
import type { BookingState } from '../../graph/state.js';

export const makeOfferRefreshHandler = (deps: HandlerDeps): Processor<JobData> => {
  return async (job: Job<JobData>): Promise<void> => {
    const booking = deps.queries.getBookingById(deps.db, job.data.bookingId);
    if (!booking) {
      deps.logger.warn(
        { event: 'job-skip-missing', bookingId: job.data.bookingId, queue: 'offer-refresh' },
        'booking not found',
      );
      return;
    }
    await deps.agents.search.searchFlights({ booking } as unknown as BookingState);
    deps.logger.info(
      { event: 'offer-refresh.stub', bookingId: booking.bookingId },
      'offer-refresh stub — would re-search via Duffel',
    );
  };
};
