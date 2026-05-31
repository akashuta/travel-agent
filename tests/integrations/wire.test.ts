import { describe, expect, it, vi } from 'vitest';
import pino from 'pino';

const { receiptCreate } = vi.hoisted(() => ({ receiptCreate: vi.fn() }));

vi.mock('../../src/integrations/llm.js', async () => {
  const actual = await vi.importActual<typeof import('../../src/integrations/llm.js')>(
    '../../src/integrations/llm.js',
  );
  return {
    ...actual,
    buildReceiptLlmClient: () =>
      ({ messages: { create: receiptCreate } }) as unknown as ReturnType<
        typeof actual.buildReceiptLlmClient
      >,
  };
});

import type { Logger } from '../../src/utils/logger.js';
import type { SlackApp } from '../../src/integrations/slack.js';
import type { SlackBlock } from '../../src/integrations/slack-blocks.js';
import type { DuffelClient } from '../../src/integrations/duffel.js';
import type { SheetsClient } from '../../src/integrations/sheets.js';
import type { GmailClient } from '../../src/integrations/gmail.js';
import type { VisaChecker } from '../../src/integrations/sherpa.js';
import type { LlmClients } from '../../src/integrations/llm.js';
import type { Env } from '../../src/config/env.js';
import type { Queues } from '../../src/jobs/types.js';
import { QUEUE, ALL_MAIN_QUEUES } from '../../src/jobs/queue-names.js';
import { buildPorts, type BuildPortsDeps } from '../../src/integrations/wire.js';

const fakeEnv = (): Env =>
  ({ ANTHROPIC_API_KEY: 'sk-test' }) as unknown as Env;

const silent = (): Logger =>
  pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

const buildSlackApp = (
  init: { usersInfo?: ReturnType<typeof vi.fn> } = {},
): { app: SlackApp; open: ReturnType<typeof vi.fn>; post: ReturnType<typeof vi.fn>; usersInfo: ReturnType<typeof vi.fn> } => {
  const open = vi.fn(async (p: { users: string }) => ({ channel: { id: `D${p.users}` } }));
  const post = vi.fn(async () => ({ ts: 't1' }));
  const usersInfo = init.usersInfo ?? vi.fn(async () => ({ user: undefined }));
  const app = {
    client: { conversations: { open }, chat: { postMessage: post }, users: { info: usersInfo } },
  } as unknown as SlackApp;
  return { app, open, post, usersInfo };
};

const buildFakeJob = (id: string): { id: string; remove: ReturnType<typeof vi.fn> } =>
  ({ id, remove: vi.fn(async () => undefined) });

const buildQueueStub = (jobs: readonly { id: string; remove: ReturnType<typeof vi.fn> }[]) => ({
  add: vi.fn(async () => undefined),
  getJobs: vi.fn(async () => jobs),
});

const buildDeps = (overrides: Partial<BuildPortsDeps> = {}): BuildPortsDeps => {
  const logger = silent();
  const { app } = buildSlackApp();
  const queues = Object.fromEntries(
    ALL_MAIN_QUEUES.map((name) => [name, buildQueueStub([])]),
  );
  const fullQueues = { ...queues, [QUEUE.deadLetter]: buildQueueStub([]) };
  return {
    slack: { app, logger, coordinatorChannelId: 'C-COORD' },
    duffel: { searchFlights: vi.fn() } as unknown as DuffelClient,
    sheets: {
      updateRow: vi.fn(async () => undefined),
      clearTrigger: vi.fn(async () => undefined),
      appendAuditLog: vi.fn(async () => undefined),
    } as unknown as SheetsClient,
    gmail: { sendConfirmation: vi.fn() } as unknown as GmailClient,
    sherpa: { checkVisa: vi.fn() } as unknown as VisaChecker,
    queues: fullQueues as unknown as Queues,
    llm: {} as unknown as LlmClients,
    env: fakeEnv(),
    logger,
    ...overrides,
  };
};

describe('buildPorts', () => {
  it('returns an object with all 7 ports populated', () => {
    const ports = buildPorts(buildDeps());
    expect(Object.keys(ports).sort()).toEqual(
      ['duffel', 'gmail', 'jobs', 'llm', 'sheets', 'sherpa', 'slack'],
    );
  });

  it('sendEmployeeDm opens a DM then posts blocks in order', async () => {
    const { app, open, post } = buildSlackApp();
    const deps = buildDeps({
      slack: { app, logger: silent(), coordinatorChannelId: 'C-COORD' },
    });
    const ports = buildPorts(deps);
    const blocks: readonly SlackBlock[] = [{ type: 'section' }];
    await ports.slack.sendEmployeeDm('U123', blocks, 'fallback');
    expect(open).toHaveBeenCalledWith({ users: 'U123' });
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0]?.[0]).toMatchObject({
      channel: 'DU123',
      text: 'fallback',
      blocks,
    });
    expect(open.mock.invocationCallOrder[0]).toBeLessThan(post.mock.invocationCallOrder[0] ?? 0);
  });

  it('getUserProfile reads real_name + profile.display_name + profile.title', async () => {
    const usersInfo = vi.fn(async () => ({
      user: { real_name: 'Ada Lovelace', profile: { display_name: 'ada', title: 'Engineer' } },
    }));
    const { app } = buildSlackApp({ usersInfo });
    const ports = buildPorts(
      buildDeps({ slack: { app, logger: silent(), coordinatorChannelId: 'C-COORD' } }),
    );
    await expect(ports.slack.getUserProfile('U7')).resolves.toEqual({
      realName: 'Ada Lovelace',
      displayName: 'ada',
      title: 'Engineer',
    });
    expect(usersInfo).toHaveBeenCalledWith({ user: 'U7' });
  });

  it('getUserProfile returns an all-null profile when users.info throws', async () => {
    const usersInfo = vi.fn(async () => {
      throw new Error('slack down');
    });
    const { app } = buildSlackApp({ usersInfo });
    const ports = buildPorts(
      buildDeps({ slack: { app, logger: silent(), coordinatorChannelId: 'C-COORD' } }),
    );
    await expect(ports.slack.getUserProfile('U7')).resolves.toEqual({
      realName: null,
      displayName: null,
      title: null,
    });
  });

  it('sendCoordinatorDm posts to the configured coordinator channel without openDm', async () => {
    const { app, open, post } = buildSlackApp();
    const deps = buildDeps({
      slack: { app, logger: silent(), coordinatorChannelId: 'C-COORD' },
    });
    const ports = buildPorts(deps);
    await ports.slack.sendCoordinatorDm([{ type: 'section' }], 'hi');
    expect(open).not.toHaveBeenCalled();
    expect(post.mock.calls[0]?.[0]).toMatchObject({ channel: 'C-COORD', text: 'hi' });
  });

  it('sheets.clearTrigger forwards to the underlying SheetsClient', async () => {
    const clearTrigger = vi.fn(async () => undefined);
    const sheets = {
      updateRow: vi.fn(),
      clearTrigger,
      appendAuditLog: vi.fn(),
    } as unknown as SheetsClient;
    const ports = buildPorts(buildDeps({ sheets }));
    await ports.sheets.clearTrigger(42);
    expect(clearTrigger).toHaveBeenCalledWith(42);
  });

  it('jobs.schedule calls Queue.add with the jobId + delay', async () => {
    const target = buildQueueStub([]);
    const queues = Object.fromEntries(
      ALL_MAIN_QUEUES.map((name) => [name, buildQueueStub([])]),
    );
    const fullQueues = { ...queues, [QUEUE.employeeReminder]: target, [QUEUE.deadLetter]: buildQueueStub([]) };
    const ports = buildPorts(buildDeps({ queues: fullQueues as unknown as Queues }));
    await ports.jobs.schedule(QUEUE.employeeReminder, 'job-1', 1500, {
      bookingId: 'b1',
      enqueuedAt: 1,
    });
    expect(target.add).toHaveBeenCalledWith(
      QUEUE.employeeReminder,
      { bookingId: 'b1', enqueuedAt: 1 },
      { jobId: 'job-1', delay: 1500 },
    );
  });

  it('jobs.cancelByPrefix removes only jobs whose jobId starts with the prefix', async () => {
    const match = buildFakeJob('confirm-b123-tick');
    const miss = buildFakeJob('other-b999');
    const target = buildQueueStub([match, miss]);
    const queues = Object.fromEntries(
      ALL_MAIN_QUEUES.map((name) => [name, buildQueueStub([])]),
    );
    const fullQueues = { ...queues, [QUEUE.coordinatorTimeout]: target, [QUEUE.deadLetter]: buildQueueStub([]) };
    const ports = buildPorts(buildDeps({ queues: fullQueues as unknown as Queues }));
    await ports.jobs.cancelByPrefix('confirm:b123');
    ALL_MAIN_QUEUES.forEach((name) => {
      const queue = fullQueues[name] as ReturnType<typeof buildQueueStub>;
      expect(queue.getJobs).toHaveBeenCalledWith(['delayed', 'waiting', 'active']);
    });
    expect(match.remove).toHaveBeenCalledTimes(1);
    expect(miss.remove).not.toHaveBeenCalled();
  });

  it('llm.extractReceipt delegates to buildExtractReceipt (mocked receipt client)', async () => {
    receiptCreate.mockResolvedValueOnce({
      content: [
        {
          type: 'tool_use',
          name: 'receipt_data',
          input: {
            amountUsd: 320.45,
            currency: 'USD',
            vendor: 'Iberia',
            capturedAt: '2026-06-01T12:00:00.000Z',
          },
        },
      ],
    });
    const ports = buildPorts(buildDeps());
    await expect(
      ports.llm.extractReceipt({ kind: 'text', text: 'TOTAL USD 320.45' }),
    ).resolves.toEqual({
      amountUsd: 320.45,
      currency: 'USD',
      vendor: 'Iberia',
      capturedAt: '2026-06-01T12:00:00.000Z',
    });
    expect(receiptCreate).toHaveBeenCalledTimes(1);
  });

  it('llm.parseOptionChoice delegates to buildParseOptionChoice (real Anthropic call)', async () => {
    const create = vi.fn(async () => ({
      content: [
        {
          type: 'tool_use',
          name: 'option_choice',
          input: { kind: 'option', optionId: 'opt-A' },
        },
      ],
    }));
    const anthropic = { messages: { create } } as unknown as LlmClients['anthropic'];
    const llmClients = { anthropic, chatAnthropic: {} } as unknown as LlmClients;
    const ports = buildPorts(buildDeps({ llm: llmClients }));
    await expect(
      ports.llm.parseOptionChoice('pick option A', [
        { id: 'opt-A', carrier: 'LH', summary: 'JFK-FRA' },
      ]),
    ).resolves.toEqual({ kind: 'option', optionId: 'opt-A' });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('llm.generateRecommendation short-circuits to "" when summaries are empty', async () => {
    const create = vi.fn();
    const anthropic = { messages: { create } } as unknown as LlmClients['anthropic'];
    const llmClients = { anthropic, chatAnthropic: {} } as unknown as LlmClients;
    const ports = buildPorts(buildDeps({ llm: llmClients }));
    await expect(ports.llm.generateRecommendation([])).resolves.toBe('');
    expect(create).not.toHaveBeenCalled();
  });

  it('llm.parseConfirmationIntent delegates to buildParseConfirmationIntent (real Anthropic call)', async () => {
    const create = vi.fn(async () => ({
      content: [
        {
          type: 'tool_use',
          name: 'confirmation_intent',
          input: { kind: 'confirm' },
        },
      ],
    }));
    const anthropic = { messages: { create } } as unknown as LlmClients['anthropic'];
    const llmClients = { anthropic, chatAnthropic: {} } as unknown as LlmClients;
    const ports = buildPorts(buildDeps({ llm: llmClients }));
    await expect(ports.llm.parseConfirmationIntent('yes please')).resolves.toEqual({
      kind: 'confirm',
    });
    expect(create).toHaveBeenCalledTimes(1);
  });
});
