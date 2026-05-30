import { describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import { loadEnv } from '../../src/config/env.js';
import { freshTempDb, sampleBooking } from '../db/helpers.js';
import { insertBooking, getBookingById } from '../../src/db/queries.js';
import { buildLlmClients } from '../../src/integrations/llm.js';
import { initialBookingState } from '../../src/graph/state.js';
import { buildWiredAgents } from '../../src/integrations/wire-boot.js';
import { createJobsFake } from '../_fakes/index.js';
import type { SlackApp } from '../../src/slack/app.js';

const logger = pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

const b64 = (obj: unknown): string => Buffer.from(JSON.stringify(obj)).toString('base64');

const testEnv = () =>
  loadEnv({
    ANTHROPIC_API_KEY: 'sk-ant-test',
    LANGSMITH_API_KEY: 'ls',
    LANGSMITH_PROJECT: 'p',
    SLACK_BOT_TOKEN: 'xoxb',
    SLACK_APP_TOKEN: 'xapp',
    SLACK_SIGNING_SECRET: 's',
    SLACK_COORDINATOR_CHANNEL_ID: 'C1',
    DUFFEL_API_KEY: 'duffel-test',
    GOOGLE_SERVICE_ACCOUNT_JSON: b64({ client_email: 'a@b', private_key: 'k' }),
    GOOGLE_SHEET_ID: 's',
    GMAIL_SERVICE_ACCOUNT_JSON: b64({ client_email: 'a@b', private_key: 'k' }),
    GMAIL_SENDER: 'a@b.com',
    REDIS_URL: 'redis://localhost:6379',
    DB_PATH: '/tmp/wire-boot-test.sqlite',
  });

const fakeSlackApp = (): SlackApp =>
  ({
    client: {
      conversations: { open: vi.fn(async () => ({ channel: { id: 'D1' } })) },
      chat: { postMessage: vi.fn(async () => ({ ts: 't1' })) },
    },
  }) as unknown as SlackApp;

describe('buildWiredAgents', () => {
  it('produces real agents that transition a booking (fake slack + jobs, no Redis)', async () => {
    const { db } = freshTempDb();
    const booking = insertBooking(db, sampleBooking({ ppApproved: 'yes' }));
    const env = testEnv();

    const agents = buildWiredAgents({
      env,
      db,
      logger,
      slackApp: fakeSlackApp(),
      coordinatorChannelId: 'C1',
      llm: buildLlmClients(env),
      jobs: createJobsFake(),
    });
    const out = await agents.orchestrator.handle(initialBookingState(booking));

    expect(out.currentAgent).toBe('confirmation.sendInitialDM');
    expect(getBookingById(db, booking.bookingId)?.status).toBe('Awaiting confirmation');
  });
});
