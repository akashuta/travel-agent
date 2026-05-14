import { describe, expect, it } from 'vitest';
import { loadEnv } from '../../src/config/env.js';

const baseEnv: NodeJS.ProcessEnv = {
  ANTHROPIC_API_KEY: 'sk-ant-test',
  LANGSMITH_API_KEY: 'ls-test',
  LANGSMITH_PROJECT: 'travel-agent-test',
  SLACK_BOT_TOKEN: 'xoxb-test',
  SLACK_APP_TOKEN: 'xapp-test',
  SLACK_SIGNING_SECRET: 'sign-test',
  DUFFEL_API_KEY: 'duffel-test',
  SHERPA_API_KEY: 'sherpa-test',
  SHERPA_ENABLED: 'false',
  GOOGLE_SERVICE_ACCOUNT_JSON: Buffer.from(
    JSON.stringify({ client_email: 'svc@example.iam', private_key: 'pk' }),
  ).toString('base64'),
  GOOGLE_SHEET_ID: 'sheet-test',
  GMAIL_SERVICE_ACCOUNT_JSON: Buffer.from(
    JSON.stringify({ client_email: 'gmail@example.iam', private_key: 'pk' }),
  ).toString('base64'),
  GMAIL_SENDER: 'travel@example.com',
  REDIS_URL: 'redis://localhost:6379',
  DB_PATH: '/tmp/travel.sqlite',
  PORT: '3000',
  NODE_ENV: 'test',
  LOG_LEVEL: 'info',
};

describe('loadEnv', () => {
  it('rejects when a required var is missing', () => {
    const partial = { ...baseEnv };
    delete partial.ANTHROPIC_API_KEY;
    expect(() => loadEnv(partial)).toThrow(/ANTHROPIC_API_KEY/);
  });

  it('parses a valid env and decodes base64 service-account JSON', () => {
    const env = loadEnv(baseEnv);
    expect(env.ANTHROPIC_API_KEY).toBe('sk-ant-test');
    expect(env.PORT).toBe(3000);
    expect(env.SHERPA_ENABLED).toBe(false);
    expect(env.GOOGLE_SERVICE_ACCOUNT_JSON.client_email).toBe('svc@example.iam');
    expect(env.GMAIL_SERVICE_ACCOUNT_JSON.client_email).toBe('gmail@example.iam');
  });

  it('requires SHERPA_API_KEY when SHERPA_ENABLED=true', () => {
    const partial = { ...baseEnv, SHERPA_ENABLED: 'true' };
    delete partial.SHERPA_API_KEY;
    expect(() => loadEnv(partial)).toThrow(/SHERPA_API_KEY/);
  });

  it('returns a frozen env object', () => {
    const env = loadEnv(baseEnv);
    expect(Object.isFrozen(env)).toBe(true);
  });
});
