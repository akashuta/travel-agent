import { describe, expect, it } from 'vitest';
import { loadEnv } from '../../src/config/env.js';

const BASE = {
  ANTHROPIC_API_KEY: 'k',
  LANGSMITH_API_KEY: 'k',
  LANGSMITH_PROJECT: 'p',
  SLACK_BOT_TOKEN: 't',
  SLACK_APP_TOKEN: 't',
  SLACK_SIGNING_SECRET: 's',
  DUFFEL_API_KEY: 'd',
  REDIS_URL: 'redis://localhost:6379',
  DB_PATH: ':memory:',
  SKIP_SLACK: 'true',
} as NodeJS.ProcessEnv;

describe('visa refresh env', () => {
  it('defaults VISA_INGEST_MODEL to claude-haiku-4-5 and VISA_REFRESH_CRON to 0 4 * * *', () => {
    const env = loadEnv(BASE);
    expect(env.VISA_INGEST_MODEL).toBe('claude-haiku-4-5');
    expect(env.VISA_REFRESH_CRON).toBe('0 4 * * *');
  });

  it('honors overrides', () => {
    const env = loadEnv({ ...BASE, VISA_INGEST_MODEL: 'claude-haiku-4-6', VISA_REFRESH_CRON: '30 3 * * *' });
    expect(env.VISA_INGEST_MODEL).toBe('claude-haiku-4-6');
    expect(env.VISA_REFRESH_CRON).toBe('30 3 * * *');
  });
});
