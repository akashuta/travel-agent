import type { BookingState } from '../../graph/state.js';
import type { DuffelSearchParams, DuffelSearchResult } from '../../integrations/duffel.js';
import type { DuffelOptionSummary } from '../../integrations/duffel-mapper.js';
import { sanitizeJson } from '../../utils/sanitize.js';
import { buildParams, resolveLegs, summariseParams } from './build-params.js';
import { filterSummaries, priceRange, topThree } from './filter-sort.js';
import {
  type SearchDeps,
  persistSearch,
  requireBooking,
} from './shared.js';
import { buildRefresh, type RefreshResult, type SelectedRef } from './refresh.js';

export type {
  SearchDeps,
  SearchQueries,
  SearchTransition,
  SearchResolver,
} from './shared.js';
export type { RefreshResult, SelectedRef } from './refresh.js';

export const NODE = Object.freeze({
  toCompliance: 'compliance.check',
  escalated: 'escalation.toCoordinator',
});

export type SearchAgent = Readonly<{
  search: (state: BookingState) => Promise<Partial<BookingState>>;
  refresh: (state: BookingState, selected: SelectedRef) => Promise<RefreshResult>;
}>;

const RETRY_DELAYS_MS: readonly number[] = [0, 200, 800];

const sleep = (ms: number): Promise<void> =>
  ms <= 0 ? Promise.resolve() : new Promise((resolve) => setTimeout(resolve, ms));

const errorCode = (err: unknown): string => {
  if (err && typeof err === 'object' && 'code' in err && typeof (err as { code: unknown }).code === 'string') {
    return (err as { code: string }).code;
  }
  if (err instanceof Error) return err.message;
  return String(err);
};

const callWithRetry = async (
  duffel: { searchFlights: (p: DuffelSearchParams) => Promise<DuffelSearchResult> },
  params: DuffelSearchParams,
): Promise<DuffelSearchResult> => {
  const attempt = async (i: number): Promise<DuffelSearchResult> => {
    await sleep(RETRY_DELAYS_MS[i] ?? 0);
    return duffel.searchFlights(params);
  };
  const run = async (i: number, lastErr: unknown): Promise<DuffelSearchResult> => {
    if (i >= RETRY_DELAYS_MS.length) {
      throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
    }
    try {
      return await attempt(i);
    } catch (err) {
      return run(i + 1, err);
    }
  };
  return run(0, new Error('no attempt run'));
};

const CONCURRENCY = 3;

const chunks = <T>(arr: readonly T[], size: number): readonly (readonly T[])[] => {
  if (arr.length === 0) return [];
  return arr.reduce<readonly (readonly T[])[]>(
    (acc, item) => {
      const last = acc[acc.length - 1] ?? [];
      if (last.length < size) {
        return [...acc.slice(0, -1), [...last, item]];
      }
      return [...acc, [item]];
    },
    [[]],
  ).filter((c) => c.length > 0);
};

const runSearches = async (
  deps: SearchDeps,
  params: readonly DuffelSearchParams[],
): Promise<readonly DuffelOptionSummary[]> => {
  const batches = chunks(params, CONCURRENCY);
  const results = await batches.reduce<Promise<readonly DuffelSearchResult[]>>(
    async (accP, batch) => {
      const acc = await accP;
      const next = await Promise.all(batch.map((p) => callWithRetry(deps.duffel, p)));
      return [...acc, ...next];
    },
    Promise.resolve([]),
  );
  return results.flatMap((r) => r.summaries);
};

const safeRecommendation = async (
  deps: SearchDeps,
  summaries: readonly DuffelOptionSummary[],
): Promise<string> => {
  const sanitised = sanitizeJson(summaries) as readonly DuffelOptionSummary[];
  try {
    return await deps.llm.generateRecommendation(sanitised);
  } catch (err) {
    deps.logger.warn(
      { event: 'search.recommendation.failed', err: err instanceof Error ? err.message : String(err) },
      'recommendation LLM call failed; continuing with empty rationale',
    );
    return '';
  }
};

const buildSearch =
  (deps: SearchDeps) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    const booking = requireBooking(state);
    const resolved = resolveLegs(booking, deps.resolver.resolve);
    if (resolved.kind === 'unresolved') {
      await deps.stateMachine.transition(
        booking.bookingId,
        booking.status,
        'Escalated',
        `airport resolution failed: ${resolved.city}`,
      );
      return { currentAgent: NODE.escalated };
    }
    const params = buildParams(booking, resolved.legs);
    const flat = await runSearches(deps, params).catch(async (err) => {
      await deps.stateMachine.transition(
        booking.bookingId,
        booking.status,
        'Escalated',
        `duffel error: ${errorCode(err)}`,
      );
      return null;
    });
    if (flat === null) return { currentAgent: NODE.escalated };
    const filtered = filterSummaries(flat, booking);
    const ranked = topThree(filtered);
    if (ranked.length === 0) {
      await deps.stateMachine.transition(
        booking.bookingId,
        booking.status,
        'Escalated',
        `no flights: ${summariseParams(params)}`,
      );
      return { currentAgent: NODE.escalated };
    }
    const persisted = persistSearch(deps, booking.bookingId, params, ranked, 'initial', booking);
    const recommendation = await safeRecommendation(deps, ranked);
    deps.logger.info(
      {
        event: 'search.completed',
        bookingId: booking.bookingId,
        resultCount: ranked.length,
        priceRangeUsd: priceRange(ranked),
      },
      'search completed',
    );
    return {
      flightOptions: persisted.options,
      recommendation,
      currentAgent: NODE.toCompliance,
    };
  };

export const buildSearchAgent = (deps: SearchDeps): SearchAgent =>
  Object.freeze({
    search: buildSearch(deps),
    refresh: buildRefresh(deps),
  });
