import { createHash } from 'node:crypto';
import type { Logger } from '../../utils/logger.js';
import type { RawRow } from './types.js';
import { extractWikitableRows } from './extract.js';

export type FetchDeps = Readonly<{
  fetchImpl: typeof fetch;
  logger: Logger;
  sleepMs?: number;
  userAgent: string;
}>;

export type FetchResult = Readonly<{
  rows: readonly RawRow[];
  sourceUrl: string;
  etag: string | null;
  contentHash: string | null;
  notModified: boolean;
}>;

const DEFAULT_SLEEP_MS = 1_000;

const slugify = (countryDemonym: string): string =>
  countryDemonym
    .trim()
    .replace(/[''']/g, '')
    .replace(/\s+/g, '_');

export const wikipediaUrlFor = (countryDemonym: string): string =>
  `https://en.wikipedia.org/wiki/Visa_requirements_for_${slugify(countryDemonym)}_citizens`;

const wait = (ms: number): Promise<void> =>
  ms <= 0 ? Promise.resolve() : new Promise((r) => setTimeout(r, ms));

const hashRows = (rows: readonly RawRow[]): string =>
  createHash('sha256').update(JSON.stringify(rows)).digest('hex');

const readEtag = (res: Response): string | null => {
  const h = (res as { headers?: { get?: (k: string) => string | null } }).headers;
  return typeof h?.get === 'function' ? (h.get('etag') ?? null) : null;
};

export const fetchPassportTable = async (
  deps: FetchDeps,
  iso2: string,
  countryDemonym: string,
  ifNoneMatch: string | null = null,
): Promise<FetchResult> => {
  const sourceUrl = wikipediaUrlFor(countryDemonym);
  const headers: Readonly<Record<string, string>> = ifNoneMatch
    ? { 'User-Agent': deps.userAgent, Accept: 'text/html', 'If-None-Match': ifNoneMatch }
    : { 'User-Agent': deps.userAgent, Accept: 'text/html' };
  const res = await deps.fetchImpl(sourceUrl, { headers });
  await wait(deps.sleepMs ?? DEFAULT_SLEEP_MS);
  if (res.status === 304) {
    return { rows: [], sourceUrl, etag: ifNoneMatch, contentHash: null, notModified: true };
  }
  if (!res.ok) {
    throw new Error(`wikipedia ${iso2} -> ${res.status}`);
  }
  const body = await res.text();
  const rows = extractWikitableRows(body, sourceUrl);
  return { rows, sourceUrl, etag: readEtag(res), contentHash: hashRows(rows), notModified: false };
};
