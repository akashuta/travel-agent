import { describe, it, expect } from 'vitest';
import { statusTone, BOOKING_STATUSES, STATUS_GROUPS } from './status';

describe('statusTone', () => {
  it('maps purchased to success', () => {
    expect(statusTone('Purchased')).toBe('success');
  });
  it('maps escalations to danger', () => {
    expect(statusTone('Escalated')).toBe('danger');
    expect(statusTone('Visa escalation')).toBe('danger');
    expect(statusTone('+1 — manual handling')).toBe('danger');
  });
  it('maps coordinator-pending statuses to warning', () => {
    expect(statusTone('PP approval pending')).toBe('warning');
    expect(statusTone('Price flag — awaiting coordinator')).toBe('warning');
    expect(statusTone('Awaiting purchase')).toBe('warning');
  });
  it('maps employee-pending statuses to info', () => {
    expect(statusTone('Awaiting confirmation')).toBe('info');
    expect(statusTone('Awaiting employee')).toBe('info');
  });
  it('maps cancelled and declined to neutral', () => {
    expect(statusTone('Cancelled')).toBe('neutral');
    expect(statusTone('Declined by employee')).toBe('neutral');
  });
  it('defaults other statuses to neutral', () => {
    expect(statusTone('Pending')).toBe('neutral');
    expect(statusTone('Searching')).toBe('neutral');
    expect(statusTone('whatever')).toBe('neutral');
  });
});

describe('status data', () => {
  it('lists all 15 booking statuses', () => {
    expect(BOOKING_STATUSES).toHaveLength(15);
    expect(BOOKING_STATUSES).toContain('Visa escalation');
  });
  it('reproduces the booking-metrics groups verbatim', () => {
    expect(STATUS_GROUPS['awaiting-employee']).toEqual(['Awaiting confirmation', 'Awaiting employee']);
    expect(STATUS_GROUPS['awaiting-coordinator']).toEqual([
      'PP approval pending',
      'Price flag — awaiting coordinator',
      'Visa escalation',
      'Awaiting purchase',
    ]);
    expect(STATUS_GROUPS['needs-attention']).toEqual(['Escalated', 'Visa escalation', '+1 — manual handling']);
    expect(STATUS_GROUPS['purchased']).toEqual(['Purchased']);
  });
});
