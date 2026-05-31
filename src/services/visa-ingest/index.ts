import type { SqliteDatabase } from '../../db/connection.js';
import type { AnthropicLike } from '../../integrations/llm/intents/_shared.js';
import type { Logger } from '../../utils/logger.js';
import { fetchPassportTable } from './fetch.js';
import { buildNormalizeRows, type FailedRow } from './normalize.js';
import { appendQuarantine } from './quarantine.js';
import { writeRows } from './write.js';
import {
  getIngestPage,
  upsertIngestPage,
  touchPassportRules,
} from '../../db/visa-ingest-pages.js';
import type { IngestCounts, QuarantineEntry, WriteCounts } from './types.js';

export type Passport = Readonly<{ iso2: string; demonym: string }>;

export type IngestionDeps = Readonly<{
  db: SqliteDatabase;
  logger: Logger;
  now: () => Date;
  fetchImpl: typeof fetch;
  llmClient: AnthropicLike;
  userAgent: string;
  sleepMs?: number;
  quarantineDir?: string;
  llmModel?: string;
}>;

export type IngestionOpts = Readonly<{
  runId: string;
  passports: readonly Passport[];
}>;

const ZERO_WRITE: WriteCounts = { inserted: 0, changed: 0, unchanged: 0, skippedHumanVerified: 0 };

const sumWrite = (a: WriteCounts, b: WriteCounts): WriteCounts => ({
  inserted: a.inserted + b.inserted,
  changed: a.changed + b.changed,
  unchanged: a.unchanged + b.unchanged,
  skippedHumanVerified: a.skippedHumanVerified + b.skippedHumanVerified,
});

const toQuarantineEntries = (
  failed: readonly FailedRow[],
  runId: string,
  passportIso2: string,
  at: string,
): readonly QuarantineEntry[] =>
  failed.map((f) => ({ runId, passportCountry: passportIso2, rawInput: f.row, error: f.error, at }));

type PassportTotals = Readonly<{
  write: WriteCounts;
  quarantined: number;
  skipped: boolean;
  zeroRows: boolean;
  failed: boolean;
}>;

const ZERO_TOTALS: PassportTotals = { write: ZERO_WRITE, quarantined: 0, skipped: false, zeroRows: false, failed: false };

const processPassport = async (
  deps: IngestionDeps,
  runId: string,
  normalize: ReturnType<typeof buildNormalizeRows>,
  p: Passport,
): Promise<PassportTotals> => {
  const nowIso = deps.now().toISOString();
  const page = getIngestPage(deps.db, p.iso2);
  const fetched = await fetchPassportTable(
    { fetchImpl: deps.fetchImpl, logger: deps.logger, sleepMs: deps.sleepMs, userAgent: deps.userAgent },
    p.iso2,
    p.demonym,
    page?.etag ?? null,
  );
  const unchanged = fetched.notModified || (page !== null && fetched.contentHash === page.content_hash);
  if (unchanged) {
    touchPassportRules(deps.db, p.iso2, nowIso);
    upsertIngestPage(deps.db, {
      passport_iso2: p.iso2,
      source_url: fetched.sourceUrl,
      etag: fetched.etag ?? page?.etag ?? null,
      content_hash: fetched.contentHash ?? page?.content_hash ?? '',
      last_run_at: nowIso,
    });
    return { ...ZERO_TOTALS, skipped: true };
  }
  const { ok, failed } = await normalize(p.iso2, fetched.rows);
  const write = writeRows({ db: deps.db, logger: deps.logger, now: deps.now }, runId, ok);
  await appendQuarantine(toQuarantineEntries(failed, runId, p.iso2, nowIso), runId, deps.quarantineDir);
  upsertIngestPage(deps.db, {
    passport_iso2: p.iso2,
    source_url: fetched.sourceUrl,
    etag: fetched.etag,
    content_hash: fetched.contentHash ?? '',
    last_run_at: nowIso,
  });
  return { write, quarantined: failed.length, skipped: false, zeroRows: fetched.rows.length === 0, failed: false };
};

const safeProcess = async (
  deps: IngestionDeps,
  runId: string,
  normalize: ReturnType<typeof buildNormalizeRows>,
  p: Passport,
): Promise<PassportTotals> => {
  try {
    return await processPassport(deps, runId, normalize, p);
  } catch (err) {
    deps.logger.warn(
      { event: 'visa_ingest.passport_failed', runId, passport: p.iso2, error: err instanceof Error ? err.message : String(err) },
      'visa_ingest.passport_failed',
    );
    return { ...ZERO_TOTALS, failed: true };
  }
};

type Acc = Readonly<{
  write: WriteCounts;
  quarantined: number;
  pagesSkipped: number;
  zeroRowPassports: readonly string[];
  failedPassports: readonly string[];
}>;

const INITIAL_ACC: Acc = { write: ZERO_WRITE, quarantined: 0, pagesSkipped: 0, zeroRowPassports: [], failedPassports: [] };

export const runIngestion = async (
  deps: IngestionDeps,
  opts: IngestionOpts,
): Promise<IngestCounts> => {
  const startedAt = Date.now();
  const normalize = buildNormalizeRows(deps.llmClient, deps.llmModel);
  const acc = await opts.passports.reduce<Promise<Acc>>(
    (accP, p) =>
      accP.then(async (a) => {
        const t = await safeProcess(deps, opts.runId, normalize, p);
        return {
          write: sumWrite(a.write, t.write),
          quarantined: a.quarantined + t.quarantined,
          pagesSkipped: a.pagesSkipped + (t.skipped ? 1 : 0),
          zeroRowPassports: t.zeroRows ? [...a.zeroRowPassports, p.iso2] : a.zeroRowPassports,
          failedPassports: t.failed ? [...a.failedPassports, p.iso2] : a.failedPassports,
        };
      }),
    Promise.resolve(INITIAL_ACC),
  );
  const counts: IngestCounts = {
    passportsProcessed: opts.passports.length,
    rowsInserted: acc.write.inserted,
    rowsChanged: acc.write.changed,
    rowsUnchanged: acc.write.unchanged,
    rowsSkippedHumanVerified: acc.write.skippedHumanVerified,
    rowsQuarantined: acc.quarantined,
    pagesSkipped: acc.pagesSkipped,
    zeroRowPassports: acc.zeroRowPassports,
    failedPassports: acc.failedPassports,
    durationMs: Date.now() - startedAt,
  };
  deps.logger.info({ event: 'visa_ingest.run', runId: opts.runId, ...counts }, 'visa_ingest.run');
  return counts;
};

export { fetchPassportTable } from './fetch.js';
export { buildNormalizeRows } from './normalize.js';
export { writeRows } from './write.js';
export { appendQuarantine } from './quarantine.js';
export type { NormalizedRow, RawRow, IngestCounts, QuarantineEntry, VisaRequirement } from './types.js';
