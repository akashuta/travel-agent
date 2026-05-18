import { describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import { freshTempDb } from '../db/helpers.js';
import { insertVisaRule, getVisaRule, type VisaRuleInput } from '../../src/db/visa-rules.js';
import {
  buildVerifyCardBlocks,
  registerVisaActionHandlers,
  VISA_ACTIONS,
  type VisaActionDeps,
} from '../../src/integrations/slack-actions-visa.js';
import type { Candidate } from '../../src/cli/visa-verify/candidates.js';
import type { SlackApp } from '../../src/slack/app.js';

const silent = (): pino.Logger =>
  pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

const ruleInput = (overrides: Partial<VisaRuleInput> = {}): VisaRuleInput => ({
  passportCountry: 'UA',
  destinationCountry: 'TR',
  requirement: 'visa_free',
  maxStayDays: 90,
  passportValidityMonths: 6,
  returnTicketRequired: false,
  onwardTravelRequired: false,
  source: 'wikipedia',
  sourceUrl: 'https://example/source',
  lastVerifiedAt: '2026-05-10T00:00:00.000Z',
  verifiedByHuman: false,
  notes: null,
  ...overrides,
});

const candidateOf = (db: ReturnType<typeof freshTempDb>['db'], hasRow: boolean): Candidate => {
  const existingRow = hasRow ? getVisaRule(db, 'UA', 'TR') : null;
  return {
    passportCountry: 'UA',
    destinationCountry: 'TR',
    bookingCount: 7,
    existingRow,
  };
};

type FakeApp = {
  app: SlackApp;
  post: ReturnType<typeof vi.fn>;
  action: ReturnType<typeof vi.fn>;
};

const buildFakeApp = (): FakeApp => {
  const post = vi.fn(async (_args: Record<string, unknown>) => ({ ts: 'reply-1' }));
  const action = vi.fn();
  const app = {
    client: { chat: { postMessage: post } },
    action,
  } as unknown as SlackApp;
  return { app, post, action };
};

const argAt = <T>(fn: ReturnType<typeof vi.fn>, callIndex: number, argIndex: number): T =>
  fn.mock.calls[callIndex]?.[argIndex] as T;

describe('buildVerifyCardBlocks', () => {
  it('includes Verify and Wrong buttons when an existing row is present', () => {
    const { db } = freshTempDb();
    insertVisaRule(db, ruleInput());
    const blocks = buildVerifyCardBlocks(candidateOf(db, true));
    const actions = blocks.find((b) => (b as { type: string }).type === 'actions') as
      | { elements: ReadonlyArray<{ action_id: string; value?: string }> }
      | undefined;
    const ids = actions?.elements.map((e) => e.action_id) ?? [];
    expect(ids).toEqual([VISA_ACTIONS.verify, VISA_ACTIONS.wrong]);
    const value = actions?.elements[0]?.value;
    expect(value).toBe(JSON.stringify({ p: 'UA', d: 'TR' }));
  });

  it('omits Verify button when no existing row', () => {
    const { db } = freshTempDb();
    const blocks = buildVerifyCardBlocks(candidateOf(db, false));
    const actions = blocks.find((b) => (b as { type: string }).type === 'actions') as
      | { elements: ReadonlyArray<{ action_id: string }> }
      | undefined;
    const ids = actions?.elements.map((e) => e.action_id) ?? [];
    expect(ids).toEqual([VISA_ACTIONS.wrong]);
  });

  it('summarises requirement + booking count in the card text', () => {
    const { db } = freshTempDb();
    insertVisaRule(db, ruleInput());
    const blocks = buildVerifyCardBlocks(candidateOf(db, true));
    const text = JSON.stringify(blocks);
    expect(text).toContain('UA');
    expect(text).toContain('TR');
    expect(text).toContain('visa_free');
    expect(text).toContain('7');
  });
});

type ActionDispatch = (args: { ack: () => Promise<void>; body: unknown }) => Promise<void>;

const dispatchFor = (deps: VisaActionDeps): { fake: FakeApp; dispatch: ActionDispatch } => {
  const fake = buildFakeApp();
  registerVisaActionHandlers(fake.app, deps);
  expect(fake.action).toHaveBeenCalledTimes(1);
  const dispatch = argAt<ActionDispatch>(fake.action, 0, 1);
  return { fake, dispatch };
};

describe('registerVisaActionHandlers', () => {
  it('verifies the row and posts a thread reply on visa:verify', async () => {
    const { db } = freshTempDb();
    insertVisaRule(db, ruleInput());
    const now = new Date('2026-05-18T15:00:00.000Z');
    const { fake, dispatch } = dispatchFor({ db, logger: silent(), now: () => now });

    const ack = vi.fn(async () => undefined);
    await dispatch({
      ack,
      body: {
        user: { id: 'U42' },
        channel: { id: 'C1' },
        message: { ts: 'card-ts' },
        actions: [{ action_id: VISA_ACTIONS.verify, value: JSON.stringify({ p: 'UA', d: 'TR' }) }],
      },
    });

    expect(ack).toHaveBeenCalledTimes(1);
    const row = getVisaRule(db, 'UA', 'TR');
    expect(row?.verified_by_human).toBe(1);
    expect(row?.source).toBe('manual:U42');
    expect(row?.last_verified_at).toBe('2026-05-18T15:00:00.000Z');
    expect(fake.post).toHaveBeenCalledTimes(1);
    const args = fake.post.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(args.channel).toBe('C1');
    expect(args.thread_ts).toBe('card-ts');
    expect(String(args.text)).toContain('Verified');
  });

  it('logs and posts review-needed reply on visa:wrong without DB change', async () => {
    const { db } = freshTempDb();
    insertVisaRule(db, ruleInput());
    const { fake, dispatch } = dispatchFor({ db, logger: silent(), now: () => new Date() });
    const ack = vi.fn(async () => undefined);
    await dispatch({
      ack,
      body: {
        user: { id: 'U7' },
        channel: { id: 'C1' },
        message: { ts: 'card-ts' },
        actions: [{ action_id: VISA_ACTIONS.wrong, value: JSON.stringify({ p: 'UA', d: 'TR' }) }],
      },
    });
    const row = getVisaRule(db, 'UA', 'TR');
    expect(row?.verified_by_human).toBe(0);
    expect(row?.source).toBe('wikipedia');
    const args = fake.post.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(String(args.text)).toContain('review');
    expect(String(args.text)).toContain('U7');
  });

  it('ignores unparseable payloads', async () => {
    const { db } = freshTempDb();
    insertVisaRule(db, ruleInput());
    const { fake, dispatch } = dispatchFor({ db, logger: silent(), now: () => new Date() });
    const ack = vi.fn(async () => undefined);
    await dispatch({ ack, body: {} });
    await dispatch({
      ack,
      body: {
        user: { id: 'U1' },
        channel: { id: 'C1' },
        message: { ts: 't1' },
        actions: [{ action_id: VISA_ACTIONS.verify, value: 'not-json' }],
      },
    });
    expect(fake.post).not.toHaveBeenCalled();
    const row = getVisaRule(db, 'UA', 'TR');
    expect(row?.verified_by_human).toBe(0);
  });

  it('does not propagate when markVisaRuleVerified throws — posts failure reply', async () => {
    const { db } = freshTempDb();
    const { fake, dispatch } = dispatchFor({ db, logger: silent(), now: () => new Date() });
    const ack = vi.fn(async () => undefined);
    await expect(
      dispatch({
        ack,
        body: {
          user: { id: 'U1' },
          channel: { id: 'C1' },
          message: { ts: 't1' },
          actions: [{ action_id: VISA_ACTIONS.verify, value: JSON.stringify({ p: 'UA', d: 'TR' }) }],
        },
      }),
    ).resolves.toBeUndefined();
    const args = fake.post.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(String(args.text)).toMatch(/Failed|not found/i);
  });

  it('only registers a single regex action listener', () => {
    const { db } = freshTempDb();
    const { fake } = dispatchFor({ db, logger: silent(), now: () => new Date() });
    const pattern = fake.action.mock.calls[0]?.[0];
    expect(pattern).toBeInstanceOf(RegExp);
    expect((pattern as RegExp).test('visa:verify')).toBe(true);
    expect((pattern as RegExp).test('visa:wrong')).toBe(true);
    expect((pattern as RegExp).test('booking:confirm')).toBe(false);
  });
});
