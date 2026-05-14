import { describe, expect, it } from 'vitest';
import {
  BOOKING_STATUSES,
  MANUAL_HANDLING_STATUSES,
  TERMINAL_STATUSES,
  TRANSITIONS,
  canTransition,
  type BookingStatus,
} from '../../src/services/state-machine.js';

describe('TERMINAL_STATUSES invariants', () => {
  it('equals exactly { Purchased, Cancelled, Declined by employee }', () => {
    expect([...TERMINAL_STATUSES].sort()).toEqual(
      ['Cancelled', 'Declined by employee', 'Purchased'],
    );
  });

  it('every terminal status has zero outgoing edges', () => {
    for (const s of TERMINAL_STATUSES) {
      const outgoing = TRANSITIONS.get(s);
      expect(outgoing?.size ?? -1).toBe(0);
    }
  });

  it('rejects every transition attempt out of a terminal status', () => {
    for (const from of TERMINAL_STATUSES) {
      for (const to of BOOKING_STATUSES) {
        expect(canTransition(from, to)).toBe(false);
      }
    }
  });
});

describe('MANUAL_HANDLING_STATUSES', () => {
  it('equals exactly { +1 — manual handling }', () => {
    expect([...MANUAL_HANDLING_STATUSES]).toEqual(['+1 — manual handling']);
  });

  it('is disjoint from TERMINAL_STATUSES', () => {
    for (const s of MANUAL_HANDLING_STATUSES) {
      expect(TERMINAL_STATUSES.has(s)).toBe(false);
    }
  });

  it('has zero outgoing edges in TRANSITIONS', () => {
    const plus1: BookingStatus = '+1 — manual handling';
    expect(TRANSITIONS.get(plus1)?.size ?? -1).toBe(0);
  });

  it('rejects every transition attempt out of +1 — manual handling', () => {
    const from: BookingStatus = '+1 — manual handling';
    for (const to of BOOKING_STATUSES) {
      expect(canTransition(from, to)).toBe(false);
    }
  });
});

describe('module surface', () => {
  it('does not export a forceTransition function', async () => {
    const mod = await import('../../src/services/state-machine.js');
    expect((mod as Record<string, unknown>).forceTransition).toBeUndefined();
  });
});
