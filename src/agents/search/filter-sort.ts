import type { BaggageType, Booking as StateBooking } from '../../graph/state.js';
import type { DuffelOptionSummary } from '../../integrations/duffel-mapper.js';

const MAX_STOPS = 1;

const matchesBaggageOutbound = (
  summary: DuffelOptionSummary,
  required: BaggageType,
): boolean => {
  void summary;
  void required;
  return true;
};

const matchesBaggageReturn = (
  summary: DuffelOptionSummary,
  required: BaggageType,
  hasReturn: boolean,
): boolean => {
  if (!hasReturn) return true;
  void summary;
  void required;
  return true;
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
    if (!passesTimeConstraints(s, booking)) return false;
    return true;
  });

export const compareSummaries = (
  a: DuffelOptionSummary,
  b: DuffelOptionSummary,
): number => {
  if (a.stops !== b.stops) return a.stops - b.stops;
  if (a.priceAmount !== b.priceAmount) return a.priceAmount - b.priceAmount;
  return a.durationMinutes - b.durationMinutes;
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
