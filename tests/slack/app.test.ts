import { describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import { resolveSlackApp, type SlackApp } from '../../src/slack/app.js';
import type { Env } from '../../src/config/env.js';

const logger = pino({ level: 'silent' });
const envWith = (skip: boolean): Env => ({ SKIP_SLACK: skip }) as unknown as Env;

describe('resolveSlackApp', () => {
  it('does not construct the Bolt app when SKIP_SLACK is true', async () => {
    const build = vi.fn();
    const handle = resolveSlackApp(envWith(true), logger, build);

    expect(build).not.toHaveBeenCalled();
    await expect(handle.start()).resolves.toBeUndefined();
    await expect(handle.stop()).resolves.toBeUndefined();
  });

  it('constructs the Bolt app exactly once when SKIP_SLACK is false', () => {
    const fakeApp = { start: vi.fn(), stop: vi.fn() } as unknown as SlackApp;
    const build = vi.fn(() => fakeApp);
    const handle = resolveSlackApp(envWith(false), logger, build);

    expect(build).toHaveBeenCalledTimes(1);
    expect(handle).toBe(fakeApp);
  });
});
