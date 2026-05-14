import type { Logger } from '../utils/logger.js';

export type ShutdownStep = {
  readonly name: string;
  readonly run: () => Promise<void>;
};

export type ShutdownLogger = Pick<Logger, 'info' | 'error'>;

export type ShutdownConfig = {
  readonly steps: readonly ShutdownStep[];
  readonly hardKillMs: number;
  readonly logger: ShutdownLogger;
};

type StepResult = { readonly name: string; readonly error: Error | null };

const toError = (e: unknown): Error => (e instanceof Error ? e : new Error(String(e)));

const runOne = async (step: ShutdownStep, logger: ShutdownLogger): Promise<StepResult> => {
  const startedAt = Date.now();
  try {
    await step.run();
    logger.info({ event: 'shutdown-step', step: step.name, ok: true, durationMs: Date.now() - startedAt });
    return { name: step.name, error: null };
  } catch (e: unknown) {
    const err = toError(e);
    logger.error({
      event: 'shutdown-step',
      step: step.name,
      ok: false,
      durationMs: Date.now() - startedAt,
      message: err.message,
    });
    return { name: step.name, error: err };
  }
};

const reduceResults = async (
  steps: readonly ShutdownStep[],
  logger: ShutdownLogger,
): Promise<readonly StepResult[]> => {
  const reducer = async (
    acc: Promise<readonly StepResult[]>,
    step: ShutdownStep,
  ): Promise<readonly StepResult[]> => {
    const prior = await acc;
    const next = await runOne(step, logger);
    return [...prior, next];
  };
  return steps.reduce(reducer, Promise.resolve([] as readonly StepResult[]));
};

export const runSteps = async (
  steps: readonly ShutdownStep[],
  logger: ShutdownLogger,
): Promise<void> => {
  const results = await reduceResults(steps, logger);
  const failed = results.filter((r) => r.error !== null);
  if (failed.length === 0) return;
  const names = failed.map((r) => r.name).join(', ');
  throw new Error(`shutdown step(s) failed: ${names}`);
};

const SIGNALS = ['SIGTERM', 'SIGINT'] as const;
type Signal = (typeof SIGNALS)[number];

/**
 * Install graceful-shutdown handlers and return a disposer.
 *
 * Both SIGTERM and SIGINT are wired so the same drain sequence runs
 * whether the container orchestrator (Northflank, docker stop) sends
 * SIGTERM or a developer presses Ctrl-C locally. The handler is
 * idempotent: a second signal during in-flight drain is ignored so the
 * step sequence is not started twice.
 */
export const registerShutdown = (config: ShutdownConfig): (() => Promise<void>) => {
  const { steps, hardKillMs, logger } = config;
  /**
   * In-flight drain promise. Rebound (not mutated) once on first signal
   * so duplicate signals reuse the same drain. The single closure-
   * captured `let` is the documented FP-strict exception for this
   * module.
   */
  let inFlight: Promise<void> | null = null;

  const drain = async (signal: Signal): Promise<void> => {
    logger.info({ event: 'shutdown-start', signal });
    const killer = setTimeout(() => process.exit(1), hardKillMs);
    killer.unref();
    try {
      await runSteps(steps, logger);
      logger.info({ event: 'shutdown-complete', signal });
    } catch (e: unknown) {
      logger.error({ event: 'shutdown-failed', signal, message: toError(e).message });
    } finally {
      clearTimeout(killer);
    }
  };

  const handler = (signal: Signal) => (): void => {
    if (inFlight !== null) return;
    inFlight = drain(signal);
  };

  const handlers: ReadonlyArray<readonly [Signal, () => void]> = SIGNALS.map(
    (s) => [s, handler(s)] as const,
  );
  for (const [signal, h] of handlers) process.on(signal, h);

  return async (): Promise<void> => {
    for (const [signal, h] of handlers) process.off(signal, h);
    if (inFlight !== null) await inFlight;
  };
};
