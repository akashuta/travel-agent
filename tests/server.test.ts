import { describe, expect, it } from 'vitest';
import { buildServer } from '../src/server.js';
import { createLogger } from '../src/utils/logger.js';

const logger = createLogger({ NODE_ENV: 'test', LOG_LEVEL: 'silent' as never });

describe('GET /health', () => {
  it('returns 200 with status payload', async () => {
    const app = buildServer({ logger, nodeEnv: 'test', version: '0.0.0' });
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    const body = res.json() as Record<string, unknown>;
    expect(body.status).toBe('ok');
    expect(body.env).toBe('test');
    expect(body.version).toBe('0.0.0');
    expect(typeof body.uptimeMs).toBe('number');
    await app.close();
  });
});
