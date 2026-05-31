import type { TransitRuleRow, VisaRuleRow } from '../../db/visa-rules.js';
import type { Change, Diff } from './diff.js';

export type RefreshMode = 'dry-run' | 'apply';

export type RefreshTotals = Readonly<{
  rowsInserted: number;
  rowsChanged: number;
  rowsUnchanged: number;
  rowsSkippedHumanVerified: number;
  rowsQuarantined: number;
  pagesSkipped: number;
  zeroRowPassports: readonly string[];
  failedPassports: readonly string[];
  durationMs: number;
}>;

export type RefreshReport = Readonly<{
  runId: string;
  mode: RefreshMode;
  visa: Diff<VisaRuleRow>;
  transit: Diff<TransitRuleRow>;
  totals: RefreshTotals;
}>;

const VISA_FIELDS: readonly (keyof VisaRuleRow)[] = [
  'requirement',
  'max_stay_days',
  'passport_validity_months',
  'return_ticket_required',
  'onward_travel_required',
  'source',
  'source_url',
  'notes',
];

const fieldDelta = <T>(c: Change<T>, fields: readonly (keyof T)[]): string =>
  fields
    .filter((f) => c.before[f] !== c.after[f])
    .map((f) => `${String(f)}: ${String(c.before[f])} → ${String(c.after[f])}`)
    .join(', ');

const addedLine = (r: VisaRuleRow): string =>
  `  + ${r.passport_country}→${r.destination_country}  ${r.requirement}  max_stay=${r.max_stay_days ?? '-'}  source=${r.source}`;

const removedLine = (r: VisaRuleRow): string =>
  `  - ${r.passport_country}→${r.destination_country}  ${r.requirement}  source=${r.source}`;

const changedLine = (c: Change<VisaRuleRow>): string =>
  `  ~ ${c.after.passport_country}→${c.after.destination_country}  ${fieldDelta(c, VISA_FIELDS)}`;

type ByPassport = Readonly<{
  added: readonly VisaRuleRow[];
  changed: readonly Change<VisaRuleRow>[];
  removed: readonly VisaRuleRow[];
}>;

const groupByPassport = (diff: Diff<VisaRuleRow>): ReadonlyMap<string, ByPassport> => {
  const keys = new Set<string>([
    ...diff.added.map((r) => r.passport_country),
    ...diff.changed.map((c) => c.after.passport_country),
    ...diff.removed.map((r) => r.passport_country),
  ]);
  const sorted = [...keys].sort();
  return new Map(
    sorted.map((p) => [
      p,
      {
        added: diff.added.filter((r) => r.passport_country === p),
        changed: diff.changed.filter((c) => c.after.passport_country === p),
        removed: diff.removed.filter((r) => r.passport_country === p),
      },
    ]),
  );
};

const sortBy = <T>(rows: readonly T[], keyOf: (r: T) => string): readonly T[] =>
  [...rows].sort((a, b) => keyOf(a).localeCompare(keyOf(b)));

const visaDest = (r: VisaRuleRow): string => r.destination_country;
const changeDest = (c: Change<VisaRuleRow>): string => c.after.destination_country;

const passportBlock = (passport: string, g: ByPassport): string => {
  const header = `passport=${passport}  added=${g.added.length}  changed=${g.changed.length}  removed(unverified)=${g.removed.length}`;
  const lines = [
    ...sortBy(g.added, visaDest).map(addedLine),
    ...sortBy(g.changed, changeDest).map(changedLine),
    ...sortBy(g.removed, visaDest).map(removedLine),
  ];
  return [header, ...lines].join('\n');
};

const totalsLine = (report: RefreshReport): string => {
  const t = report.totals;
  const visa = report.visa;
  const zero = t.zeroRowPassports.length === 0 ? '-' : t.zeroRowPassports.join('+');
  const failed = t.failedPassports.length === 0 ? '-' : t.failedPassports.join('+');
  return `totals: added=${visa.added.length} changed=${visa.changed.length} removed=${visa.removed.length} unchanged=${t.rowsUnchanged} skippedHumanVerified=${t.rowsSkippedHumanVerified} quarantined=${t.rowsQuarantined} pagesSkipped=${t.pagesSkipped} zeroRows=${zero} failed=${failed}  durationMs=${t.durationMs}`;
};

export const formatStdout = (report: RefreshReport): string => {
  const head = `visa:refresh — runId=${report.runId} mode=${report.mode}`;
  const groups = groupByPassport(report.visa);
  const body =
    groups.size === 0
      ? ['(no visa diffs)']
      : [...groups.entries()].map(([p, g]) => passportBlock(p, g));
  return [head, '', ...body, '', totalsLine(report)].join('\n');
};

type SlackBlock = Readonly<Record<string, unknown>>;

const section = (text: string): SlackBlock => ({
  type: 'section',
  text: { type: 'mrkdwn', text },
});

const MAX_LINES = 30;

const truncate = (lines: readonly string[]): readonly string[] => {
  if (lines.length <= MAX_LINES) return lines;
  const more = lines.length - MAX_LINES;
  return [...lines.slice(0, MAX_LINES), `… +${more} more`];
};

const summaryLine = (passport: string, g: ByPassport): string =>
  `• *${passport}* — +${g.added.length} ~${g.changed.length} -${g.removed.length}`;

export const buildSlackBlocks = (report: RefreshReport): readonly SlackBlock[] => {
  const groups = groupByPassport(report.visa);
  const head = section(`*visa:refresh* (${report.mode}) — runId=\`${report.runId}\``);
  const totals = section(totalsLine(report));
  if (groups.size === 0) return [head, totals];
  const lines = truncate([...groups.entries()].map(([p, g]) => summaryLine(p, g)));
  return [head, totals, section(lines.join('\n'))];
};
