import { describe, expect, it } from 'vitest';
import { defaultJobOptions, sheetSyncJobOptions } from '../../src/jobs/options.js';
import type { Env } from '../../src/config/env.js';

const envStub = (overrides: Partial<Env> = {}): Env =>
  ({
    JOB_MAX_ATTEMPTS: 3,
    JOB_BACKOFF_BASE_MS: 60_000,
    ...overrides,
  }) as unknown as Env;

describe('defaultJobOptions', () => {
  it('uses env max attempts and exponential backoff', () => {
    const opts = defaultJobOptions(envStub());
    expect(opts.attempts).toBe(3);
    expect(opts.backoff).toEqual({ type: 'exponential', delay: 60_000 });
  });

  it('removeOnComplete.age is one day in SECONDS', () => {
    const opts = defaultJobOptions(envStub());
    const onComplete = opts.removeOnComplete as { age: number };
    expect(onComplete.age).toBe(86_400);
  });

  it('removeOnFail.age is one week in SECONDS', () => {
    const opts = defaultJobOptions(envStub());
    const onFail = opts.removeOnFail as { age: number };
    expect(onFail.age).toBe(604_800);
  });
});

describe('sheetSyncJobOptions', () => {
  it('overrides backoff delay to 30 seconds in ms', () => {
    const opts = sheetSyncJobOptions(envStub());
    expect(opts.backoff).toEqual({ type: 'exponential', delay: 30_000 });
    expect(opts.attempts).toBe(3);
  });
});
