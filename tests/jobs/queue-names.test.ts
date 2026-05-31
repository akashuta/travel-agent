import { describe, expect, it } from 'vitest';
import { QUEUE, ALL_MAIN_QUEUES, DEAD_LETTER_QUEUE } from '../../src/jobs/queue-names.js';

describe('queue-names', () => {
  it('exposes eight main queues plus a dead-letter queue', () => {
    expect(ALL_MAIN_QUEUES.length).toBe(8);
    expect(DEAD_LETTER_QUEUE).toBe('dead-letter');
  });

  it('does not include dead-letter in ALL_MAIN_QUEUES', () => {
    expect((ALL_MAIN_QUEUES as readonly string[]).includes(DEAD_LETTER_QUEUE)).toBe(false);
  });

  it('all queue names are unique', () => {
    const names = [...ALL_MAIN_QUEUES, DEAD_LETTER_QUEUE];
    expect(new Set(names).size).toBe(names.length);
  });

  it('QUEUE record matches the canonical names', () => {
    expect(QUEUE.employeeReminder).toBe('employee-reminder');
    expect(QUEUE.employeeEscalation).toBe('employee-escalation');
    expect(QUEUE.coordinatorTimeout).toBe('coordinator-timeout');
    expect(QUEUE.receiptReminder).toBe('receipt-reminder');
    expect(QUEUE.receiptEscalation).toBe('receipt-escalation');
    expect(QUEUE.sheetSync).toBe('sheet-sync');
    expect(QUEUE.offerRefresh).toBe('offer-refresh');
    expect(QUEUE.visaRefresh).toBe('visa-refresh');
    expect(QUEUE.deadLetter).toBe('dead-letter');
  });
});
