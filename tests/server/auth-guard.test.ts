import { describe, it, expect } from 'vitest';
import Fastify from 'fastify';
import { requireSession } from '../../src/server/auth-guard.js';

const fakeAuth = { api: { getSession: async () => null } } as never;

describe('requireSession', () => {
  it('replies 401 when there is no session', async () => {
    const app = Fastify();
    app.get('/api/secret', { preHandler: requireSession(fakeAuth) }, async () => ({ ok: true }));
    const res = await app.inject({ method: 'GET', url: '/api/secret' });
    expect(res.statusCode).toBe(401);
  });
});
