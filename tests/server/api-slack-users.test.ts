import { describe, it, expect, vi } from 'vitest';
import { registerSlackUsersRoutes } from '../../src/server/api/slack-users.js';
import type { SlackPort } from '../../src/integrations/ports.js';
import { newTestApp } from './test-app.js';

const fakePort = (users: { id: string; name: string }[]): SlackPort =>
  ({ listUsers: vi.fn(async () => users) }) as unknown as SlackPort;

describe('GET /api/slack/users', () => {
  it('returns users when slackPort present', async () => {
    const app = newTestApp();
    registerSlackUsersRoutes(app, { guard: async () => undefined, slackPort: fakePort([{ id: 'U1', name: 'Alice' }]) });
    const res = await app.inject({ method: 'GET', url: '/api/slack/users' });
    expect(res.statusCode).toBe(200);
    expect(res.json().users).toEqual([{ id: 'U1', name: 'Alice' }]);
  });

  it('returns 503 when slackPort is absent', async () => {
    const app = newTestApp();
    registerSlackUsersRoutes(app, { guard: async () => undefined });
    const res = await app.inject({ method: 'GET', url: '/api/slack/users' });
    expect(res.statusCode).toBe(503);
  });

  it('is guarded (401 when guard denies)', async () => {
    const app = newTestApp();
    registerSlackUsersRoutes(app, {
      guard: async (_req, reply) => { await reply.code(401).send({ error: 'x' }); },
      slackPort: fakePort([]),
    });
    const res = await app.inject({ method: 'GET', url: '/api/slack/users' });
    expect(res.statusCode).toBe(401);
  });
});
