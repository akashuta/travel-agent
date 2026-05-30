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

export const buildApplyConfirm =
  (deps: ConfirmationDeps) =>
  (state: BookingState): Promise<Partial<BookingState>> =>
    handleConfirm(deps, requireBooking(state));

export const buildApplyDecline =
  (deps: ConfirmationDeps) =>
  (state: BookingState, quotedReply: string = DECLINE_QUOTED): Promise<Partial<BookingState>> =>
    handleDecline(deps, requireBooking(state), quotedReply);
