import { describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import { runIngestion } from '../../../src/services/visa-ingest/index.js';
import { getIngestPage } from '../../../src/db/visa-ingest-pages.js';
import { freshTempDb as fresh } from '../../db/helpers.js';
import type { NormalizedRow } from '../../../src/services/visa-ingest/types.js';

const logger = pino({ level: 'silent' });
const TABLE = '<table class="wikitable"><tr><th>Country</th><th>Visa</th></tr><tr><td>Germany</td><td>Visa not required</td></tr></table>';

const okRes = (body: string, etag: string | null): Response =>
  ({ ok: true, status: 200, text: async () => body, headers: { get: (k: string) => (k.toLowerCase() === 'etag' ? etag : null) } }) as unknown as Response;
const notModifiedRes = (): Response =>
  ({ ok: false, status: 304, text: async () => '', headers: { get: () => null } }) as unknown as Response;

const normRow = (): NormalizedRow => ({
  passportCountry: 'DE', destinationCountry: 'DE', requirement: 'visa_free',
  maxStayDays: 90, passportValidityMonths: null, returnTicketRequired: false,
  onwardTravelRequired: false, notes: null, sourceUrl: 'https://en.wikipedia.org/wiki/Visa_requirements_for_German_citizens',
});
const toolUse = (input: unknown) =>
  ({ id: 'm', type: 'message', role: 'assistant', model: 'x', stop_reason: 'tool_use', stop_sequence: null, usage: {}, content: [{ type: 'tool_use', id: 't', name: 'visa_rule', input }] }) as never;
const stubLlm = () => {
  const create = vi.fn(async () => toolUse(normRow()));
  return { messages: { create } } as never;
};
const deps = (db: import('../../../src/db/connection.js').SqliteDatabase, fetchImpl: typeof fetch) =>
  ({ db, logger, now: () => new Date('2026-05-31T00:00:00.000Z'), fetchImpl, llmClient: stubLlm(), userAgent: 'ua', sleepMs: 0, quarantineDir: undefined, llmModel: 'claude-haiku-4-5' });

describe('runIngestion incremental + resilience', () => {
  it('skips a passport whose page content hash is unchanged (no LLM call, last_verified_at bumped)', async () => {
    const { db } = fresh();
    const stub = stubLlm();
    const fetchImpl = vi.fn(async () => okRes(TABLE, 'e1')) as unknown as typeof fetch;
    const d = { db, logger, now: () => new Date('2026-05-31T00:00:00.000Z'), fetchImpl, llmClient: stub, userAgent: 'ua', sleepMs: 0, llmModel: 'claude-haiku-4-5' };
    const first = await runIngestion(d, { runId: 'r1', passports: [{ iso2: 'DE', demonym: 'German' }] });
    expect(first.rowsInserted).toBe(1);
    expect(getIngestPage(db, 'DE')?.content_hash).toBeTruthy();
    const callsAfterFirst = (stub as unknown as { messages: { create: { mock: { calls: unknown[] } } } }).messages.create.mock.calls.length;
    const second = await runIngestion({ ...d, now: () => new Date('2026-06-01T00:00:00.000Z') }, { runId: 'r2', passports: [{ iso2: 'DE', demonym: 'German' }] });
    expect(second.pagesSkipped).toBe(1);
    expect(second.rowsInserted).toBe(0);
    const callsAfterSecond = (stub as unknown as { messages: { create: { mock: { calls: unknown[] } } } }).messages.create.mock.calls.length;
    expect(callsAfterSecond).toBe(callsAfterFirst);
    const bumped = db.prepare(`SELECT last_verified_at FROM visa_rules WHERE passport_country='DE' AND destination_country='DE'`).get() as { last_verified_at: string };
    expect(bumped.last_verified_at).toBe('2026-06-01T00:00:00.000Z');
  });

  it('skips on 304', async () => {
    const { db } = fresh();
    const fetchImpl = vi.fn(async () => notModifiedRes()) as unknown as typeof fetch;
    db.prepare(`INSERT INTO visa_ingest_pages (passport_iso2, source_url, etag, content_hash, last_run_at) VALUES ('DE','u','e1','h1','t0')`).run();
    const counts = await runIngestion(deps(db, fetchImpl), { runId: 'r', passports: [{ iso2: 'DE', demonym: 'German' }] });
    expect(counts.pagesSkipped).toBe(1);
  });

  it('records a passport with zero extracted rows', async () => {
    const { db } = fresh();
    const fetchImpl = vi.fn(async () => okRes('<html>no table</html>', 'e1')) as unknown as typeof fetch;
    const counts = await runIngestion(deps(db, fetchImpl), { runId: 'r', passports: [{ iso2: 'DE', demonym: 'German' }] });
    expect(counts.zeroRowPassports).toContain('DE');
  });

  it('is resilient: one passport fetch failure does not abort the run', async () => {
    const { db } = fresh();
    const fetchImpl = vi.fn(async (url: string) =>
      String(url).includes('German') ? ({ ok: false, status: 500, text: async () => '', headers: { get: () => null } } as unknown as Response) : okRes(TABLE, 'e1'),
    ) as unknown as typeof fetch;
    const counts = await runIngestion(deps(db, fetchImpl), {
      runId: 'r',
      passports: [{ iso2: 'DE', demonym: 'German' }, { iso2: 'US', demonym: 'American' }],
    });
    expect(counts.failedPassports).toContain('DE');
    expect(counts.passportsProcessed).toBe(2);
  });
});
