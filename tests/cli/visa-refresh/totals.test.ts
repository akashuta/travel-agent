import { describe, expect, it } from 'vitest';
import { formatStdout, type RefreshReport } from '../../../src/cli/visa-refresh/format.js';

const report: RefreshReport = {
  runId: 'r1',
  mode: 'apply',
  visa: { added: [], changed: [], removed: [] },
  transit: { added: [], changed: [], removed: [] },
  totals: {
    rowsInserted: 0, rowsChanged: 0, rowsUnchanged: 5, rowsSkippedHumanVerified: 1,
    rowsQuarantined: 2, pagesSkipped: 3, zeroRowPassports: ['NG'], failedPassports: ['AR'], durationMs: 10,
  },
};

describe('formatStdout totals', () => {
  it('includes pagesSkipped, zeroRows, failed', () => {
    const out = formatStdout(report);
    expect(out).toContain('pagesSkipped=3');
    expect(out).toContain('zeroRows=NG');
    expect(out).toContain('failed=AR');
  });
});
