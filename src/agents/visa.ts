import type { Logger } from '../utils/logger.js';
import type { BookingState } from '../graph/state.js';

const noopDelta = (): Partial<BookingState> => ({});

const log = (logger: Logger, step: string, state: BookingState): void => {
  logger.info(
    { event: 'stub-called', agent: 'visa', step, bookingId: state.booking?.bookingId ?? null },
    'visa stub',
  );
};

export const check =
  (logger: Logger) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    log(logger, 'check', state);
    return noopDelta();
  };

export const escalateIfRequired =
  (logger: Logger) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    log(logger, 'escalateIfRequired', state);
    return noopDelta();
  };
