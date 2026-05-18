import type { SqliteDatabase } from '../../db/connection.js';
import type { AnthropicLike } from '../../integrations/llm/intents/_shared.js';
import type { Logger } from '../../utils/logger.js';
import { fetchPassportTable } from './fetch.js';
import { buildNormalizeRows, type FailedRow } from './normalize.js';
import { appendQuarantine } from './quarantine.js';
import { writeRows } from './write.js';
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

const ZERO_WRITE: WriteCounts = {
  inserted: 0,
  changed: 0,
  unchanged: 0,
  skippedHumanVerified: 0,
};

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
  failed.map((f) => ({
    runId,
    passportCountry: passportIso2,
    rawInput: f.row,
    error: f.error,
    at,
  }));

type PassportTotals = Readonly<{ write: WriteCounts; quarantined: number }>;

const processPassport = async (
  deps: IngestionDeps,
  runId: string,
  normalize: ReturnType<typeof buildNormalizeRows>,
  p: Passport,
): Promise<PassportTotals> => {
  const { rows } = await fetchPassportTable(
    {
      fetchImpl: deps.fetchImpl,
      logger: deps.logger,
      sleepMs: deps.sleepMs,
      userAgent: deps.userAgent,
    },
    p.iso2,
    p.demonym,
  );
  const { ok, failed } = await normalize(p.iso2, rows);
  const write = writeRows({ db: deps.db, logger: deps.logger, now: deps.now }, runId, ok);
  const entries = toQuarantineEntries(failed, runId, p.iso2, deps.now().toISOString());
  await appendQuarantine(entries, runId, deps.quarantineDir);
  return { write, quarantined: failed.length };
};

export const runIngestion = async (
  deps: IngestionDeps,
  opts: IngestionOpts,
): Promise<IngestCounts> => {
  const startedAt = Date.now();
  const normalize = buildNormalizeRows(deps.llmClient, deps.llmModel);
  const initial: PassportTotals = { write: ZERO_WRITE, quarantined: 0 };
  const totals = await opts.passports.reduce<Promise<PassportTotals>>(
    (accP, p) =>
      accP.then(async (acc) => {
        const t = await processPassport(deps, opts.runId, normalize, p);
        return {
          write: sumWrite(acc.write, t.write),
          quarantined: acc.quarantined + t.quarantined,
        };
      }),
    Promise.resolve(initial),
  );
  const counts: IngestCounts = {
    passportsProcessed: opts.passports.length,
    rowsInserted: totals.write.inserted,
    rowsChanged: totals.write.changed,
    rowsUnchanged: totals.write.unchanged,
    rowsSkippedHumanVerified: totals.write.skippedHumanVerified,
    rowsQuarantined: totals.quarantined,
    durationMs: Date.now() - startedAt,
  };
  deps.logger.info(
    { event: 'visa_ingest.run', runId: opts.runId, ...counts },
    'visa_ingest.run',
  );
  return counts;
};

export { fetchPassportTable } from './fetch.js';
export { buildNormalizeRows } from './normalize.js';
export { writeRows } from './write.js';
export { appendQuarantine } from './quarantine.js';
export type { NormalizedRow, RawRow, IngestCounts, QuarantineEntry, VisaRequirement } from './types.js';
