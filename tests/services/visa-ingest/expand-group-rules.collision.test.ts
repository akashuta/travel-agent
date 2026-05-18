import { describe, expect, it } from 'vitest';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { freshTempDb as fresh } from '../../db/helpers.js';
import { loadVisaGroups } from '../../../src/config/visa-groups.js';
import { expandGroupRules } from '../../../src/services/visa-ingest/expand-group-rules.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const fixture = (name: string): string =>
  resolve(HERE, '../../_fixtures/visa-groups', name);

const NOW = '2026-05-18T09:00:00.000Z';
const fixedNow = (iso: string) => () => new Date(iso);

type SourceRow = { source: string; requirement: string };

const get = (
  db: ReturnType<typeof fresh>['db'],
  p: string,
  d: string,
): SourceRow =>
  db
    .prepare(
      'SELECT source, requirement FROM visa_rules WHERE passport_country = ? AND destination_country = ?',
    )
    .get(p, d) as SourceRow;

describe('expandGroupRules — cross-group collisions', () => {
  it('YAML order wins: group_a (declared first) owns the pair', () => {
    const { db } = fresh();
    const file = loadVisaGroups(fixture('collision-a-first.yaml'));
    expandGroupRules({ db, loadGroups: () => file, now: fixedNow(NOW) });
    const ab = get(db, 'XA', 'XB');
    const ba = get(db, 'XB', 'XA');
    expect(ab.source).toBe('group_rule:group_a');
    expect(ab.requirement).toBe('visa_free');
    expect(ba.source).toBe('group_rule:group_a');
    expect(ba.requirement).toBe('visa_free');
  });

  it('flipping YAML order flips ownership to group_b', () => {
    const { db } = fresh();
    const file = loadVisaGroups(fixture('collision-b-first.yaml'));
    expandGroupRules({ db, loadGroups: () => file, now: fixedNow(NOW) });
    const ab = get(db, 'XA', 'XB');
    const ba = get(db, 'XB', 'XA');
    expect(ab.source).toBe('group_rule:group_b');
    expect(ab.requirement).toBe('e_visa');
    expect(ba.source).toBe('group_rule:group_b');
    expect(ba.requirement).toBe('e_visa');
  });

  it('row count for a 2-member collision fixture is exactly 2 (one per ordered pair)', () => {
    const { db } = fresh();
    const file = loadVisaGroups(fixture('collision-a-first.yaml'));
    expandGroupRules({ db, loadGroups: () => file, now: fixedNow(NOW) });
    const n = (
      db.prepare('SELECT COUNT(*) AS n FROM visa_rules').get() as { n: number }
    ).n;
    expect(n).toBe(2);
  });
});

describe('expandGroupRules — transaction rollback on mid-run failure', () => {
  it('rolls back all inserts when an insert throws mid-run', () => {
    const { db } = fresh();
    const file = loadVisaGroups(fixture('collision-a-first.yaml'));
    const originalPrepare = db.prepare.bind(db);
    let calls = 0;
    const wrapped = ((sql: string) => {
      const stmt = originalPrepare(sql);
      if (!sql.includes('INSERT INTO visa_rules')) return stmt;
      const originalRun = stmt.run.bind(stmt);
      return new Proxy(stmt, {
        get(target, prop, receiver) {
          if (prop !== 'run') return Reflect.get(target, prop, receiver);
          return (...args: unknown[]) => {
            calls = calls + 1;
            if (calls === 2) throw new Error('boom');
            return originalRun(...args);
          };
        },
      });
    }) as typeof db.prepare;
    const dbWithBomb = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop !== 'prepare') return Reflect.get(target, prop, receiver);
        return wrapped;
      },
    });
    expect(() =>
      expandGroupRules({
        db: dbWithBomb as typeof db,
        loadGroups: () => file,
        now: fixedNow(NOW),
      }),
    ).toThrow(/boom/);
    const n = (
      db.prepare('SELECT COUNT(*) AS n FROM visa_rules').get() as { n: number }
    ).n;
    expect(n).toBe(0);
  });
});
