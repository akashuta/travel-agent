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

  it('receipt-parsed card has mark-reimbursed', () => {
    const data = { amountUsd: 480, currency: 'USD', vendor: 'Iberia', capturedAt: '2026-05-12' } as unknown as ReceiptData;
    expect(actionIdsIn(buildReceiptParsedBlocks(b, data))).toEqual([SLACK_ACTIONS.markReimbursed]);
  });
});
