import { describe, expect, it } from 'vitest';
import { SLACK_ACTIONS, buildCoordinatorActions } from '../../src/integrations/slack-blocks.js';

const actionIds = (block: Record<string, unknown>): string[] =>
  ((block.elements as { action_id: string }[]) ?? []).map((e) => e.action_id);

const values = (block: Record<string, unknown>): string[] =>
  ((block.elements as { value: string }[]) ?? []).map((e) => e.value);

describe('buildCoordinatorActions', () => {
  it('price → approve + decline buttons carrying the bookingId', () => {
    const block = buildCoordinatorActions('price', 'bk_1') as Record<string, unknown>;
    expect(block.type).toBe('actions');
    expect(actionIds(block)).toEqual([SLACK_ACTIONS.priceApprove, SLACK_ACTIONS.priceDecline]);
    expect(values(block)).toEqual(['bk_1', 'bk_1']);
  });

  it('visa → approve + decline', () => {
    const block = buildCoordinatorActions('visa', 'bk_2') as Record<string, unknown>;
    expect(actionIds(block)).toEqual([SLACK_ACTIONS.visaApprove, SLACK_ACTIONS.visaDecline]);
  });

  it('purchase → mark-purchased + cannot-purchase buttons', () => {
    const block = buildCoordinatorActions('purchase', 'bk_3') as Record<string, unknown>;
    expect(actionIds(block)).toEqual([SLACK_ACTIONS.markPurchased, SLACK_ACTIONS.cannotPurchase]);
    expect(values(block)).toEqual(['bk_3', 'bk_3']);
  });

  it('reimbursement → single mark-reimbursed button', () => {
    const block = buildCoordinatorActions('reimbursement', 'bk_4') as Record<string, unknown>;
    expect(actionIds(block)).toEqual([SLACK_ACTIONS.markReimbursed]);
  });
});
