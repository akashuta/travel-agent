import type { Logger } from '../../utils/logger.js';
import type { RawRow } from './types.js';
import { extractWikitableRows } from './extract.js';

export type FetchDeps = Readonly<{
  fetchImpl: typeof fetch;
  logger: Logger;
  sleepMs?: number;
  userAgent: string;
}>;

const DEFAULT_SLEEP_MS = 1_000;

const slugify = (countryDemonym: string): string =>
  countryDemonym
    .trim()
    .replace(/[‘’']/g, '')
    .replace(/\s+/g, '_');

export const wikipediaUrlFor = (countryDemonym: string): string =>
  `https://en.wikipedia.org/wiki/Visa_requirements_for_${slugify(countryDemonym)}_citizens`;

const wait = (ms: number): Promise<void> =>
  ms <= 0 ? Promise.resolve() : new Promise((r) => setTimeout(r, ms));

export const fetchPassportTable = async (
  deps: FetchDeps,
  iso2: string,
  countryDemonym: string,
): Promise<{ rows: readonly RawRow[]; sourceUrl: string }> => {
  const sourceUrl = wikipediaUrlFor(countryDemonym);
  const res = await deps.fetchImpl(sourceUrl, {
    headers: { 'User-Agent': deps.userAgent, Accept: 'text/html' },
  });
  if (!res.ok) {
    throw new Error(`wikipedia ${iso2} -> ${res.status}`);
  }
  const body = await res.text();
  await wait(deps.sleepMs ?? DEFAULT_SLEEP_MS);
  return { rows: extractWikitableRows(body, sourceUrl), sourceUrl };
};
