import { describe, expect, it } from 'vitest';
import { jobIdFor, toBullJobId } from '../../src/jobs/idempotency.js';

describe('toBullJobId', () => {
  it('replaces every colon so BullMQ accepts the custom id', () => {
    expect(toBullJobId('employee-reminder:bk_1:retry')).toBe('employee-reminder-bk_1-retry');
    expect(toBullJobId('confirm:bk_1')).toBe('confirm-bk_1');
  });

  it('leaves colon-free ids untouched and never emits a colon', () => {
    expect(toBullJobId('bk_1')).toBe('bk_1');
    expect(toBullJobId('a:b:c')).not.toContain(':');
  });
});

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
