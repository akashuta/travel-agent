import { describe, it, expect } from 'vitest';
import { parseEnv } from '../../src/config/env.js';

const base = {
  ANTHROPIC_API_KEY: 'x', LANGSMITH_API_KEY: 'x', LANGSMITH_PROJECT: 'x',
  SLACK_BOT_TOKEN: 'x', SLACK_APP_TOKEN: 'x', SLACK_SIGNING_SECRET: 'x',
  SLACK_COORDINATOR_CHANNEL_ID: 'C1', DUFFEL_API_KEY: 'x',
  REDIS_URL: 'redis://localhost:6379', DB_PATH: ':memory:',
};

describe('web env', () => {
  it('defaults WEB_ORIGIN and leaves BETTER_AUTH_SECRET optional', () => {
    const env = parseEnv(base);
    expect(env.WEB_ORIGIN).toBe('http://localhost:5173');
    expect(env.BETTER_AUTH_SECRET).toBeUndefined();
  });

  it('keeps a provided BETTER_AUTH_SECRET', () => {
    const env = parseEnv({ ...base, BETTER_AUTH_SECRET: 'secret-value' });
    expect(env.BETTER_AUTH_SECRET).toBe('secret-value');
  });
});
