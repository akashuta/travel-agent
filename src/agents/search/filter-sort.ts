import type { BaggageType, Booking as StateBooking } from '../../graph/state.js';
import type {
  DuffelOptionSummary,
  DuffelSegmentSummary,
} from '../../integrations/duffel-mapper.js';

const MAX_STOPS = 1;

const matchesBaggageOutbound = (
  summary: DuffelOptionSummary,
  required: BaggageType,
): boolean => {
  if (required === 'none') return true;
  if (required === 'carry-on') return summary.carryOnIncluded;
  if (required === 'checked') return summary.checkedBagsIncluded;
  return false;
};

const matchesBaggageReturn = (
  summary: DuffelOptionSummary,
  required: BaggageType,
  hasReturn: boolean,
): boolean => {
  if (!hasReturn) return true;
  return matchesBaggageOutbound(summary, required);
};

const noAirportChangeOnStopover = (
  segments: readonly DuffelSegmentSummary[],
): boolean => {
  if (segments.length <= 1) return true;
  return segments.every(
    (seg, i) => i === 0 || segments[i - 1]!.arriveIata === seg.departIata,
  );
};

const isAfterOrEqual = (a: string, b: string): boolean => {
  if (!a || !b) return true;
  return a >= b;
};

const isBeforeOrEqual = (a: string, b: string): boolean => {
  if (!a || !b) return true;
  return a <= b;
};

const dateOnly = (iso: string): string => iso.slice(0, 10);

const passesTimeConstraints = (
  summary: DuffelOptionSummary,
  booking: StateBooking,
): boolean => {
  const departOk = isAfterOrEqual(dateOnly(summary.outboundDeparture), booking.dates.from);
  if (booking.dates.return && summary.returnArrival) {
    const returnOk = isBeforeOrEqual(
      dateOnly(summary.returnArrival),
      booking.dates.return,
    );
    return departOk && returnOk;
  }
  return departOk;
};

export const filterSummaries = (
  summaries: readonly DuffelOptionSummary[],
  booking: StateBooking,
): readonly DuffelOptionSummary[] =>
  summaries.filter((s) => {
    if (s.stops > MAX_STOPS) return false;
    if (!matchesBaggageOutbound(s, booking.baggageOutbound)) return false;
    const hasReturn = Boolean(booking.dates.return);
    if (!matchesBaggageReturn(s, booking.baggageReturn, hasReturn)) return false;
    if (!noAirportChangeOnStopover(s.outboundSegments)) return false;
    if (hasReturn && !noAirportChangeOnStopover(s.returnSegments)) return false;
    if (!passesTimeConstraints(s, booking)) return false;
    return true;
  });

export const compareSummaries = (
  a: DuffelOptionSummary,
  b: DuffelOptionSummary,
): number => {
  if (a.priceAmount !== b.priceAmount) return a.priceAmount - b.priceAmount;
  if (a.durationMinutes !== b.durationMinutes) return a.durationMinutes - b.durationMinutes;
  return a.stops - b.stops;
};

export const topThree = (
  summaries: readonly DuffelOptionSummary[],
): readonly DuffelOptionSummary[] => [...summaries].sort(compareSummaries).slice(0, 3);

export const priceRange = (
  summaries: readonly DuffelOptionSummary[],
): readonly [number, number] | null => {
  const first = summaries[0];
  if (!first) return null;
  const prices = summaries.map((s) => s.priceAmount);
  const min = prices.reduce<number>((m, p) => (p < m ? p : m), first.priceAmount);
  const max = prices.reduce<number>((m, p) => (p > m ? p : m), first.priceAmount);
  return [min, max];
};
