import { describe, expect, it } from 'vitest';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { freshTempDb as fresh } from '../../db/helpers.js';
import { loadVisaGroups } from '../../../src/config/visa-groups.js';
import { insertVisaRule } from '../../../src/db/visa-rules.js';
import { expandGroupRules } from '../../../src/services/visa-ingest/expand-group-rules.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const fixture = (name: string): string =>
  resolve(HERE, '../../_fixtures/visa-groups', name);

const fixedNow = (iso: string) => () => new Date(iso);

const rowCount = (db: ReturnType<typeof fresh>['db']): number =>
  (db.prepare('SELECT COUNT(*) AS n FROM visa_rules').get() as { n: number }).n;

const transitCount = (db: ReturnType<typeof fresh>['db']): number =>
  (db.prepare('SELECT COUNT(*) AS n FROM transit_rules').get() as { n: number }).n;

const NOW = '2026-05-18T09:00:00.000Z';

describe('expandGroupRules — cardinality and inserts', () => {
  it('writes N × (N-1) ordered pairs per group, sums across groups', () => {
    const { db } = fresh();
    const file = loadVisaGroups(fixture('minimal.yaml'));
    const result = expandGroupRules({ db, loadGroups: () => file, now: fixedNow(NOW) });
    expect(result.inserted).toBe(3 * 2 + 2 * 1);
    expect(result.updated).toBe(0);
    expect(result.skipped_verified).toBe(0);
    expect(result.skipped_override).toBe(0);
    expect(result.pairs_considered).toBe(3 * 2 + 2 * 1);
    expect(rowCount(db)).toBe(3 * 2 + 2 * 1);
  });

  it('matches the shipped Schengen cardinality of N × (N-1)', () => {
    const { db } = fresh();
    const cfg = loadVisaGroups();
    const schengen = cfg.groups.schengen;
    expect(schengen).toBeDefined();
    const n = schengen!.members.length;
    expandGroupRules({
      db,
      loadGroups: () => ({ groups: { schengen: schengen! } }),
      now: fixedNow(NOW),
    });
    expect(rowCount(db)).toBe(n * (n - 1));
  });

  it('tags inserted rows with source group_rule:{name} and copies intra_rule fields', () => {
    const { db } = fresh();
    const file = loadVisaGroups(fixture('minimal.yaml'));
    expandGroupRules({ db, loadGroups: () => file, now: fixedNow(NOW) });
    const row = db
      .prepare(
        'SELECT * FROM visa_rules WHERE passport_country = ? AND destination_country = ?',
      )
      .get('AA', 'BB') as Record<string, unknown>;
    expect(row.source).toBe('group_rule:alpha');
    expect(row.requirement).toBe('visa_free');
    expect(row.max_stay_days).toBeNull();
    expect(row.verified_by_human).toBe(0);
    expect(row.last_verified_at).toBe(NOW);
    expect(row.notes).toBe('Alpha bloc free movement');
  });

  it('never writes self-pairs', () => {
    const { db } = fresh();
    const file = loadVisaGroups(fixture('minimal.yaml'));
    expandGroupRules({ db, loadGroups: () => file, now: fixedNow(NOW) });
    const selfPairs = (
      db
        .prepare(
          'SELECT COUNT(*) AS n FROM visa_rules WHERE passport_country = destination_country',
        )
        .get() as { n: number }
    ).n;
    expect(selfPairs).toBe(0);
  });

  it('does not touch transit_rules', () => {
    const { db } = fresh();
    const file = loadVisaGroups(fixture('minimal.yaml'));
    const before = transitCount(db);
    expandGroupRules({ db, loadGroups: () => file, now: fixedNow(NOW) });
    expect(transitCount(db)).toBe(before);
  });
});

describe('expandGroupRules — idempotency', () => {
  it('re-running on unchanged YAML produces zero changes', () => {
    const { db } = fresh();
    const file = loadVisaGroups(fixture('minimal.yaml'));
    const first = expandGroupRules({ db, loadGroups: () => file, now: fixedNow(NOW) });
    const beforeTs = db
      .prepare('SELECT last_verified_at FROM visa_rules WHERE passport_country = ? AND destination_country = ?')
      .get('AA', 'BB') as { last_verified_at: string };
    const second = expandGroupRules({
      db,
      loadGroups: () => file,
      now: fixedNow('2099-01-01T00:00:00.000Z'),
    });
    expect(first.inserted).toBeGreaterThan(0);
    expect(second.inserted).toBe(0);
    expect(second.updated).toBe(0);
    expect(second.skipped_verified).toBe(0);
    expect(second.skipped_override).toBe(0);
    expect(rowCount(db)).toBe(first.inserted);
    const afterTs = db
      .prepare('SELECT last_verified_at FROM visa_rules WHERE passport_country = ? AND destination_country = ?')
      .get('AA', 'BB') as { last_verified_at: string };
    expect(afterTs.last_verified_at).toBe(beforeTs.last_verified_at);
  });

  it('human-verified rows survive re-expansion', () => {
    const { db } = fresh();
    insertVisaRule(db, {
      passportCountry: 'AA',
      destinationCountry: 'BB',
      requirement: 'visa_required',
      maxStayDays: null,
      passportValidityMonths: null,
      returnTicketRequired: false,
      onwardTravelRequired: false,
      source: 'manual:U123',
      sourceUrl: null,
      verifiedByHuman: true,
      lastVerifiedAt: '2026-01-01T00:00:00.000Z',
      notes: 'Coordinator override',
    });
    const file = loadVisaGroups(fixture('minimal.yaml'));
    const result = expandGroupRules({ db, loadGroups: () => file, now: fixedNow(NOW) });
    expect(result.skipped_verified).toBe(1);
    const row = db
      .prepare(
        'SELECT requirement, source, verified_by_human, last_verified_at FROM visa_rules WHERE passport_country = ? AND destination_country = ?',
      )
      .get('AA', 'BB') as Record<string, unknown>;
    expect(row.requirement).toBe('visa_required');
    expect(row.source).toBe('manual:U123');
    expect(row.verified_by_human).toBe(1);
    expect(row.last_verified_at).toBe('2026-01-01T00:00:00.000Z');
  });

  it('non-group manual override survives re-expansion', () => {
    const { db } = fresh();
    insertVisaRule(db, {
      passportCountry: 'AA',
      destinationCountry: 'BB',
      requirement: 'visa_required',
      maxStayDays: null,
      passportValidityMonths: null,
      returnTicketRequired: false,
      onwardTravelRequired: false,
      source: 'manual:U123',
      sourceUrl: null,
      verifiedByHuman: false,
      lastVerifiedAt: '2026-01-01T00:00:00.000Z',
      notes: null,
    });
    const file = loadVisaGroups(fixture('minimal.yaml'));
    const result = expandGroupRules({ db, loadGroups: () => file, now: fixedNow(NOW) });
    expect(result.skipped_override).toBe(1);
    const row = db
      .prepare(
        'SELECT requirement, source FROM visa_rules WHERE passport_country = ? AND destination_country = ?',
      )
      .get('AA', 'BB') as Record<string, unknown>;
    expect(row.requirement).toBe('visa_required');
    expect(row.source).toBe('manual:U123');
  });

  it('wikipedia-sourced row survives re-expansion', () => {
    const { db } = fresh();
    insertVisaRule(db, {
      passportCountry: 'AA',
      destinationCountry: 'BB',
      requirement: 'e_visa',
      maxStayDays: 30,
      passportValidityMonths: 6,
      returnTicketRequired: false,
      onwardTravelRequired: false,
      source: 'wikipedia',
      sourceUrl: 'https://en.wikipedia.org/wiki/Whatever',
      verifiedByHuman: false,
      lastVerifiedAt: '2026-01-01T00:00:00.000Z',
      notes: null,
    });
    const file = loadVisaGroups(fixture('minimal.yaml'));
    const result = expandGroupRules({ db, loadGroups: () => file, now: fixedNow(NOW) });
    expect(result.skipped_override).toBeGreaterThanOrEqual(1);
    const row = db
      .prepare(
        'SELECT requirement, source FROM visa_rules WHERE passport_country = ? AND destination_country = ?',
      )
      .get('AA', 'BB') as Record<string, unknown>;
    expect(row.requirement).toBe('e_visa');
    expect(row.source).toBe('wikipedia');
  });
});
