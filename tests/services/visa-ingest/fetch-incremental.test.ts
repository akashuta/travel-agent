import { describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import { fetchPassportTable } from '../../../src/services/visa-ingest/fetch.js';

const logger = pino({ level: 'silent' });
const TABLE = '<table class="wikitable"><tr><th>Country</th><th>Visa</th></tr><tr><td>Germany</td><td>Visa not required</td></tr></table>';

const res = (status: number, body: string, etag?: string): Response =>
  ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
    headers: { get: (k: string) => (k.toLowerCase() === 'etag' && etag ? etag : null) },
  }) as unknown as Response;

describe('fetchPassportTable incremental', () => {
  it('returns notModified on 304 and sends If-None-Match', async () => {
    const fetchImpl = vi.fn(async () => res(304, '')) as unknown as typeof fetch;
    const out = await fetchPassportTable({ fetchImpl, logger, sleepMs: 0, userAgent: 'ua' }, 'DE', 'German', 'etag-1');
    expect(out.notModified).toBe(true);
    expect(out.rows).toEqual([]);
    const call = (fetchImpl as unknown as { mock: { calls: [string, { headers: Record<string, string> }][] } }).mock.calls[0];
    expect(call[1].headers['If-None-Match']).toBe('etag-1');
  });

  it('returns rows + stable content hash + etag on 200', async () => {
    const fetchImpl = vi.fn(async () => res(200, TABLE, 'etag-2')) as unknown as typeof fetch;
    const a = await fetchPassportTable({ fetchImpl, logger, sleepMs: 0, userAgent: 'ua' }, 'DE', 'German', null);
    const b = await fetchPassportTable({ fetchImpl, logger, sleepMs: 0, userAgent: 'ua' }, 'DE', 'German', null);
    expect(a.notModified).toBe(false);
    expect(a.rows.length).toBeGreaterThan(0);
    expect(a.etag).toBe('etag-2');
    expect(a.contentHash).toBe(b.contentHash);
    expect(a.contentHash).not.toBeNull();
  });

  it('tolerates a Response without a headers object (etag null)', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200, text: async () => TABLE }) as unknown as Response) as unknown as typeof fetch;
    const out = await fetchPassportTable({ fetchImpl, logger, sleepMs: 0, userAgent: 'ua' }, 'DE', 'German', null);
    expect(out.etag).toBeNull();
    expect(out.notModified).toBe(false);
  });

  it('throws on non-304 error status', async () => {
    const fetchImpl = vi.fn(async () => res(404, '')) as unknown as typeof fetch;
    await expect(fetchPassportTable({ fetchImpl, logger, sleepMs: 0, userAgent: 'ua' }, 'DE', 'German', null)).rejects.toThrow(/404/);
  });
});
