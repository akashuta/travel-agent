import { describe, expect, it, vi } from 'vitest';
import { fetchPassportTable } from '../../../src/services/visa-ingest/fetch.js';
import type { Logger } from '../../../src/utils/logger.js';

const noopLogger = { warn: () => {}, info: () => {}, debug: () => {} } as unknown as Logger;

const responseOf = (body: string, ok = true, status = 200): Response =>
  ({
    ok,
    status,
    text: async () => body,
  }) as unknown as Response;

const SMALL_TABLE = `
<html><body>
<table class="wikitable sortable">
<tr><th>Country</th><th>Visa requirement</th><th>Allowed stay</th></tr>
<tr><td><a href="/wiki/Turkey">Turkey</a></td><td>Visa not required</td><td>90 days</td></tr>
<tr><td><a href="/wiki/Germany">Germany</a></td><td>Freedom of movement</td><td>Unlimited</td></tr>
</table>
</body></html>
`;

describe('fetchPassportTable', () => {
  it('fetches the slug URL and returns extracted rows', async () => {
    const fetchImpl = vi.fn(async () => responseOf(SMALL_TABLE));
    const out = await fetchPassportTable(
      { fetchImpl: fetchImpl as unknown as typeof fetch, logger: noopLogger, sleepMs: 0, userAgent: 'tba-test/1.0' },
      'UA',
      'Ukrainian',
    );
    expect(out.rows.length).toBeGreaterThan(0);
    expect(out.sourceUrl).toBe(
      'https://en.wikipedia.org/wiki/Visa_requirements_for_Ukrainian_citizens',
    );
    expect(fetchImpl).toHaveBeenCalledOnce();
    const opts = fetchImpl.mock.calls[0]?.[1] as { headers: Record<string, string> };
    expect(opts.headers['User-Agent']).toBe('tba-test/1.0');
  });

  it('throws on non-ok response', async () => {
    const fetchImpl = vi.fn(async () => responseOf('boom', false, 503));
    await expect(
      fetchPassportTable(
        { fetchImpl: fetchImpl as unknown as typeof fetch, logger: noopLogger, sleepMs: 0, userAgent: 'ua' },
        'UA',
        'Ukrainian',
      ),
    ).rejects.toThrow(/503/);
  });

  it('returns empty rows when the page has no wikitable', async () => {
    const fetchImpl = vi.fn(async () => responseOf('<html><body><p>no</p></body></html>'));
    const out = await fetchPassportTable(
      { fetchImpl: fetchImpl as unknown as typeof fetch, logger: noopLogger, sleepMs: 0, userAgent: 'ua' },
      'XX',
      'Imaginary',
    );
    expect(out.rows).toEqual([]);
  });

  it('rate-limits with sleepMs after the fetch', async () => {
    const fetchImpl = vi.fn(async () => responseOf(SMALL_TABLE));
    const start = Date.now();
    await fetchPassportTable(
      { fetchImpl: fetchImpl as unknown as typeof fetch, logger: noopLogger, sleepMs: 80, userAgent: 'ua' },
      'UA',
      'Ukrainian',
    );
    expect(Date.now() - start).toBeGreaterThanOrEqual(75);
  });
});
