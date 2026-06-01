import type { BookingState } from '../../graph/state.js';
import type { BaggageType, BookingPatch } from '../../db/schema.js';
import { requireBooking, type ComplianceDeps } from './index.js';

export type EscalationOverride = Readonly<{
  departureCity?: string;
  destination?: string;
  dateFrom?: string;
  returnDate?: string;
  baggageOutbound?: string;
}>;

const datesPatchFor = (override: EscalationOverride, current: BookingState['booking']): Partial<BookingPatch> => {
  if (!override.dateFrom && !override.returnDate) return {};
  const ret = override.returnDate ?? current?.dates.return;
  return {
    dates: {
      from: override.dateFrom ?? current?.dates.from ?? '',
      ...(current?.dates.to ? { to: current.dates.to } : {}),
      ...(ret ? { return: ret } : {}),
    },
  };
};

export const buildApplyEscalationOverride =
  (deps: ComplianceDeps) =>
  async (state: BookingState, override: EscalationOverride): Promise<Partial<BookingState>> => {
    const b = requireBooking(state);
    if (b.status !== 'Escalated') {
      deps.logger.info(
        { event: 'compliance.escalation-override.drift', bookingId: b.bookingId, status: b.status },
        'escalation override ignored: status drifted',
      );
      return {};
    }
    const patch: BookingPatch = {
      ...(override.departureCity ? { departureCity: override.departureCity } : {}),
      ...(override.destination ? { destination: override.destination } : {}),
      ...(override.baggageOutbound ? { baggageOutbound: override.baggageOutbound as BaggageType } : {}),
      ...datesPatchFor(override, b),
      escalationReason: null,
    };
    deps.queries.updateBookingFields?.(deps.db, b.bookingId, patch);
    await deps.stateMachine.transition(
      b.bookingId,
      b.status,
      'Searching',
      'coordinator resumed escalated booking with updated params',
    );
    return {};
  };
