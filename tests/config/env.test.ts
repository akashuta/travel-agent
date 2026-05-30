import { describe, expect, it } from 'vitest';
import { loadEnv } from '../../src/config/env.js';

const baseEnv: NodeJS.ProcessEnv = {
  ANTHROPIC_API_KEY: 'sk-ant-test',
  LANGSMITH_API_KEY: 'ls-test',
  LANGSMITH_PROJECT: 'travel-agent-test',
  SLACK_BOT_TOKEN: 'xoxb-test',
  SLACK_APP_TOKEN: 'xapp-test',
  SLACK_SIGNING_SECRET: 'sign-test',
  SLACK_COORDINATOR_CHANNEL_ID: 'C0COORD123',
  DUFFEL_API_KEY: 'duffel-test',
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
    expect(env.GOOGLE_SERVICE_ACCOUNT_JSON?.client_email).toBe('svc@example.iam');
    expect(env.GMAIL_SERVICE_ACCOUNT_JSON?.client_email).toBe('gmail@example.iam');
  });

  it('allows missing Google/Gmail vars (Sheets + Gmail are stubbed at boot today)', () => {
    const partial = { ...baseEnv };
    delete partial.GOOGLE_SERVICE_ACCOUNT_JSON;
    delete partial.GOOGLE_SHEET_ID;
    delete partial.GMAIL_SERVICE_ACCOUNT_JSON;
    delete partial.GMAIL_SENDER;

    const env = loadEnv(partial);

    expect(env.GOOGLE_SERVICE_ACCOUNT_JSON).toBeUndefined();
    expect(env.GMAIL_SERVICE_ACCOUNT_JSON).toBeUndefined();
    expect(env.GOOGLE_SHEET_ID).toBeUndefined();
    expect(env.GMAIL_SENDER).toBeUndefined();
  });

  it('still decodes Google/Gmail service-account JSON when provided', () => {
    const env = loadEnv(baseEnv);
    expect(env.GOOGLE_SERVICE_ACCOUNT_JSON?.private_key).toBe('pk');
  });

  it('rejects a malformed Google service-account JSON when provided', () => {
    const partial = { ...baseEnv, GOOGLE_SERVICE_ACCOUNT_JSON: 'not-base64-json' };
    expect(() => loadEnv(partial)).toThrow();
  });

  it('returns a frozen env object', () => {
    const env = loadEnv(baseEnv);
    expect(Object.isFrozen(env)).toBe(true);
  });

  it('parses SLACK_COORDINATOR_CHANNEL_ID when present', () => {
    expect(loadEnv(baseEnv).SLACK_COORDINATOR_CHANNEL_ID).toBe('C0COORD123');
  });

  it('requires SLACK_COORDINATOR_CHANNEL_ID when SKIP_SLACK is false', () => {
    const partial = { ...baseEnv };
    delete partial.SLACK_COORDINATOR_CHANNEL_ID;
    expect(() => loadEnv(partial)).toThrow(/SLACK_COORDINATOR_CHANNEL_ID/);
  });

  it('allows missing SLACK_COORDINATOR_CHANNEL_ID when SKIP_SLACK is true', () => {
    const partial = { ...baseEnv, SKIP_SLACK: 'true' };
    delete partial.SLACK_COORDINATOR_CHANNEL_ID;
    expect(loadEnv(partial).SKIP_SLACK).toBe(true);
  });
});
