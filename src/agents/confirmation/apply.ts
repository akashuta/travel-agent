import type { BookingState, Booking as StateBooking } from '../../graph/state.js';
import type { ConfirmationDeps } from './index.js';
import { handleConfirm, handleDecline } from './handle-reply.js';

const DECLINE_QUOTED = 'Not attending (declined via button)';

const requireBooking = (state: BookingState): StateBooking => {
  if (!state.booking) {
    throw new Error('confirmation: state.booking is null');
  }
  return state.booking;
};

const isDrifted = (deps: ConfirmationDeps, b: StateBooking): boolean => {
  if (b.status === 'Awaiting confirmation') return false;
  deps.logger.info(
    { event: 'confirmation.apply.drift', bookingId: b.bookingId, status: b.status },
    'button ignored: status already advanced',
  );
  return true;
};

export const buildApplyConfirm =
  (deps: ConfirmationDeps) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    const b = requireBooking(state);
    if (isDrifted(deps, b)) return {};
    return handleConfirm(deps, b);
  };

export const buildApplyDecline =
  (deps: ConfirmationDeps) =>
  async (
    state: BookingState,
    quotedReply: string = DECLINE_QUOTED,
  ): Promise<Partial<BookingState>> => {
    const b = requireBooking(state);
    if (isDrifted(deps, b)) return {};
    return handleDecline(deps, b, quotedReply);
  };
