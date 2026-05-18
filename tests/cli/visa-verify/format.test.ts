import { describe, expect, it } from 'vitest';
import { formatCandidates } from '../../../src/cli/visa-verify/format.js';
import type { Candidate } from '../../../src/cli/visa-verify/candidates.js';

const candidate = (overrides: Partial<Candidate>): Candidate => ({
  passportCountry: 'UA',
  destinationCountry: 'TR',
  bookingCount: 0,
  existingRow: null,
  ...overrides,
});

describe('formatCandidates', () => {
  it('reports "no candidates" when list is empty', () => {
    const out = formatCandidates([], { topN: 50 });
    expect(out).toContain('no candidates');
  });

  it('renders header and one line per candidate', () => {
    const rows = [
      candidate({ passportCountry: 'UA', destinationCountry: 'PT', bookingCount: 3 }),
      candidate({ passportCountry: 'PL', destinationCountry: 'TR', bookingCount: 2 }),
    ];
    const out = formatCandidates(rows, { topN: 50 });
    expect(out).toContain('visa:verify');
    expect(out).toContain('top-n=50');
    expect(out).toContain('UA->PT');
    expect(out).toContain('PL->TR');
    expect(out).toContain('bookings=3');
    expect(out).toContain('bookings=2');
  });

  it('marks rows with no existing rule', () => {
    const rows = [candidate({ existingRow: null })];
    const out = formatCandidates(rows, { topN: 50 });
    expect(out).toContain('row=none');
  });
});
