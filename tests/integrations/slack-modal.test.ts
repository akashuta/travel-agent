import { describe, it, expect } from 'vitest';
import type { Booking } from '../../src/db/schema.js';
import {
  buildEscalationEditView,
  parseEscalationEditView,
  ESCALATION_EDIT_CALLBACK,
} from '../../src/integrations/slack-modal.js';
import {
  CANNOT_PURCHASE_CALLBACK,
  buildCannotPurchaseView,
  parseCannotPurchaseView,
} from '../../src/integrations/slack-modal.js';

const booking = {
  bookingId: 'b1',
  departureCity: 'Moscow',
  destination: 'Lisbon',
  dates: { from: '2026-06-23', return: '2026-07-01' },
  baggageOutbound: 'carry-on',
} as unknown as Booking;

describe('buildEscalationEditView', () => {
  it('builds a modal carrying the bookingId and prefilled values', () => {
    const v = buildEscalationEditView(booking);
    expect(v.type).toBe('modal');
    expect(v.callback_id).toBe(ESCALATION_EDIT_CALLBACK);
    expect(v.private_metadata).toBe('b1');
    const json = JSON.stringify(v);
    expect(json).toContain('Moscow');
    expect(json).toContain('Lisbon');
    expect(json).toContain('2026-06-23');
  });
});

describe('parseEscalationEditView', () => {
  it('extracts provided fields and omits blank / invalid ones', () => {
    const view = {
      private_metadata: 'b1',
      state: {
        values: {
          departureCity: { val: { value: 'Berlin' } },
          destination: { val: { value: '   ' } },
          dateFrom: { val: { selected_date: '2026-08-01' } },
          returnDate: { val: { selected_date: null } },
          baggageOutbound: { val: { selected_option: { value: 'checked' } } },
        },
      },
    };
    const parsed = parseEscalationEditView(view as never);
    expect(parsed.bookingId).toBe('b1');
    expect(parsed.fields).toEqual({
      departureCity: 'Berlin',
      dateFrom: '2026-08-01',
      baggageOutbound: 'checked',
    });
  });

  it('returns empty fields when nothing is filled', () => {
    const parsed = parseEscalationEditView({ private_metadata: 'b2', state: { values: {} } } as never);
    expect(parsed).toEqual({ bookingId: 'b2', fields: {} });
  });
});

describe('cannot-purchase modal', () => {
  it('builds a modal carrying the bookingId in private_metadata', () => {
    const view = buildCannotPurchaseView('bk_9') as Record<string, unknown>;
    expect(view.callback_id).toBe(CANNOT_PURCHASE_CALLBACK);
    expect(view.private_metadata).toBe('bk_9');
  });

  it('parses the typed reason, trimming whitespace', () => {
    expect(
      parseCannotPurchaseView({
        private_metadata: 'bk_9',
        state: { values: { reason: { val: { value: '  card declined  ' } } } },
      }),
    ).toEqual({ bookingId: 'bk_9', reason: 'card declined' });
  });

  it('falls back to the default reason when empty', () => {
    expect(
      parseCannotPurchaseView({ private_metadata: 'bk_9', state: { values: {} } }),
    ).toEqual({ bookingId: 'bk_9', reason: 'coordinator could not complete purchase' });
  });

  it('sanitizes the typed reason — masks long digit runs and strips html', () => {
    const parsed = parseCannotPurchaseView({
      private_metadata: 'bk_9',
      state: { values: { reason: { val: { value: 'card 4111111111111111 <b>bad</b>' } } } },
    });
    expect(parsed.bookingId).toBe('bk_9');
    expect(parsed.reason).not.toContain('4111111111111111');
    expect(parsed.reason).toContain('***');
    expect(parsed.reason).not.toContain('<b>');
  });
});
