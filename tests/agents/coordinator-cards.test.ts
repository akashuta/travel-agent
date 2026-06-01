import { describe, expect, it } from 'vitest';
import { SLACK_ACTIONS } from '../../src/integrations/slack-blocks.js';
import { buildCoordinatorVisaBlocks } from '../../src/agents/compliance/coordinator-visa.js';
import { buildCoordinatorPurchaseBlocks, buildReceiptParsedBlocks } from '../../src/agents/purchase/blocks.js';
import type { Booking } from '../../src/graph/state.js';
import type { VisaCheckOutcome } from '../../src/integrations/sherpa.js';
import type { FlightOption, ReceiptData, VisaCheckResult } from '../../src/graph/state.js';

const b = {
  bookingId: 'bk_1', employeeId: 'U1', destination: 'Lisbon', passportCountry: 'UA',
  baggageOutbound: 'carry-on', baggageReturn: 'none', dates: { from: '2026-07-01' },
} as unknown as Booking;

const LABEL = '*Ada Lovelace* — Staff Engineer';
const visa = (status: VisaCheckResult['status']): VisaCheckResult =>
  ({ required: status !== 'no_visa', source: 'sqlite', notes: null, status }) as VisaCheckResult;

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
    expect(actionIdsIn(buildCoordinatorVisaBlocks(b, outcome, LABEL))).toEqual([
      SLACK_ACTIONS.visaApprove, SLACK_ACTIONS.visaDecline,
    ]);
  });

  it('visa card shows the person label instead of the raw Slack id', () => {
    const outcome = { requirement: 'visa_required', notes: null, source: 'sqlite', sourceUrl: null, confidence: 'high' } as unknown as VisaCheckOutcome;
    const text = sectionText(buildCoordinatorVisaBlocks(b, outcome, LABEL));
    expect(text).toContain('*Ada Lovelace* — Staff Engineer');
    expect(text).not.toContain('(employee `U1`)');
  });

  it('purchase card has mark-purchased + cannot-purchase', () => {
    const fresh = { id: 'o1', carrier: 'LOT', priceUsd: 500, durationMinutes: 200, segments: 1, summary: 'KBP-LIS' } as unknown as FlightOption;
    expect(actionIdsIn(buildCoordinatorPurchaseBlocks(b, fresh, LABEL, visa('full_visa')))).toEqual([
      SLACK_ACTIONS.markPurchased,
      SLACK_ACTIONS.cannotPurchase,
    ]);
  });

  it('purchase card shows flight times + real baggage', () => {
    const fresh = {
      id: 'o1', carrier: 'LOT', priceUsd: 500, durationMinutes: 200, segments: 1, summary: 'KBP-LIS',
      departAt: '2026-07-01T08:15:00Z', arriveAt: '2026-07-01T11:35:00Z',
      departIata: 'KBP', arriveIata: 'LIS',
      carryOnIncluded: true, checkedBagsIncluded: true,
    } as unknown as FlightOption;
    const text = sectionText(buildCoordinatorPurchaseBlocks(b, fresh, LABEL, visa('no_visa')));
    expect(text).toContain('08:15');
    expect(text).toContain('11:35');
    expect(text).toContain('Checked bag');
  });

  it('purchase card shows visa detail lines (max stay, return ticket) when present', () => {
    const fresh = {
      id: 'o1', carrier: 'LOT', priceUsd: 500, durationMinutes: 200, segments: 1, summary: 'KBP-LIS',
      departAt: '2026-07-01T08:15:00Z', arriveAt: '2026-07-01T11:35:00Z',
      departIata: 'KBP', arriveIata: 'LIS', carryOnIncluded: true, checkedBagsIncluded: true,
    } as unknown as FlightOption;
    const visaStatus = {
      required: false, source: 'sqlite', notes: null, status: 'no_visa',
      maxStayDays: 90, returnTicketRequired: true,
    } as VisaCheckResult;
    const text = sectionText(buildCoordinatorPurchaseBlocks(b, fresh, LABEL, visaStatus));
    expect(text).toContain('Visa: not required');
    expect(text).toContain('Max stay: 90 days');
    expect(text).toContain('Return/onward ticket required');
  });

  it('purchase card shows the person label, city/country route, and visa label', () => {
    const fresh = {
      id: 'o1', carrier: 'LOT', priceUsd: 500, durationMinutes: 200, segments: 1, summary: 'KBP-LIS',
      departAt: '2026-07-01T08:15:00Z', arriveAt: '2026-07-01T11:35:00Z',
      departIata: 'KBP', arriveIata: 'LIS', carryOnIncluded: true, checkedBagsIncluded: true,
    } as unknown as FlightOption;
    const text = sectionText(buildCoordinatorPurchaseBlocks(b, fresh, LABEL, visa('e_visa')));
    expect(text).toContain('*Ada Lovelace* — Staff Engineer');
    expect(text).not.toContain('(employee `U1`)');
    expect(text).toContain('Kyiv, Ukraine (KBP)');
    expect(text).toContain('Lisbon, Portugal (LIS)');
    expect(text).toContain('Visa: e-Visa');
  });

  it('purchase card maps a null visaStatus to "unverified"', () => {
    const fresh = { id: 'o1', carrier: 'LOT', priceUsd: 500, durationMinutes: 200, segments: 1, summary: 'KBP-LIS', departIata: 'KBP', arriveIata: 'LIS' } as unknown as FlightOption;
    expect(sectionText(buildCoordinatorPurchaseBlocks(b, fresh, LABEL, null))).toContain('Visa: unverified');
  });

  it('purchase card drops the "no card/passport fields are stored" sentence', () => {
    const fresh = { id: 'o1', carrier: 'LOT', priceUsd: 500, durationMinutes: 200, segments: 1, summary: 'KBP-LIS' } as unknown as FlightOption;
    const text = sectionText(buildCoordinatorPurchaseBlocks(b, fresh, LABEL, visa('full_visa')));
    expect(text).not.toContain('No card/passport fields are stored');
    expect(text).toContain('Please enter card + passport off-system to complete the purchase.');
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
    const text = sectionText(buildCoordinatorVisaBlocks(b, outcome, LABEL));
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
    const text = sectionText(buildCoordinatorPurchaseBlocks(b, fresh, LABEL, visa('full_visa')));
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
