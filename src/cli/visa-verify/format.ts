import type { Candidate } from './candidates.js';

export type FormatOpts = Readonly<{ topN: number }>;

const rowLine = (c: Candidate): string => {
  const requirement = c.existingRow ? c.existingRow.requirement : 'no row';
  const rowMark = c.existingRow
    ? c.existingRow.verified_by_human === 1
      ? 'row=t1'
      : `row=auto:${c.existingRow.source}`
    : 'row=none';
  return `  ${c.passportCountry}->${c.destinationCountry}  bookings=${c.bookingCount}  requirement=${requirement}  ${rowMark}`;
};

export const formatCandidates = (
  rows: readonly Candidate[],
  opts: FormatOpts,
): string => {
  const header = `visa:verify — top-n=${opts.topN}  candidates=${rows.length}`;
  if (rows.length === 0) return `${header}\n  no candidates`;
  return [header, ...rows.map(rowLine)].join('\n');
};
