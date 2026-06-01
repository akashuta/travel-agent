import type { Booking as StateBooking, FlightOption } from '../../graph/state.js';
import type { DuffelSearchParams, DuffelSearchResult } from '../../integrations/duffel.js';
import type { DuffelOptionSummary } from '../../integrations/duffel-mapper.js';
import type { FlightSearchSource } from '../../db/flight-search.js';
import { sanitizeJson, sanitizeReason } from '../../utils/sanitize.js';
import { buildParams, resolveLegs, summariseParams } from './build-params.js';
import { filterSummaries, priceRange, topThree } from './filter-sort.js';
import { type SearchDeps, persistSearch } from './shared.js';

export type SearchCoreResult =
  | Readonly<{ kind: 'unresolved'; city: string }>
  | Readonly<{ kind: 'duffel-error'; code: string }>
  | Readonly<{ kind: 'empty'; paramsSummary: string }>
  | Readonly<{
      kind: 'ok';
      options: readonly FlightOption[];
      summaries: readonly DuffelOptionSummary[];
      searchId: string;
      count: number;
    }>;

const RETRY_DELAYS_MS: readonly number[] = [0, 200, 800];

const sleep = (ms: number): Promise<void> =>
  ms <= 0 ? Promise.resolve() : new Promise((resolve) => setTimeout(resolve, ms));

const firstErrorMessage = (errors: unknown): string => {
  if (!Array.isArray(errors)) return '';
  const first = errors.find((e) => e && typeof e === 'object') as
    | { message?: unknown; title?: unknown }
    | undefined;
  const msg = first?.message ?? first?.title;
  return typeof msg === 'string' ? msg : '';
};

export const errorCode = (err: unknown): string => {
  if (err && typeof err === 'object') {
    const e = err as { code?: unknown; message?: unknown; errors?: unknown };
    if (typeof e.code === 'string' && e.code.trim() !== '') return e.code;
    const fromErrors = firstErrorMessage(e.errors);
    if (fromErrors.trim() !== '') return fromErrors;
    if (typeof e.message === 'string' && e.message.trim() !== '') return e.message;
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
  return arr
    .reduce<readonly (readonly T[])[]>(
      (acc, item) => {
        const last = acc[acc.length - 1] ?? [];
        if (last.length < size) {
          return [...acc.slice(0, -1), [...last, item]];
        }
        return [...acc, [item]];
      },
      [[]],
    )
    .filter((c) => c.length > 0);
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

export const runSearchCore = async (
  deps: SearchDeps,
  booking: StateBooking,
  source: FlightSearchSource,
): Promise<SearchCoreResult> => {
  const resolved = resolveLegs(booking, deps.resolver.resolve);
  if (resolved.kind === 'unresolved') {
    return { kind: 'unresolved', city: resolved.city };
  }
  const params = buildParams(booking, resolved.legs);
  const flat = await runSearches(deps, params).then(
    (s) => ({ ok: true as const, summaries: s }),
    (err) => {
      const code = sanitizeReason(errorCode(err));
      deps.logger.warn(
        { event: 'search.core.duffel_error', bookingId: booking.bookingId, code },
        'duffel error during search core',
      );
      return { ok: false as const, code };
    },
  );
  if (!flat.ok) return { kind: 'duffel-error', code: flat.code };
  const ranked = topThree(filterSummaries(flat.summaries, booking));
  if (ranked.length === 0) {
    return { kind: 'empty', paramsSummary: summariseParams(params) };
  }
  const persisted = persistSearch(deps, booking.bookingId, params, ranked, source, booking);
  deps.logger.info(
    {
      event: 'search.core.completed',
      bookingId: booking.bookingId,
      resultCount: ranked.length,
      priceRangeUsd: priceRange(ranked),
    },
    'search core completed',
  );
  return {
    kind: 'ok',
    options: persisted.options,
    summaries: ranked,
    searchId: persisted.search.id,
    count: ranked.length,
  };
};

export const safeRecommendation = async (
  deps: SearchDeps,
  summaries: readonly DuffelOptionSummary[],
): Promise<string> => {
  const sanitised = sanitizeJson(summaries) as readonly DuffelOptionSummary[];
  const tripPrompt = deps.tripPrompt?.();
  try {
    return await deps.llm.generateRecommendation(
      sanitised,
      tripPrompt && tripPrompt.length > 0 ? tripPrompt : undefined,
    );
  } catch (err) {
    deps.logger.warn(
      { event: 'search.recommendation.failed', err: err instanceof Error ? err.message : String(err) },
      'recommendation LLM call failed; continuing with empty rationale',
    );
    return '';
  }
};
