import { describe, expect, it } from 'vitest';
import { freshTempDb as fresh } from './helpers.js';
import {
  getCountryMeta,
  listCountryMeta,
  seedCountryMeta,
} from '../../src/db/country-meta.js';
import { ISO_3166_COUNTRIES } from '../../src/config/iso-3166.js';

const REQUIRED_PASSPORT_COUNTRIES = [
  'RU', 'MX', 'BY', 'US', 'CO', 'RO', 'AR', 'MA', 'EC', 'BR', 'UA', 'AM', 'BG', 'NG', 'CA', 'DE', 'RS', 'VE',
] as const;

describe('country_meta seed', () => {
  it('seeds ~250 ISO-3166 rows', () => {
    const { db } = fresh();
    const inserted = seedCountryMeta(db);
    expect(inserted).toBeGreaterThanOrEqual(240);
    expect(listCountryMeta(db).length).toBeGreaterThanOrEqual(240);
  });

  it('contains every company passport country', () => {
    const { db } = fresh();
    seedCountryMeta(db);
    REQUIRED_PASSPORT_COUNTRIES.forEach((iso2) => {
      const row = getCountryMeta(db, iso2);
      expect(row, `${iso2} should be seeded`).not.toBeNull();
    });
  });

  it('resolves UA to Ukraine in Europe', () => {
    const { db } = fresh();
    seedCountryMeta(db);
    const ua = getCountryMeta(db, 'UA');
    expect(ua).toEqual({ iso2: 'UA', name: 'Ukraine', region: 'Europe' });
  });

  it('is idempotent on a second run', () => {
    const { db } = fresh();
    const first = seedCountryMeta(db);
    const second = seedCountryMeta(db);
    expect(second).toBe(0);
    expect(listCountryMeta(db).length).toBe(first);
  });

  it('source data has only 2-char ISO codes and known regions', () => {
    const regions = new Set(['Africa', 'Americas', 'Asia', 'Europe', 'Oceania', 'Antarctica']);
    ISO_3166_COUNTRIES.forEach((c) => {
      expect(c.iso2.length, c.iso2).toBe(2);
      expect(regions.has(c.region), `${c.iso2} region ${c.region}`).toBe(true);
    });
  });

  it('rejects inserts with iso2 length != 2', () => {
    const { db } = fresh();
    expect(() =>
      db.prepare('INSERT INTO country_meta (iso2, name, region) VALUES (?, ?, ?)')
        .run('USA', 'United States', 'Americas'),
    ).toThrow(/CHECK/i);
  });
});
