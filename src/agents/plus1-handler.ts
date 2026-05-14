import type { Logger } from '../utils/logger.js';
import type { BookingState } from '../graph/state.js';

const noopDelta = (): Partial<BookingState> => ({});

const log = (logger: Logger, step: string, state: BookingState): void => {
  logger.info(
    { event: 'stub-called', agent: 'plus1Handler', step, bookingId: state.booking?.bookingId ?? null },
    'plus1-handler stub',
  );
};

export const manualHandoff =
  (logger: Logger) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    log(logger, 'manualHandoff', state);
    return noopDelta();
  };
