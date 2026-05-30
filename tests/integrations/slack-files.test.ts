import { describe, expect, it, vi } from 'vitest';
import { buildSlackFiles } from '../../src/integrations/slack-files.js';

describe('buildSlackFiles.download', () => {
  it('fetches with the bot token and returns base64 + mimeType + bytes', async () => {
    const bytes = new Uint8Array([104, 105]); // "hi"
    const fetchFn = vi.fn(async () => ({
      ok: true,
      headers: { get: (h: string) => (h.toLowerCase() === 'content-type' ? 'image/png' : null) },
      arrayBuffer: async () => bytes.buffer,
    })) as unknown as typeof fetch;
    const files = buildSlackFiles('xoxb-test', fetchFn);

    const out = await files.download('https://files.slack.com/r.png');

    expect(out).toEqual({ data: Buffer.from(bytes).toString('base64'), mimeType: 'image/png', bytes: 2 });
    const [, init] = (fetchFn as unknown as { mock: { calls: [string, { headers: Record<string, string> }][] } }).mock.calls[0];
    expect(init.headers.Authorization).toBe('Bearer xoxb-test');
  });

  it('throws on a non-ok response', async () => {
    const fetchFn = vi.fn(async () => ({ ok: false, status: 403 })) as unknown as typeof fetch;
    const files = buildSlackFiles('xoxb-test', fetchFn);
    await expect(files.download('https://x')).rejects.toThrow(/403/);
  });
});
