import type { Logger } from '../utils/logger.js';
import type { BookingState } from '../graph/state.js';

const noopDelta = (): Partial<BookingState> => ({});

const log = (logger: Logger, step: string, state: BookingState): void => {
  logger.info(
    { event: 'stub-called', agent: 'employeeOutreach', step, bookingId: state.booking?.bookingId ?? null },
    'employee-outreach stub',
  );
};

export const initialDM =
  (logger: Logger) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    log(logger, 'initialDM', state);
    return noopDelta();
  };

export const reminder =
  (logger: Logger) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    log(logger, 'reminder', state);
    return noopDelta();
  };

export const escalateAfterTimeout =
  (logger: Logger) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    log(logger, 'escalateAfterTimeout', state);
    return noopDelta();
  };
