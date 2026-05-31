import { describe, expect, it } from 'vitest';
import { buildTracedAnthropic } from '../../src/integrations/llm.js';
import type { Env } from '../../src/config/env.js';

const envWith = (over: Partial<Env>): Env =>
  ({
    ANTHROPIC_API_KEY: 'sk-test',
    LANGSMITH_API_KEY: 'ls-test',
    LANGSMITH_PROJECT: 'proj',
    ...over,
  }) as Env;

describe('buildTracedAnthropic', () => {
  it('returns a traced client with messages.create + flush when LangSmith is configured', async () => {
    const t = buildTracedAnthropic(envWith({}));
    expect(typeof t.client.messages.create).toBe('function');
    expect(typeof t.flush).toBe('function');
    await expect(t.flush()).resolves.toBeUndefined();
  });

  it('falls back to a plain client + no-op flush when LANGSMITH_API_KEY is absent', async () => {
    const t = buildTracedAnthropic(envWith({ LANGSMITH_API_KEY: '' as unknown as string }));
    expect(typeof t.client.messages.create).toBe('function');
    await expect(t.flush()).resolves.toBeUndefined();
  });
});
