import type { Logger } from '../utils/logger.js';
import type { BookingState } from '../graph/state.js';

const noopDelta = (): Partial<BookingState> => ({});

const log = (logger: Logger, step: string, state: BookingState): void => {
  logger.info(
    { event: 'stub-called', agent: 'search', step, bookingId: state.booking?.bookingId ?? null },
    'search stub',
  );
};

export const searchFlights =
  (logger: Logger) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    log(logger, 'searchFlights', state);
    return noopDelta();
  };

export const priceFlagCheck =
  (logger: Logger) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    log(logger, 'priceFlagCheck', state);
    return noopDelta();
  };
