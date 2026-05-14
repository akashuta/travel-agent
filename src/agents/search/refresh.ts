import type { BookingState, FlightOption } from '../../graph/state.js';
import type { DuffelOptionSummary } from '../../integrations/duffel-mapper.js';
import { buildParams, resolveLegs } from './build-params.js';
import { filterSummaries, topThree } from './filter-sort.js';
import {
  type SearchDeps,
  persistSearch,
  summaryToFlightOption,
  requireBooking,
} from './shared.js';

export type SelectedRef = Readonly<{
  carrier: string;
  departAt: string;
  route: readonly string[];
}>;

export type RefreshResult = Partial<BookingState> &
  Readonly<{
    priceChanged?: boolean;
    oldPriceUsd?: number;
    newPriceUsd?: number;
    freshOption?: FlightOption | null;
  }>;

const SIXTY_MIN_MS = 60 * 60 * 1000;

const timeDeltaMs = (a: string, b: string): number => {
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  if (Number.isNaN(ta) || Number.isNaN(tb)) return Number.POSITIVE_INFINITY;
  return Math.abs(ta - tb);
};

const destinationOf = (selected: SelectedRef): string =>
  selected.route[selected.route.length - 1] ?? '';

const matchesSelected = (
  summary: DuffelOptionSummary,
  selected: SelectedRef,
): boolean => {
  if (summary.carrierIata !== selected.carrier) return false;
  if (timeDeltaMs(summary.outboundDeparture, selected.departAt) > SIXTY_MIN_MS) return false;
  const wantDest = destinationOf(selected);
  if (wantDest && summary.destination !== wantDest) return false;
  return true;
};

const pickClosest = (
  candidates: readonly DuffelOptionSummary[],
  selected: SelectedRef,
): DuffelOptionSummary | null => {
  const matches = candidates.filter((c) => matchesSelected(c, selected));
  const first = matches[0];
  if (!first) return null;
  return matches.reduce((best, c) => {
    const bestDelta = timeDeltaMs(best.outboundDeparture, selected.departAt);
    const cDelta = timeDeltaMs(c.outboundDeparture, selected.departAt);
    return cDelta < bestDelta ? c : best;
  }, first);
};

export const buildRefresh =
  (deps: SearchDeps) =>
  async (state: BookingState, selected: SelectedRef): Promise<RefreshResult> => {
    const booking = requireBooking(state);
    const resolved = resolveLegs(booking, deps.resolver.resolve);
    if (resolved.kind === 'unresolved') {
      return { freshOption: null, priceChanged: true };
    }
    const allParams = buildParams(booking, resolved.legs);
    const results = await Promise.all(
      allParams.map((p) => deps.duffel.searchFlights(p)),
    );
    const flat = results.flatMap((r) => r.summaries);
    const filtered = filterSummaries(flat, booking);
    const ranked = topThree(filtered);
    const match = pickClosest(ranked, selected);
    if (!match) {
      return { freshOption: null, priceChanged: true };
    }
    const persisted = persistSearch(deps, booking.bookingId, allParams, [match], 'refresh', booking);
    const fresh = persisted.options[0];
    if (!fresh) {
      return { freshOption: null, priceChanged: true };
    }
    const oldPriceUsd = state.selectedOption?.priceUsd ?? fresh.priceUsd;
    const newPriceUsd = fresh.priceUsd;
    const delta = oldPriceUsd === 0 ? 0 : Math.abs(newPriceUsd - oldPriceUsd) / oldPriceUsd;
    if (delta > 0.1) {
      return {
        freshOption: fresh,
        priceChanged: true,
        oldPriceUsd,
        newPriceUsd,
      };
    }
    return { freshOption: fresh, priceChanged: false };
  };
