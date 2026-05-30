import type { BookingState, FlightOption } from '../../graph/state.js';
import { requireBooking, type PresentationDeps } from './index.js';
import { handleOption } from './option-branch.js';
import { handleSelfBook } from './branches.js';

const reconstructOptions = (
  deps: PresentationDeps,
  bookingId: string,
): readonly FlightOption[] => {
  const latest = deps.queries.getLatestSearch(deps.db, bookingId);
  if (!latest) return [];
  return deps.queries.getSummariesForSearch(deps.db, latest.id).map((row) => ({
    id: row.id,
    carrier: row.airline,
    priceUsd: row.priceUsd,
    durationMinutes: 0,
    segments: row.segments,
    summary: '',
  }));
};

export const buildApplyOption =
  (deps: PresentationDeps) =>
  async (state: BookingState, optionIndex: number): Promise<Partial<BookingState>> => {
    const b = requireBooking(state);
    const options =
      state.flightOptions.length > 0
        ? state.flightOptions
        : reconstructOptions(deps, b.bookingId);
    const chosen = options[optionIndex];
    if (!chosen) {
      deps.logger.warn(
        { event: 'presentation.applyOption.out_of_range', bookingId: b.bookingId, optionIndex },
        'option index out of range — ignoring',
      );
      return {};
    }
    return handleOption(deps, { ...state, flightOptions: options }, b, chosen.id);
  };

export const buildApplySelfBook =
  (deps: PresentationDeps) =>
  (state: BookingState): Promise<Partial<BookingState>> =>
    handleSelfBook(deps, requireBooking(state));
