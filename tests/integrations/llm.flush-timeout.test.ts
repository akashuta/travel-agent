import { describe, expect, it } from 'vitest';
import { flushWithTimeout } from '../../src/integrations/llm.js';

describe('flushWithTimeout', () => {
  it('resolves promptly when the flush resolves', async () => {
    const start = Date.now();
    await flushWithTimeout(() => Promise.resolve('ok'), 1000);
    expect(Date.now() - start).toBeLessThan(400);
  });

  it('does not hang: resolves at the timeout when flush never settles', async () => {
    const start = Date.now();
    await flushWithTimeout(() => new Promise<void>(() => undefined), 60);
    const elapsed = Date.now() - start;
    expect(elapsed).toBeGreaterThanOrEqual(40);
    expect(elapsed).toBeLessThan(500);
  });

  it('swallows flush errors (best-effort)', async () => {
    await expect(flushWithTimeout(() => Promise.reject(new Error('boom')), 1000)).resolves.toBeUndefined();
    await expect(
      flushWithTimeout(() => {
        throw new Error('sync boom');
      }, 1000),
    ).resolves.toBeUndefined();
  });
});
