import type { BookingState, FlightOption } from '../../graph/state.js';
import type { DuffelOptionSummary } from '../../integrations/duffel-mapper.js';
import { requireBooking, type PresentationDeps } from './index.js';
import { summaryToFlightOption } from '../search/shared.js';
import { handleOption } from './option-branch.js';
import { handleSelfBook } from './branches.js';

const reconstructOptions = (
  deps: PresentationDeps,
  bookingId: string,
): readonly FlightOption[] => {
  const latest = deps.queries.getLatestSearch(deps.db, bookingId);
  if (!latest) return [];
  return deps.queries.getSummariesForSearch(deps.db, latest.id).map((row) =>
    summaryToFlightOption(row.id, JSON.parse(row.rawSummaryJson) as DuffelOptionSummary),
  );
};

const driftGuarded = (deps: PresentationDeps, b: { bookingId: string; status: string }, action: string): boolean => {
  if (b.status === 'Awaiting employee') return false;
  deps.logger.info(
    { event: 'presentation.apply.drift_guard', bookingId: b.bookingId, status: b.status, action },
    'stale presentation click ignored — booking no longer awaiting employee',
  );
  return true;
};

export const buildApplyOption =
  (deps: PresentationDeps) =>
  async (state: BookingState, optionIndex: number): Promise<Partial<BookingState>> => {
    const b = requireBooking(state);
    if (driftGuarded(deps, b, 'pick_option')) return {};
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
    deps.appendAudit?.({
      bookingId: b.bookingId,
      employeeId: b.employeeId,
      employeeName: b.employeeId,
      step: 'employee',
      action: 'option-chosen',
      details: {
        optionId: chosen.id,
        carrier: chosen.carrier,
        flightNumber: chosen.flightNumber ?? null,
        priceUsd: chosen.priceUsd,
      },
      actor: 'employee',
    });
    return handleOption(deps, { ...state, flightOptions: options }, b, chosen.id);
  };

export const buildApplySelfBook =
  (deps: PresentationDeps) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    const b = requireBooking(state);
    if (driftGuarded(deps, b, 'self_book')) return {};
    return handleSelfBook(deps, b);
  };
