import type { Logger } from '../utils/logger.js';
import type { BookingState } from '../graph/state.js';

const noopDelta = (): Partial<BookingState> => ({});

const log = (logger: Logger, step: string, state: BookingState): void => {
  logger.info(
    { event: 'stub-called', agent: 'purchase', step, bookingId: state.booking?.bookingId ?? null },
    'purchase stub',
  );
};

export const confirm =
  (logger: Logger) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    log(logger, 'confirm', state);
    return noopDelta();
  };

export const markPurchased =
  (logger: Logger) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    log(logger, 'markPurchased', state);
    return noopDelta();
  };
