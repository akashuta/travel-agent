import { describe, it, expect } from 'vitest';
import { openDatabase } from '../../src/db/connection.js';
import { runMigrations } from '../../src/db/migrate.js';
import { createLogger } from '../../src/utils/logger.js';
import { buildServer } from '../../src/server.js';

const authStub = { api: { getSession: async () => null }, handler: async () => new Response('ok') } as never;

describe('buildServer with auth', () => {
  it('guards /api/bookings with 401 when no session', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const logger = createLogger({ NODE_ENV: 'test', LOG_LEVEL: 'error' } as never);
    const app = buildServer({
      logger,
      nodeEnv: 'test',
      version: '0',
      db,
      runBooking: async () => undefined,
      auth: authStub,
      webOrigin: 'http://localhost:5173',
    });
    const res = await app.inject({ method: 'GET', url: '/api/bookings' });
    expect(res.statusCode).toBe(401);
  });

  it('still serves /health without auth deps', async () => {
    const logger = createLogger({ NODE_ENV: 'test', LOG_LEVEL: 'error' } as never);
    const app = buildServer({ logger, nodeEnv: 'test', version: '0' });
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
  });

  it('guards /api/config/coordinator-prompt with 401 when no session', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const logger = createLogger({ NODE_ENV: 'test', LOG_LEVEL: 'error' } as never);
    const app = buildServer({
      logger,
      nodeEnv: 'test',
      version: '0',
      db,
      runBooking: async () => undefined,
      auth: authStub,
      webOrigin: 'http://localhost:5173',
    });
    const res = await app.inject({ method: 'GET', url: '/api/config/coordinator-prompt' });
    expect(res.statusCode).toBe(401);
  });

  it('guards /api/airports with 401 when no session', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const logger = createLogger({ NODE_ENV: 'test', LOG_LEVEL: 'error' } as never);
    const app = buildServer({ logger, nodeEnv: 'test', version: '0', db, runBooking: async () => undefined, auth: authStub, webOrigin: 'http://localhost:5173' });
    const res = await app.inject({ method: 'GET', url: '/api/airports' });
    expect(res.statusCode).toBe(401);
  });

  it('guards /api/slack/users with 401 when no session', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const logger = createLogger({ NODE_ENV: 'test', LOG_LEVEL: 'error' } as never);
    const app = buildServer({ logger, nodeEnv: 'test', version: '0', db, runBooking: async () => undefined, auth: authStub, webOrigin: 'http://localhost:5173' });
    const res = await app.inject({ method: 'GET', url: '/api/slack/users' });
    expect(res.statusCode).toBe(401);
  });
});
