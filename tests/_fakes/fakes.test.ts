import { describe, expect, it, vi } from 'vitest';
import { createPortsFake } from './index.js';

describe('createPortsFake', () => {
  it('exposes vi.fn-backed methods for every port', () => {
    const ports = createPortsFake();
    const fns = [
      ports.slack.getUserProfile,
      ports.slack.sendEmployeeDm,
      ports.slack.sendCoordinatorDm,
      ports.slack.sendEscalation,
      ports.duffel.searchFlights,
      ports.sheets.updateRow,
      ports.sheets.clearTrigger,
      ports.sheets.appendAuditLog,
      ports.sheets.findRowByEmployeeId,
      ports.gmail.sendConfirmation,
      ports.sherpa.checkVisa,
      ports.jobs.schedule,
      ports.jobs.cancelByPrefix,
      ports.llm.parseConfirmationIntent,
      ports.llm.parseOptionChoice,
      ports.llm.extractReceipt,
      ports.llm.generateRecommendation,
    ];
    fns.forEach((fn) => expect(vi.isMockFunction(fn)).toBe(true));
  });

  it('resolves Slack methods to a SlackMessageRef default', async () => {
    const ports = createPortsFake();
    await expect(
      ports.slack.sendEmployeeDm('U1', [], 'fallback'),
    ).resolves.toEqual({ channel: 'C-test', ts: '1234.5' });
    await expect(
      ports.slack.sendCoordinatorDm([], 'fallback'),
    ).resolves.toEqual({ channel: 'C-test', ts: '1234.5' });
    await expect(ports.slack.getUserProfile('U1')).resolves.toEqual({
      realName: null,
      displayName: null,
      title: null,
    });
  });

  it('resolves Gmail and Sheets and Jobs to sensible defaults', async () => {
    const ports = createPortsFake();
    await expect(
      ports.gmail.sendConfirmation('to@example.com', {} as never),
    ).resolves.toEqual({ messageId: 'msg-test' });
    await expect(ports.sheets.updateRow(2, {})).resolves.toBeUndefined();
    await expect(ports.jobs.cancelByPrefix('booking:')).resolves.toBeUndefined();
  });

  it('resolves LLM defaults with correct discriminants', async () => {
    const ports = createPortsFake();
    await expect(ports.llm.parseConfirmationIntent('yes')).resolves.toEqual({
      kind: 'confirm',
    });
    const choice = await ports.llm.parseOptionChoice('hmm', []);
    expect(choice.kind).toBe('none');
    await expect(ports.llm.generateRecommendation([])).resolves.toBe('fake recommendation');
  });
});
