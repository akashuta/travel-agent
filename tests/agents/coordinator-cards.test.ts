import { describe, expect, it } from 'vitest';
import { SLACK_ACTIONS } from '../../src/integrations/slack-blocks.js';
import { buildCoordinatorVisaBlocks } from '../../src/agents/compliance/coordinator-visa.js';
import { buildCoordinatorPurchaseBlocks, buildReceiptParsedBlocks } from '../../src/agents/purchase/blocks.js';
import type { Booking } from '../../src/graph/state.js';
import type { VisaCheckOutcome } from '../../src/integrations/sherpa.js';
import type { FlightOption, ReceiptData } from '../../src/graph/state.js';

const b = {
  bookingId: 'bk_1', employeeId: 'U1', destination: 'Lisbon', passportCountry: 'UA',
  baggageOutbound: 'carry-on', baggageReturn: 'none', dates: { from: '2026-07-01' },
} as unknown as Booking;

const actionIdsIn = (blocks: readonly Record<string, unknown>[]): string[] =>
  blocks
    .filter((bl) => bl.type === 'actions')
    .flatMap((bl) => ((bl.elements as { action_id: string }[]) ?? []).map((e) => e.action_id));

const sectionText = (blocks: readonly Record<string, unknown>[]): string =>
  blocks
    .filter((bl) => bl.type === 'section')
    .map((bl) => (bl.text as { text?: string } | undefined)?.text ?? '')
    .join('\n');

describe('coordinator cards carry decision buttons', () => {
  it('visa card has visa approve/decline', () => {
    const outcome = { requirement: 'visa_required', notes: null, source: 'sqlite', sourceUrl: null, confidence: 'high' } as unknown as VisaCheckOutcome;
    expect(actionIdsIn(buildCoordinatorVisaBlocks(b, outcome))).toEqual([
      SLACK_ACTIONS.visaApprove, SLACK_ACTIONS.visaDecline,
    ]);
  });

  it('purchase card has mark-purchased', () => {
    const fresh = { id: 'o1', carrier: 'LOT', priceUsd: 500, durationMinutes: 200, segments: 1, summary: 'KBP-LIS' } as unknown as FlightOption;
    expect(actionIdsIn(buildCoordinatorPurchaseBlocks(b, fresh))).toEqual([SLACK_ACTIONS.markPurchased]);
  });

  it('purchase card shows flight times + real baggage', () => {
    const fresh = {
      id: 'o1', carrier: 'LOT', priceUsd: 500, durationMinutes: 200, segments: 1, summary: 'KBP-LIS',
      departAt: '2026-07-01T08:15:00Z', arriveAt: '2026-07-01T11:35:00Z',
      departIata: 'KBP', arriveIata: 'LIS',
      carryOnIncluded: true, checkedBagsIncluded: true,
    } as unknown as FlightOption;
    const text = sectionText(buildCoordinatorPurchaseBlocks(b, fresh));
    expect(text).toContain('08:15');
    expect(text).toContain('11:35');
    expect(text).toContain('Checked bag');
  });

  it('receipt-parsed card has mark-reimbursed', () => {
    const data = { amountUsd: 480, currency: 'USD', vendor: 'Iberia', capturedAt: '2026-05-12' } as unknown as ReceiptData;
    expect(actionIdsIn(buildReceiptParsedBlocks(b, data))).toEqual([SLACK_ACTIONS.markReimbursed]);
  });
});

describe('coordinator cards sanitize untrusted external content', () => {
  it('visa card strips HTML from Sherpa notes/sourceUrl', () => {
    const outcome = {
      requirement: 'visa_required',
      notes: 'Apply <b>online</b> beforehand',
      source: 'sherpa',
      sourceUrl: '<i>http://evil.example</i>',
      confidence: 'high',
    } as unknown as VisaCheckOutcome;
    const text = sectionText(buildCoordinatorVisaBlocks(b, outcome));
    expect(text).not.toContain('<b>');
    expect(text).not.toContain('<i>');
    expect(text).toContain('Apply online beforehand');
    expect(text).toContain('http://evil.example');
  });

  it('purchase card strips HTML from Duffel summary/carrier', () => {
    const fresh = {
      id: 'o1', carrier: '<i>LOT</i>', priceUsd: 500, durationMinutes: 200, segments: 1,
      summary: '<script>x</script>KBP-LIS',
    } as unknown as FlightOption;
    const text = sectionText(buildCoordinatorPurchaseBlocks(b, fresh));
    expect(text).not.toContain('<script>');
    expect(text).not.toContain('<i>');
    expect(text).toContain('KBP-LIS');
  });

  it('receipt-parsed card strips HTML from the parsed vendor', () => {
    const data = {
      amountUsd: 480, currency: 'USD', vendor: '<img src=x onerror=1>Iberia', capturedAt: '2026-05-12',
    } as unknown as ReceiptData;
    const text = sectionText(buildReceiptParsedBlocks(b, data));
    expect(text).not.toContain('<img');
    expect(text).toContain('Iberia');
  });
});
