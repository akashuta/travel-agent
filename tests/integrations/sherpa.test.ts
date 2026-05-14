import { describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import {
  buildVisaChecker,
  checkStatic,
  type VisaCheckOutcome,
} from '../../src/integrations/sherpa.js';

const silent = (): pino.Logger =>
  pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

describe('checkStatic', () => {
  it('returns no_visa for direct UA→TR', () => {
    const r = checkStatic('UA', 'TR');
    expect(r.status).toBe('no_visa');
    expect(r.source).toBe('static-mapping');
    expect(r.details).toBeNull();
  });

  it('returns unknown for an unmapped route', () => {
    const r = checkStatic('UA', 'ZZ');
    expect(r.status).toBe('unknown');
    expect(r.details).toMatch(/check manually/i);
  });

  it('takes the most-restrictive status across direct + transit', () => {
    const r = checkStatic('UA', 'TR', ['US']);
    expect(r.status).toBe('full_visa');
  });

  it('resolves airport codes to countries for transit lookups (IST→TR, DXB→AE)', () => {
    const viaIstanbul = checkStatic('UA', 'TR', ['IST']);
    expect(viaIstanbul.status).toBe('no_visa');
    const viaDubai = checkStatic('UA', 'TH', ['DXB']);
    expect(viaDubai.status).toBe('visa_on_arrival');
  });

  it('covers more passport countries (DE, GB, PL, GE, AM beyond UA/IL/RU/US)', () => {
    expect(checkStatic('DE', 'TR').status).toBe('no_visa');
    expect(checkStatic('GB', 'TR').status).toBe('e_visa');
    expect(checkStatic('PL', 'IL').status).toBe('no_visa');
    expect(checkStatic('GE', 'IL').status).toBe('no_visa');
    expect(checkStatic('AM', 'TR').status).toBe('e_visa');
  });

  it('normalises country codes to upper case', () => {
    const r = checkStatic('ua', 'tr');
    expect(r.passport).toBe('UA');
    expect(r.destination).toBe('TR');
  });
});

describe('buildVisaChecker', () => {
  it('returns static result when SHERPA_ENABLED=false', async () => {
    const checker = buildVisaChecker({
      env: { SHERPA_ENABLED: false },
      logger: silent(),
      fetchImpl: vi.fn(),
    });
    const r = await checker.checkVisa('UA', 'TH');
    expect(r.status).toBe('e_visa');
    expect(r.source).toBe('static-mapping');
  });

  it('returns sherpa result when enabled and API succeeds', async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ status: 'e_visa', details: 'apply 72h ahead', apply_link: 'https://x' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const checker = buildVisaChecker({
      env: { SHERPA_ENABLED: true, SHERPA_API_KEY: 'k' },
      logger: silent(),
      fetchImpl,
      baseUrl: 'https://api.test',
    });
    const r: VisaCheckOutcome = await checker.checkVisa('UA', 'TH');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(r.source).toBe('sherpa');
    expect(r.status).toBe('e_visa');
    expect(r.applyLink).toBe('https://x');
  });

  it('falls back to static mapping on Sherpa HTTP error', async () => {
    const fetchImpl = vi.fn(async () => new Response('', { status: 503 }));
    const checker = buildVisaChecker({
      env: { SHERPA_ENABLED: true, SHERPA_API_KEY: 'k' },
      logger: silent(),
      fetchImpl,
      baseUrl: 'https://api.test',
    });
    const r = await checker.checkVisa('UA', 'TR');
    expect(r.source).toBe('static-mapping');
    expect(r.status).toBe('no_visa');
  });

  it('falls back when fetch throws', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('network');
    });
    const checker = buildVisaChecker({
      env: { SHERPA_ENABLED: true, SHERPA_API_KEY: 'k' },
      logger: silent(),
      fetchImpl,
    });
    const r = await checker.checkVisa('UA', 'TR');
    expect(r.source).toBe('static-mapping');
    expect(r.status).toBe('no_visa');
  });

  it('promotes status when transit is more restrictive than Sherpa', async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ status: 'no_visa', apply_link: 'https://sherpa' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const checker = buildVisaChecker({
      env: { SHERPA_ENABLED: true, SHERPA_API_KEY: 'k' },
      logger: silent(),
      fetchImpl,
    });
    const r = await checker.checkVisa('UA', 'TR', ['US']);
    expect(r.status).toBe('full_visa');
    expect(r.applyLink).toBeNull();
    expect(r.details).toBeNull();
  });
});
