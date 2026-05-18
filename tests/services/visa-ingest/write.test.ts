import { describe, expect, it } from 'vitest';
import { freshTempDb as fresh } from '../../db/helpers.js';
import { writeRows } from '../../../src/services/visa-ingest/write.js';
import { getVisaRule, insertVisaRule } from '../../../src/db/visa-rules.js';
import type { NormalizedRow } from '../../../src/services/visa-ingest/types.js';
import type { Logger } from '../../../src/utils/logger.js';

const FIXED_NOW = new Date('2026-05-18T12:00:00.000Z');
const noopLogger = { warn: () => {}, info: () => {}, debug: () => {} } as unknown as Logger;

const deps = (now: () => Date = () => FIXED_NOW) => ({
  db: fresh().db,
  logger: noopLogger,
  now,
});

const row = (overrides: Partial<NormalizedRow> = {}): NormalizedRow => ({
  passportCountry: 'UA',
  destinationCountry: 'TR',
  requirement: 'visa_free',
  maxStayDays: 90,
  passportValidityMonths: 6,
  returnTicketRequired: false,
  onwardTravelRequired: false,
  notes: null,
  sourceUrl: 'https://en.wikipedia.org/wiki/Visa_requirements_for_Ukrainian_citizens',
  ...overrides,
});

describe('writeRows', () => {
  it('inserts a new row tagged source=wikipedia, verified_by_human=0', () => {
    const d = deps();
    const counts = writeRows(d, 'run-1', [row()]);
    expect(counts).toEqual({ inserted: 1, changed: 0, unchanged: 0, skippedHumanVerified: 0 });
    const fetched = getVisaRule(d.db, 'UA', 'TR');
    expect(fetched?.source).toBe('wikipedia');
    expect(fetched?.verified_by_human).toBe(0);
    expect(fetched?.last_verified_at).toBe(FIXED_NOW.toISOString());
  });

  it('is idempotent: a second run with identical input counts as unchanged', () => {
    const d = deps();
    writeRows(d, 'run-1', [row()]);
    const second = writeRows(d, 'run-2', [row()]);
    expect(second).toEqual({ inserted: 0, changed: 0, unchanged: 1, skippedHumanVerified: 0 });
    const all = d.db.prepare('SELECT count(*) AS n FROM visa_rules').get() as { n: number };
    expect(all.n).toBe(1);
  });

  it('bumps last_verified_at on unchanged re-run', () => {
    const firstNow = new Date('2026-05-18T12:00:00.000Z');
    const secondNow = new Date('2026-06-01T08:00:00.000Z');
    const d = fresh();
    const dep1 = { db: d.db, logger: noopLogger, now: () => firstNow };
    const dep2 = { db: d.db, logger: noopLogger, now: () => secondNow };
    writeRows(dep1, 'r1', [row()]);
    writeRows(dep2, 'r2', [row()]);
    const fetched = getVisaRule(d.db, 'UA', 'TR');
    expect(fetched?.last_verified_at).toBe(secondNow.toISOString());
  });

  it('counts a tracked-field change as changed and updates the row', () => {
    const d = deps();
    writeRows(d, 'r1', [row({ maxStayDays: 90 })]);
    const counts = writeRows(d, 'r2', [row({ maxStayDays: 30 })]);
    expect(counts).toEqual({ inserted: 0, changed: 1, unchanged: 0, skippedHumanVerified: 0 });
    const fetched = getVisaRule(d.db, 'UA', 'TR');
    expect(fetched?.max_stay_days).toBe(30);
    expect(fetched?.verified_by_human).toBe(0);
  });

  it('NEVER overwrites a verified_by_human=1 row', () => {
    const { db } = fresh();
    insertVisaRule(db, {
      passportCountry: 'UA',
      destinationCountry: 'TR',
      requirement: 'visa_required',
      maxStayDays: null,
      passportValidityMonths: null,
      returnTicketRequired: false,
      onwardTravelRequired: false,
      source: 'manual:U123',
      sourceUrl: null,
      verifiedByHuman: true,
      lastVerifiedAt: '2026-05-01T00:00:00.000Z',
      notes: 'coordinator-set',
    });
    const counts = writeRows(
      { db, logger: noopLogger, now: () => FIXED_NOW },
      'r1',
      [row({ requirement: 'visa_free', maxStayDays: 90 })],
    );
    expect(counts).toEqual({ inserted: 0, changed: 0, unchanged: 0, skippedHumanVerified: 1 });
    const fetched = getVisaRule(db, 'UA', 'TR');
    expect(fetched?.requirement).toBe('visa_required');
    expect(fetched?.source).toBe('manual:U123');
    expect(fetched?.last_verified_at).toBe('2026-05-01T00:00:00.000Z');
    expect(fetched?.notes).toBe('coordinator-set');
  });

  it('processes a batch of mixed inserts, changes, unchanged and human-verified', () => {
    const { db } = fresh();
    const d = { db, logger: noopLogger, now: () => FIXED_NOW };
    insertVisaRule(db, {
      passportCountry: 'UA',
      destinationCountry: 'JP',
      requirement: 'visa_required',
      maxStayDays: null,
      passportValidityMonths: null,
      returnTicketRequired: false,
      onwardTravelRequired: false,
      source: 'manual:U1',
      sourceUrl: null,
      verifiedByHuman: true,
      notes: null,
    });
    writeRows(d, 'seed', [row({ destinationCountry: 'DE', maxStayDays: 90 })]);
    const counts = writeRows(d, 'mixed', [
      row({ destinationCountry: 'TR' }),
      row({ destinationCountry: 'DE', maxStayDays: 30 }),
      row({ destinationCountry: 'JP', requirement: 'visa_free' }),
    ]);
    expect(counts).toEqual({ inserted: 1, changed: 1, unchanged: 0, skippedHumanVerified: 1 });
  });
});
