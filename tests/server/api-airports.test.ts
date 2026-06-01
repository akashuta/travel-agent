import { describe, it, expect } from 'vitest';
import { registerAirportsRoutes } from '../../src/server/api/airports.js';
import { newTestApp } from './test-app.js';

describe('GET /api/airports', () => {
  it('returns the catalogue mapped to city/country/iata', async () => {
    const app = newTestApp();
    registerAirportsRoutes(app, { guard: async () => undefined });
    const res = await app.inject({ method: 'GET', url: '/api/airports' });
    expect(res.statusCode).toBe(200);
    const airports = res.json().airports as { city: string; country: string; iata: string[] }[];
    expect(airports.length).toBeGreaterThan(50);
    const kyiv = airports.find((a) => a.city === 'Kyiv');
    expect(kyiv?.country).toBe('UA');
    expect(kyiv?.iata).toContain('KBP');
  });

  it('is guarded (401 when guard denies)', async () => {
    const app = newTestApp();
    registerAirportsRoutes(app, {
      guard: async (_req, reply) => { await reply.code(401).send({ error: 'x' }); },
    });
    const res = await app.inject({ method: 'GET', url: '/api/airports' });
    expect(res.statusCode).toBe(401);
  });
});
