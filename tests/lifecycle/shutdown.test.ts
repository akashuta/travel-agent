import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerShutdown, runSteps, type ShutdownStep } from '../../src/lifecycle/shutdown.js';

const makeLogger = () => ({
  info: vi.fn<(...args: unknown[]) => void>(),
  error: vi.fn<(...args: unknown[]) => void>(),
});

const flush = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
};

describe('runSteps', () => {
  it('invokes steps in declared order', async () => {
    const first = vi.fn<() => Promise<void>>().mockResolvedValue();
    const second = vi.fn<() => Promise<void>>().mockResolvedValue();
    const third = vi.fn<() => Promise<void>>().mockResolvedValue();
    const steps: ShutdownStep[] = [
      { name: 'first', run: first },
      { name: 'second', run: second },
      { name: 'third', run: third },
    ];

    await runSteps(steps, makeLogger());

    const firstOrder = first.mock.invocationCallOrder[0] ?? 0;
    const secondOrder = second.mock.invocationCallOrder[0] ?? 0;
    const thirdOrder = third.mock.invocationCallOrder[0] ?? 0;
    expect(firstOrder).toBeLessThan(secondOrder);
    expect(secondOrder).toBeLessThan(thirdOrder);
  });

  it('runs all steps even if one fails and rejects with aggregated message naming failed step', async () => {
    const one = vi.fn<() => Promise<void>>().mockResolvedValue();
    const two = vi.fn<() => Promise<void>>().mockRejectedValue(new Error('boom-two'));
    const three = vi.fn<() => Promise<void>>().mockResolvedValue();
    const four = vi.fn<() => Promise<void>>().mockResolvedValue();
    const steps: ShutdownStep[] = [
      { name: 'one', run: one },
      { name: 'two', run: two },
      { name: 'three', run: three },
      { name: 'four', run: four },
    ];

    await expect(runSteps(steps, makeLogger())).rejects.toThrow(/two/);

    expect(one).toHaveBeenCalledOnce();
    expect(two).toHaveBeenCalledOnce();
    expect(three).toHaveBeenCalledOnce();
    expect(four).toHaveBeenCalledOnce();
  });
});

describe('registerShutdown', () => {
  const originalListeners = {
    SIGTERM: process.listeners('SIGTERM').slice(),
    SIGINT: process.listeners('SIGINT').slice(),
  };

  beforeEach(() => {
    process.removeAllListeners('SIGTERM');
    process.removeAllListeners('SIGINT');
  });

  afterEach(() => {
    process.removeAllListeners('SIGTERM');
    process.removeAllListeners('SIGINT');
    for (const l of originalListeners.SIGTERM) process.on('SIGTERM', l);
    for (const l of originalListeners.SIGINT) process.on('SIGINT', l);
    vi.useRealTimers();
  });

  it('is idempotent — two synchronous SIGTERMs trigger steps once', async () => {
    const only = vi.fn<() => Promise<void>>().mockResolvedValue();
    const steps: ShutdownStep[] = [{ name: 'only', run: only }];
    registerShutdown({ steps, hardKillMs: 60_000, logger: makeLogger() });

    process.emit('SIGTERM');
    process.emit('SIGTERM');
    await flush();
    await flush();

    expect(only).toHaveBeenCalledOnce();
  });

  it('hard-kill timer fires process.exit(1) when steps never resolve', async () => {
    vi.useFakeTimers();
    const exitSpy = vi
      .spyOn(process, 'exit')
      .mockImplementation(((_code?: number) => undefined) as never);
    const steps: ShutdownStep[] = [
      {
        name: 'hangs',
        run: () => new Promise<void>(() => undefined),
      },
    ];
    registerShutdown({ steps, hardKillMs: 10, logger: makeLogger() });

    process.emit('SIGTERM');
    await vi.advanceTimersByTimeAsync(15);

    expect(exitSpy).toHaveBeenCalledWith(1);
    exitSpy.mockRestore();
  });

  it('does not leak env values into log payloads', async () => {
    const previous = process.env.FAKE_SECRET;
    process.env.FAKE_SECRET = 'sentinel';
    try {
      const logger = makeLogger();
      const steps: ShutdownStep[] = [
        { name: 'alpha', run: vi.fn<() => Promise<void>>().mockResolvedValue() },
        {
          name: 'beta',
          run: vi.fn<() => Promise<void>>().mockRejectedValue(new Error('beta-failed')),
        },
        { name: 'gamma', run: vi.fn<() => Promise<void>>().mockResolvedValue() },
      ];
      registerShutdown({ steps, hardKillMs: 60_000, logger });

      process.emit('SIGTERM');
      await flush();
      await flush();
      await flush();

      const allCalls = [...logger.info.mock.calls, ...logger.error.mock.calls];
      const serialized = JSON.stringify(allCalls);
      expect(serialized).not.toContain('sentinel');
    } finally {
      if (previous === undefined) delete process.env.FAKE_SECRET;
      else process.env.FAKE_SECRET = previous;
    }
  });
});
