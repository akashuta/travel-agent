import type { Logger } from '../utils/logger.js';
import type { BookingState } from '../graph/state.js';

const noopDelta = (): Partial<BookingState> => ({});

const log = (logger: Logger, step: string, state: BookingState): void => {
  logger.info(
    { event: 'stub-called', agent: 'escalation', step, bookingId: state.booking?.bookingId ?? null },
    'escalation stub',
  );
};

export const toCoordinator =
  (logger: Logger) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    log(logger, 'toCoordinator', state);
    return noopDelta();
  };

export const nudgeCoordinator =
  (logger: Logger) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    log(logger, 'nudgeCoordinator', state);
    return noopDelta();
  };
