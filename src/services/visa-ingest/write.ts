import type { SqliteDatabase } from '../../db/connection.js';
import { getVisaRule } from '../../db/visa-rules.js';
import { upsertVisaRuleAutomated } from '../../db/visa-rules-ingest.js';
import type { Logger } from '../../utils/logger.js';
import type { NormalizedRow, WriteCounts } from './types.js';

export type WriteDeps = Readonly<{
  db: SqliteDatabase;
  logger: Logger;
  now: () => Date;
}>;

const ZERO: WriteCounts = {
  inserted: 0,
  changed: 0,
  unchanged: 0,
  skippedHumanVerified: 0,
};

const stepOnce = (deps: WriteDeps, counts: WriteCounts, row: NormalizedRow): WriteCounts => {
  const existing = getVisaRule(deps.db, row.passportCountry, row.destinationCountry);
  if (existing?.verified_by_human === 1) {
    return { ...counts, skippedHumanVerified: counts.skippedHumanVerified + 1 };
  }
  const kind = upsertVisaRuleAutomated(deps.db, existing, row, deps.now());
  return { ...counts, [kind]: counts[kind] + 1 };
};

export const writeRows = (
  deps: WriteDeps,
  _runId: string,
  rows: readonly NormalizedRow[],
): WriteCounts => {
  const tx = deps.db.transaction((batch: readonly NormalizedRow[]) =>
    batch.reduce<WriteCounts>((acc, r) => stepOnce(deps, acc, r), ZERO),
  );
  return tx(rows);
};
