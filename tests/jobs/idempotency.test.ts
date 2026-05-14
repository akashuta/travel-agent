import { describe, expect, it } from 'vitest';
import { jobIdFor } from '../../src/jobs/idempotency.js';

describe('jobIdFor', () => {
  it('builds deterministic IDs from queue + bookingId', () => {
    expect(jobIdFor('bk_1', 'employee-reminder')).toBe('employee-reminder:bk_1');
    expect(jobIdFor('bk_1', 'employee-reminder')).toBe(jobIdFor('bk_1', 'employee-reminder'));
  });

  it('appends a suffix when provided', () => {
    expect(jobIdFor('bk_1', 'employee-reminder', 'retry')).toBe('employee-reminder:bk_1:retry');
  });

  it('produces distinct IDs for different queues with the same bookingId', () => {
    expect(jobIdFor('bk_1', 'employee-reminder')).not.toBe(jobIdFor('bk_1', 'employee-escalation'));
  });

  it('produces distinct IDs for different suffixes', () => {
    expect(jobIdFor('bk_1', 'sheet-sync', 'a')).not.toBe(jobIdFor('bk_1', 'sheet-sync', 'b'));
  });
});
