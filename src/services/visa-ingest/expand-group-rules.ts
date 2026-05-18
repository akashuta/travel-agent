import type { SqliteDatabase } from '../../db/connection.js';
import type { GroupRule, VisaGroupsConfig } from '../../config/visa-groups.js';

export type ExpandGroupRulesDeps = Readonly<{
  db: SqliteDatabase;
  loadGroups: () => VisaGroupsConfig;
  now: () => Date;
}>;

export type ExpandGroupRulesResult = Readonly<{
  inserted: number;
  updated: number;
  skipped_verified: number;
  skipped_override: number;
  pairs_considered: number;
}>;

const EMPTY: ExpandGroupRulesResult = {
  inserted: 0,
  updated: 0,
  skipped_verified: 0,
  skipped_override: 0,
  pairs_considered: 0,
};

const combine = (
  a: ExpandGroupRulesResult,
  b: ExpandGroupRulesResult,
): ExpandGroupRulesResult => ({
  inserted: a.inserted + b.inserted,
  updated: a.updated + b.updated,
  skipped_verified: a.skipped_verified + b.skipped_verified,
  skipped_override: a.skipped_override + b.skipped_override,
  pairs_considered: a.pairs_considered + b.pairs_considered,
});

const orderedPairs = (
  members: readonly string[],
): readonly (readonly [string, string])[] =>
  members.flatMap((p) =>
    members.filter((d) => d !== p).map((d) => [p, d] as const),
  );

type ExistingRow = { source: string; verified_by_human: 0 | 1 };

const INSERT_SQL =
  'INSERT INTO visa_rules ' +
  '(passport_country, destination_country, requirement, max_stay_days, ' +
  ' passport_validity_months, return_ticket_required, onward_travel_required, ' +
  ' source, source_url, last_verified_at, verified_by_human, notes) ' +
  'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)';

const SELECT_SQL =
  'SELECT source, verified_by_human FROM visa_rules ' +
  'WHERE passport_country = ? AND destination_country = ?';

const applyOnePair = (
  db: SqliteDatabase,
  groupName: string,
  intra: GroupRule,
  passport: string,
  dest: string,
  nowIso: string,
): ExpandGroupRulesResult => {
  const existing = db.prepare(SELECT_SQL).get(passport, dest) as
    | ExistingRow
    | undefined;
  const pair = { ...EMPTY, pairs_considered: 1 };
  if (existing) {
    if (existing.verified_by_human === 1) {
      return { ...pair, skipped_verified: 1 };
    }
    const isGroupSource =
      typeof existing.source === 'string' &&
      existing.source.startsWith('group_rule:');
    if (!isGroupSource) {
      return { ...pair, skipped_override: 1 };
    }
    return pair;
  }
  db.prepare(INSERT_SQL).run(
    passport,
    dest,
    intra.requirement,
    intra.max_stay_days ?? null,
    null,
    0,
    0,
    `group_rule:${groupName}`,
    null,
    nowIso,
    intra.notes ?? null,
  );
  return { ...pair, inserted: 1 };
};

export const expandGroupRules = (
  deps: ExpandGroupRulesDeps,
): ExpandGroupRulesResult => {
  const file = deps.loadGroups();
  const nowIso = deps.now().toISOString();
  const tx = deps.db.transaction(() =>
    Object.entries(file.groups)
      .flatMap(([name, group]) =>
        orderedPairs(group.members).map(([p, d]) =>
          applyOnePair(deps.db, name, group.intra_rule, p, d, nowIso),
        ),
      )
      .reduce(combine, EMPTY),
  );
  return tx();
};
