import type { ComplianceDeps } from './index.js';

type SegLite = Readonly<{ arriveCountry?: string }>;
type SummaryLite = Readonly<{
  outboundSegments?: readonly SegLite[];
  returnSegments?: readonly SegLite[];
}>;

const layoverCountries = (segs: readonly SegLite[] = []): readonly string[] =>
  segs
    .slice(0, Math.max(0, segs.length - 1))
    .map((s) => s.arriveCountry)
    .filter((c): c is string => Boolean(c));

const safeParse = (json: string): SummaryLite => {
  try {
    return JSON.parse(json) as SummaryLite;
  } catch {
    return {};
  }
};

export const transitCountries = (
  deps: ComplianceDeps,
  bookingId: string,
  exclude: readonly string[],
): readonly string[] => {
  const search = deps.queries.getLatestSearch(deps.db, bookingId);
  if (!search) return [];
  const first = deps.queries.getSummariesForSearch(deps.db, search.id)[0];
  if (!first) return [];
  const parsed = safeParse(first.rawSummaryJson);
  const all = [
    ...layoverCountries(parsed.outboundSegments),
    ...layoverCountries(parsed.returnSegments),
  ].map((c) => c.toUpperCase());
  const excludeSet = new Set(exclude.map((c) => c.toUpperCase()));
  return Array.from(new Set(all)).filter((c) => !excludeSet.has(c));
};
