import { describe, expect, it, vi } from 'vitest';
import { notifyDiff } from '../../../src/cli/visa-refresh/notify.js';
import type { RefreshReport } from '../../../src/cli/visa-refresh/format.js';
import type { Logger } from '../../../src/utils/logger.js';

const emptyReport = (): RefreshReport => ({
  runId: 'refresh-x',
  mode: 'dry-run',
  visa: { added: [], changed: [], removed: [] },
  transit: { added: [], changed: [], removed: [] },
  totals: {
    rowsInserted: 0,
    rowsChanged: 0,
    rowsUnchanged: 0,
    rowsSkippedHumanVerified: 0,
    rowsQuarantined: 0,
    pagesSkipped: 0,
    zeroRowPassports: [],
    failedPassports: [],
    durationMs: 0,
  },
});

const fakeLogger = () => {
  const warn = vi.fn();
  const info = vi.fn();
  const error = vi.fn();
  const logger = { warn, info, error, debug: vi.fn() } as unknown as Logger;
  return { logger, warn, info, error };
};

describe('notifyDiff', () => {
  it('skips and warns when channel is missing', async () => {
    const post = vi.fn();
    const { logger, warn } = fakeLogger();
    await notifyDiff(
      { post, channel: undefined, logger },
      emptyReport(),
    );
    expect(post).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
  });

  it('posts to the configured channel', async () => {
    const post = vi.fn(async () => ({ channel: 'C1', ts: '1' }));
    const { logger } = fakeLogger();
    await notifyDiff({ post, channel: 'C1', logger }, emptyReport());
    expect(post).toHaveBeenCalledTimes(1);
    const [channel, blocks, fallback] = post.mock.calls[0] as [string, unknown[], string];
    expect(channel).toBe('C1');
    expect(Array.isArray(blocks)).toBe(true);
    expect(blocks.length).toBeGreaterThan(0);
    expect(fallback).toContain('refresh-x');
  });

  it('swallows post failures and logs', async () => {
    const post = vi.fn(async () => {
      throw new Error('slack down');
    });
    const { logger, warn } = fakeLogger();
    await expect(
      notifyDiff({ post, channel: 'C1', logger }, emptyReport()),
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
  });
});
