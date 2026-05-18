import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type Anthropic from '@anthropic-ai/sdk';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { runRefresh } from '../../../src/cli/visa-refresh.js';
import { freshTempDb as fresh } from '../../db/helpers.js';
import { getVisaRule, insertVisaRule } from '../../../src/db/visa-rules.js';
import type { Logger } from '../../../src/utils/logger.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const UA_FIXTURE = join(HERE, '../../_fixtures/visa-wikipedia/UA.html');
const UA_HTML = readFileSync(UA_FIXTURE, 'utf8');

const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'tba37-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

const fakeLogger = () => {
  const calls: { level: string; msg: string }[] = [];
  const make = (level: string) => (_obj: unknown, msg: string) => {
    calls.push({ level, msg: String(msg) });
  };
  const logger = {
    info: make('info'),
    warn: make('warn'),
    debug: make('debug'),
    error: make('error'),
  } as unknown as Logger;
  return { logger, calls };
};

const toolUseResponse = (input: unknown): Anthropic.Messages.Message =>
  ({
    id: 'm',
    type: 'message',
    role: 'assistant',
    model: 'claude-sonnet-4-6',
    stop_reason: 'tool_use',
    stop_sequence: null,
    usage: { input_tokens: 0, output_tokens: 0 } as unknown,
    content: [{ type: 'tool_use', id: 't', name: 'visa_rule', input }],
  }) as unknown as Anthropic.Messages.Message;

const PER_DEST: Record<string, Record<string, unknown> | 'fail'> = {
  Turkey: { destinationCountry: 'TR', requirement: 'visa_free', maxStayDays: 90 },
  Germany: { destinationCountry: 'DE', requirement: 'visa_free', maxStayDays: 90 },
  Poland: { destinationCountry: 'PL', requirement: 'visa_free', maxStayDays: 90 },
  Israel: { destinationCountry: 'IL', requirement: 'visa_free', maxStayDays: 90 },
  Georgia: { destinationCountry: 'GE', requirement: 'visa_free', maxStayDays: 365 },
  'United States': { destinationCountry: 'US', requirement: 'visa_required', maxStayDays: null },
  Egypt: { destinationCountry: 'EG', requirement: 'visa_on_arrival', maxStayDays: 30 },
  India: { destinationCountry: 'IN', requirement: 'e_visa', maxStayDays: 60 },
  Russia: 'fail',
  France: { destinationCountry: 'FR', requirement: 'visa_free', maxStayDays: 90 },
  Spain: { destinationCountry: 'ES', requirement: 'visa_free', maxStayDays: 90 },
  Brazil: { destinationCountry: 'BR', requirement: 'visa_free', maxStayDays: 90 },
};

const baseRow = (overrides: Record<string, unknown> = {}) => ({
  passportCountry: 'UA',
  destinationCountry: 'TR',
  requirement: 'visa_free',
  maxStayDays: 90,
  passportValidityMonths: null,
  returnTicketRequired: false,
  onwardTravelRequired: false,
  notes: null,
  sourceUrl: 'https://en.wikipedia.org/wiki/Visa_requirements_for_Ukrainian_citizens',
  ...overrides,
});

const stubLlmClient = () => {
  const create = vi.fn(async (req: Record<string, unknown>) => {
    const userContent = ((req.messages as { content: string }[])[0]?.content ?? '') as string;
    const match = userContent.match(/<destination_name><!\[CDATA\[([^\]]+)\]\]>/);
    const name = match?.[1] ?? '';
    const planned = PER_DEST[name];
    if (planned === 'fail') return toolUseResponse(baseRow({ destinationCountry: '??' }));
    return toolUseResponse(baseRow(planned ?? { destinationCountry: 'XX' }));
  });
  return { client: { messages: { create } } as never };
};

const fakeFetch = (html: string): typeof fetch =>
  vi.fn(async () => ({ ok: true, status: 200, text: async () => html }) as unknown as Response) as unknown as typeof fetch;

const ingestionDeps = (db: import('../../../src/db/connection.js').SqliteDatabase, logger: Logger) => ({
  fetchImpl: fakeFetch(UA_HTML),
  llmClient: stubLlmClient().client,
  userAgent: 'test/1.0',
  sleepMs: 0,
  quarantineDir: tempDir(),
  now: () => new Date('2026-05-18T12:00:00.000Z'),
  logger,
  db,
});

describe('runRefresh (end-to-end)', () => {
  it('dry-run: does not write to live; returns a diff with adds', async () => {
    const { db } = fresh();
    const { logger } = fakeLogger();
    const stdout = vi.fn();
    const before = db.prepare('SELECT count(*) AS n FROM visa_rules').get() as { n: number };
    const report = await runRefresh({
      live: db,
      apply: false,
      notify: false,
      passports: [{ iso2: 'UA', demonym: 'Ukrainian' }],
      runId: 'refresh-dry-1',
      ingestion: ingestionDeps(db, logger),
      stdout,
      notifyChannel: undefined,
      slackPost: vi.fn(),
      logger,
    });
    const after = db.prepare('SELECT count(*) AS n FROM visa_rules').get() as { n: number };
    expect(after.n).toBe(before.n);
    expect(report.mode).toBe('dry-run');
    expect(report.visa.added.length).toBeGreaterThan(0);
    expect(stdout).toHaveBeenCalled();
  });

  it('--apply: writes to live; second identical run is idempotent', async () => {
    const { db } = fresh();
    const { logger } = fakeLogger();
    const stdout = vi.fn();
    const passports = [{ iso2: 'UA', demonym: 'Ukrainian' }];
    const first = await runRefresh({
      live: db,
      apply: true,
      notify: false,
      passports,
      runId: 'refresh-apply-1',
      ingestion: ingestionDeps(db, logger),
      stdout,
      notifyChannel: undefined,
      slackPost: vi.fn(),
      logger,
    });
    expect(first.mode).toBe('apply');
    expect(first.visa.added.length).toBeGreaterThan(0);
    const second = await runRefresh({
      live: db,
      apply: true,
      notify: false,
      passports,
      runId: 'refresh-apply-2',
      ingestion: ingestionDeps(db, logger),
      stdout,
      notifyChannel: undefined,
      slackPost: vi.fn(),
      logger,
    });
    expect(second.visa.added).toEqual([]);
    expect(second.visa.changed).toEqual([]);
    expect(second.totals.rowsInserted).toBe(0);
    expect(second.totals.rowsChanged).toBe(0);
  });

  it('--apply: never overwrites a human-verified row', async () => {
    const { db } = fresh();
    const { logger } = fakeLogger();
    insertVisaRule(db, {
      passportCountry: 'UA',
      destinationCountry: 'TR',
      requirement: 'visa_required',
      maxStayDays: null,
      passportValidityMonths: 6,
      returnTicketRequired: false,
      onwardTravelRequired: false,
      source: 'manual:U1',
      sourceUrl: null,
      verifiedByHuman: true,
      lastVerifiedAt: '2026-05-01T00:00:00.000Z',
      notes: 'coordinator-set',
    });
    await runRefresh({
      live: db,
      apply: true,
      notify: false,
      passports: [{ iso2: 'UA', demonym: 'Ukrainian' }],
      runId: 'refresh-apply-hv',
      ingestion: ingestionDeps(db, logger),
      stdout: vi.fn(),
      notifyChannel: undefined,
      slackPost: vi.fn(),
      logger,
    });
    const fetched = getVisaRule(db, 'UA', 'TR');
    expect(fetched?.requirement).toBe('visa_required');
    expect(fetched?.source).toBe('manual:U1');
    expect(fetched?.last_verified_at).toBe('2026-05-01T00:00:00.000Z');
  });

  it('--notify: posts to configured channel', async () => {
    const { db } = fresh();
    const { logger } = fakeLogger();
    const slackPost = vi.fn(async () => ({ channel: 'C42', ts: '1' }));
    await runRefresh({
      live: db,
      apply: false,
      notify: true,
      passports: [{ iso2: 'UA', demonym: 'Ukrainian' }],
      runId: 'refresh-notify-1',
      ingestion: ingestionDeps(db, logger),
      stdout: vi.fn(),
      notifyChannel: 'C42',
      slackPost,
      logger,
    });
    expect(slackPost).toHaveBeenCalledTimes(1);
    const [channel] = slackPost.mock.calls[0] as [string, unknown[], string];
    expect(channel).toBe('C42');
  });

  it('--notify with no channel: logs a warning and skips', async () => {
    const { db } = fresh();
    const { logger, calls } = fakeLogger();
    const slackPost = vi.fn();
    await runRefresh({
      live: db,
      apply: false,
      notify: true,
      passports: [{ iso2: 'UA', demonym: 'Ukrainian' }],
      runId: 'refresh-notify-none',
      ingestion: ingestionDeps(db, logger),
      stdout: vi.fn(),
      notifyChannel: undefined,
      slackPost,
      logger,
    });
    expect(slackPost).not.toHaveBeenCalled();
    expect(calls.some((c) => c.level === 'warn')).toBe(true);
  });
});
