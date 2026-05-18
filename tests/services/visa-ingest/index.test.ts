import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type Anthropic from '@anthropic-ai/sdk';
import { runIngestion } from '../../../src/services/visa-ingest/index.js';
import { freshTempDb as fresh } from '../../db/helpers.js';
import type { Logger } from '../../../src/utils/logger.js';
import type { NormalizedRow } from '../../../src/services/visa-ingest/types.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(HERE, '../../_fixtures/visa-wikipedia');

const UA_HTML = readFileSync(join(FIXTURES, 'UA.html'), 'utf8');
const UA_URL = 'https://en.wikipedia.org/wiki/Visa_requirements_for_Ukrainian_citizens';

const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'tba33-idx-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

const fakeLogger = () => {
  const calls: { msg: string; obj: Record<string, unknown> }[] = [];
  const logger = {
    info: (obj: Record<string, unknown>, msg: string) => {
      calls.push({ msg, obj });
    },
    warn: () => {},
    debug: () => {},
    error: () => {},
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

const normRow = (
  destination: string,
  overrides: Partial<NormalizedRow> = {},
): NormalizedRow => ({
  passportCountry: 'UA',
  destinationCountry: destination,
  requirement: 'visa_free',
  maxStayDays: 90,
  passportValidityMonths: null,
  returnTicketRequired: false,
  onwardTravelRequired: false,
  notes: null,
  sourceUrl: UA_URL,
  ...overrides,
});

const PER_DEST: Record<string, NormalizedRow | 'fail'> = {
  Turkey: normRow('TR'),
  Germany: normRow('DE'),
  Poland: normRow('PL'),
  Israel: normRow('IL'),
  Georgia: normRow('GE'),
  'United States': normRow('US', { requirement: 'visa_required', maxStayDays: null }),
  Egypt: normRow('EG', { requirement: 'visa_on_arrival', maxStayDays: 30 }),
  India: normRow('IN', { requirement: 'e_visa', maxStayDays: 60 }),
  Russia: 'fail',
  France: normRow('FR'),
  Spain: normRow('ES'),
  Brazil: normRow('BR'),
};

const stubLlmClient = () => {
  const create = vi.fn(async (req: Record<string, unknown>) => {
    const userContent = ((req.messages as { content: string }[])[0]?.content ?? '') as string;
    const match = userContent.match(/<destination_name><!\[CDATA\[([^\]]+)\]\]>/);
    const name = match?.[1] ?? '';
    const planned = PER_DEST[name];
    if (planned === 'fail') {
      return toolUseResponse({ ...normRow('??'), destinationCountry: '??' });
    }
    return toolUseResponse(planned ?? normRow('XX'));
  });
  return { client: { messages: { create } } as never, create };
};

const fakeFetch = (html: string): typeof fetch =>
  vi.fn(async () => ({ ok: true, status: 200, text: async () => html }) as unknown as Response) as unknown as typeof fetch;

describe('runIngestion (end-to-end)', () => {
  it('processes a passport: writes ok rows, quarantines failures, logs one summary', async () => {
    const { db } = fresh();
    const { logger, calls } = fakeLogger();
    const { client } = stubLlmClient();
    const quarantineDir = tempDir();
    const counts = await runIngestion(
      {
        db,
        logger,
        now: () => new Date('2026-05-18T12:00:00.000Z'),
        fetchImpl: fakeFetch(UA_HTML),
        llmClient: client,
        userAgent: 'test/1.0',
        sleepMs: 0,
        quarantineDir,
      },
      {
        runId: 'run-1',
        passports: [{ iso2: 'UA', demonym: 'Ukrainian' }],
      },
    );
    expect(counts.passportsProcessed).toBe(1);
    expect(counts.rowsInserted).toBeGreaterThanOrEqual(10);
    expect(counts.rowsQuarantined).toBeGreaterThanOrEqual(1);
    const rowCount = db.prepare('SELECT count(*) AS n FROM visa_rules').get() as { n: number };
    expect(rowCount.n).toBe(counts.rowsInserted);
    const jsonl = readdirSync(quarantineDir).filter((f) => f.endsWith('.jsonl'));
    expect(jsonl).toContain('visa-rules-run-1.jsonl');
    const lines = readFileSync(join(quarantineDir, 'visa-rules-run-1.jsonl'), 'utf8').trim().split('\n');
    expect(lines.length).toBe(counts.rowsQuarantined);
    const summary = calls.filter((c) => c.obj.event === 'visa_ingest.run');
    expect(summary).toHaveLength(1);
    expect(summary[0]?.obj.runId).toBe('run-1');
    expect(summary[0]?.obj.rowsInserted).toBe(counts.rowsInserted);
    expect(summary[0]?.obj.rowsQuarantined).toBe(counts.rowsQuarantined);
    expect(summary[0]?.obj.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('respects sleepMs: 3 passports × sleepMs=40 takes >= 120 ms', async () => {
    const { db } = fresh();
    const { logger } = fakeLogger();
    const { client } = stubLlmClient();
    const start = Date.now();
    await runIngestion(
      {
        db,
        logger,
        now: () => new Date(),
        fetchImpl: fakeFetch('<html></html>'),
        llmClient: client,
        userAgent: 'ua',
        sleepMs: 40,
        quarantineDir: tempDir(),
      },
      {
        runId: 'rate-1',
        passports: [
          { iso2: 'UA', demonym: 'Ukrainian' },
          { iso2: 'DE', demonym: 'German' },
          { iso2: 'US', demonym: 'United_States' },
        ],
      },
    );
    expect(Date.now() - start).toBeGreaterThanOrEqual(115);
  });

  it('exits cleanly with zero counts when passports list is empty', async () => {
    const { db } = fresh();
    const { logger, calls } = fakeLogger();
    const { client } = stubLlmClient();
    const counts = await runIngestion(
      {
        db,
        logger,
        now: () => new Date(),
        fetchImpl: fakeFetch(UA_HTML),
        llmClient: client,
        userAgent: 'ua',
        sleepMs: 0,
        quarantineDir: tempDir(),
      },
      { runId: 'empty', passports: [] },
    );
    expect(counts).toMatchObject({
      passportsProcessed: 0,
      rowsInserted: 0,
      rowsChanged: 0,
      rowsUnchanged: 0,
      rowsSkippedHumanVerified: 0,
      rowsQuarantined: 0,
    });
    expect(calls.filter((c) => c.obj.event === 'visa_ingest.run')).toHaveLength(1);
  });
});
