import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerShutdown, runSteps, type ShutdownStep } from '../../src/lifecycle/shutdown.js';

type LogPayload = { readonly level: 'info' | 'error'; readonly args: readonly unknown[] };

const makeLogger = (sink: LogPayload[]) => ({
  info: (...args: unknown[]): void => {
    sink.push({ level: 'info', args });
  },
  error: (...args: unknown[]): void => {
    sink.push({ level: 'error', args });
  },
});

const flush = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
};

describe('runSteps', () => {
  it('invokes steps in declared order', async () => {
    const order: string[] = [];
    const steps: ShutdownStep[] = [
      { name: 'first', run: async () => void order.push('first') },
      { name: 'second', run: async () => void order.push('second') },
      { name: 'third', run: async () => void order.push('third') },
    ];
    const sink: LogPayload[] = [];

    await runSteps(steps, makeLogger(sink));

    expect(order).toEqual(['first', 'second', 'third']);
  });

  it('runs all steps even if one fails and rejects with aggregated message naming failed step', async () => {
    const order: string[] = [];
    const steps: ShutdownStep[] = [
      { name: 'one', run: async () => void order.push('one') },
      {
        name: 'two',
        run: async () => {
          order.push('two');
          throw new Error('boom-two');
        },
      },
      { name: 'three', run: async () => void order.push('three') },
      { name: 'four', run: async () => void order.push('four') },
    ];
    const sink: LogPayload[] = [];

    await expect(runSteps(steps, makeLogger(sink))).rejects.toThrow(/two/);
    expect(order).toEqual(['one', 'two', 'three', 'four']);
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
    let calls = 0;
    const steps: ShutdownStep[] = [
      {
        name: 'only',
        run: async () => {
          calls += 1;
          await Promise.resolve();
        },
      },
    ];
    const sink: LogPayload[] = [];
    const dispose = registerShutdown({ steps, hardKillMs: 60_000, logger: makeLogger(sink) });

    process.emit('SIGTERM');
    process.emit('SIGTERM');
    await flush();
    await flush();

    expect(calls).toBe(1);
    dispose;
  });

  it('hard-kill timer fires process.exit(1) when steps never resolve', async () => {
    vi.useFakeTimers();
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((_code?: number) => undefined) as never);
    const steps: ShutdownStep[] = [
      {
        name: 'hangs',
        run: () => new Promise<void>(() => undefined),
      },
    ];
    const sink: LogPayload[] = [];
    registerShutdown({ steps, hardKillMs: 10, logger: makeLogger(sink) });

    process.emit('SIGTERM');
    await vi.advanceTimersByTimeAsync(15);

    expect(exitSpy).toHaveBeenCalledWith(1);
    exitSpy.mockRestore();
  });

  it('does not leak env values into log payloads', async () => {
    const previous = process.env.FAKE_SECRET;
    process.env.FAKE_SECRET = 'sentinel';
    try {
      const sink: LogPayload[] = [];
      const steps: ShutdownStep[] = [
        { name: 'alpha', run: async () => undefined },
        {
          name: 'beta',
          run: async () => {
            throw new Error('beta-failed');
          },
        },
        { name: 'gamma', run: async () => undefined },
      ];
      registerShutdown({ steps, hardKillMs: 60_000, logger: makeLogger(sink) });

      process.emit('SIGTERM');
      await flush();
      await flush();
      await flush();

      const serialized = JSON.stringify(sink);
      expect(serialized).not.toContain('sentinel');
    } finally {
      if (previous === undefined) delete process.env.FAKE_SECRET;
      else process.env.FAKE_SECRET = previous;
    }
  });
});
