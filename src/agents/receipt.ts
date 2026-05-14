import type { Logger } from '../utils/logger.js';
import type { BookingState } from '../graph/state.js';

const noopDelta = (): Partial<BookingState> => ({});

const log = (logger: Logger, step: string, state: BookingState): void => {
  logger.info(
    { event: 'stub-called', agent: 'receipt', step, bookingId: state.booking?.bookingId ?? null },
    'receipt stub',
  );
};

export const reminder =
  (logger: Logger) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    log(logger, 'reminder', state);
    return noopDelta();
  };

export const escalation =
  (logger: Logger) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    log(logger, 'escalation', state);
    return noopDelta();
  };

export const parseReceipt =
  (logger: Logger) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    log(logger, 'parseReceipt', state);
    return noopDelta();
  };
