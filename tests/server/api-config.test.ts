import { describe, it, expect, beforeEach, vi } from 'vitest';
import { openDatabase } from '../../src/db/connection.js';
import { runMigrations } from '../../src/db/migrate.js';
import { getConfig, setConfig } from '../../src/db/queries.js';
import { registerConfigRoutes } from '../../src/server/api/config.js';
import { TRIP_PROMPT_CONFIG_KEY } from '../../src/config/constants.js';
import type { SheetsClient } from '../../src/integrations/sheets.js';
import { newTestApp } from './test-app.js';

const URL = '/api/config/coordinator-prompt';
const okGuard = async () => undefined;
const fakeSheets = (writeConfig = vi.fn(async () => undefined)): SheetsClient =>
  ({ writeConfig }) as unknown as SheetsClient;

describe('config coordinator-prompt route', () => {
  let db: ReturnType<typeof openDatabase>;
  beforeEach(() => {
    db = openDatabase(':memory:');
    runMigrations(db);
  });

  it('GET returns empty string when unset', async () => {
    const app = newTestApp();
    registerConfigRoutes(app, { db, guard: okGuard });
    const res = await app.inject({ method: 'GET', url: URL });
    expect(res.statusCode).toBe(200);
    expect(res.json().prompt).toBe('');
  });

  it('GET returns the saved prompt', async () => {
    setConfig(db, TRIP_PROMPT_CONFIG_KEY, 'No red-eyes.');
    const app = newTestApp();
    registerConfigRoutes(app, { db, guard: okGuard });
    const res = await app.inject({ method: 'GET', url: URL });
    expect(res.json().prompt).toBe('No red-eyes.');
  });

  it('PUT persists to the DB and syncs the sheet', async () => {
    const writeConfig = vi.fn(async () => undefined);
    const app = newTestApp();
    registerConfigRoutes(app, { db, guard: okGuard, sheetsClient: fakeSheets(writeConfig) });
    const res = await app.inject({ method: 'PUT', url: URL, payload: { prompt: 'Direct only.' } });
    expect(res.statusCode).toBe(200);
    expect(res.json().prompt).toBe('Direct only.');
    expect(getConfig(db, TRIP_PROMPT_CONFIG_KEY)).toBe('Direct only.');
    expect(writeConfig).toHaveBeenCalledWith(TRIP_PROMPT_CONFIG_KEY, 'Direct only.');
  });

  it('PUT works with no sheet configured (DB only)', async () => {
    const app = newTestApp();
    registerConfigRoutes(app, { db, guard: okGuard });
    const res = await app.inject({ method: 'PUT', url: URL, payload: { prompt: 'X' } });
    expect(res.statusCode).toBe(200);
    expect(getConfig(db, TRIP_PROMPT_CONFIG_KEY)).toBe('X');
  });

  it('PUT rejects a prompt over 1000 chars with 400', async () => {
    const app = newTestApp();
    registerConfigRoutes(app, { db, guard: okGuard });
    const res = await app.inject({ method: 'PUT', url: URL, payload: { prompt: 'x'.repeat(1001) } });
    expect(res.statusCode).toBe(400);
  });

  it('PUT returns 401 when the guard denies', async () => {
    const denyGuard = async (_req: unknown, reply: { code: (n: number) => { send: (b: unknown) => unknown } }) => {
      reply.code(401).send({ error: 'unauthenticated' });
    };
    const app = newTestApp();
    registerConfigRoutes(app, { db, guard: denyGuard as never });
    const res = await app.inject({ method: 'PUT', url: URL, payload: { prompt: 'X' } });
    expect(res.statusCode).toBe(401);
  });

  it('PUT returns 502 when the sheet write fails but keeps the DB value', async () => {
    const writeConfig = vi.fn(async () => {
      throw new Error('sheet down');
    });
    const app = newTestApp();
    registerConfigRoutes(app, { db, guard: okGuard, sheetsClient: fakeSheets(writeConfig) });
    const res = await app.inject({ method: 'PUT', url: URL, payload: { prompt: 'Y' } });
    expect(res.statusCode).toBe(502);
    expect(getConfig(db, TRIP_PROMPT_CONFIG_KEY)).toBe('Y');
  });
});
