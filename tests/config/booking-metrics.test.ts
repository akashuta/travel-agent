import { describe, it, expect } from 'vitest';
import { buildDashboardSummary } from '../../src/config/booking-metrics.js';

describe('buildDashboardSummary', () => {
  it('rolls counts into metric buckets', () => {
    const counts = {
      'Awaiting confirmation': 2,
      'Awaiting employee': 3,
      'Awaiting purchase': 1,
      'Escalated': 1,
      'Purchased': 4,
      'Cancelled': 1,
    };
    const s = buildDashboardSummary(counts);
    expect(s.total).toBe(12);
    expect(s.awaitingEmployee).toBe(5);
    expect(s.awaitingCoordinator).toBe(1);
    expect(s.needsAttention).toBe(1);
    expect(s.purchased).toBe(4);
    expect(s.planned).toBe(7);
    expect(s.byStatus['Purchased']).toBe(4);
  });
});
