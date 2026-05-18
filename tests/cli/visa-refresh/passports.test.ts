import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PASSPORT_ISO2,
  PASSPORT_DEMONYMS,
  resolvePassports,
} from '../../../src/cli/visa-refresh/passports.js';

describe('passport seed', () => {
  it('includes every iso2 named in the spec', () => {
    const required = ['US', 'MX', 'PT', 'ES', 'FR', 'DE', 'NO', 'TR', 'UA', 'PL', 'BY', 'RS'];
    for (const iso of required) {
      expect(DEFAULT_PASSPORT_ISO2).toContain(iso);
      expect(PASSPORT_DEMONYMS[iso]).toBeTruthy();
    }
  });

  it('demonyms are pascal-ish and look usable in a Wikipedia URL', () => {
    for (const [iso, demonym] of Object.entries(PASSPORT_DEMONYMS)) {
      expect(iso.length).toBe(2);
      expect(demonym).toMatch(/^[A-Z][A-Za-z_]+$/);
    }
  });
});

describe('resolvePassports', () => {
  it('returns the full seed when override is undefined', () => {
    const result = resolvePassports(undefined);
    expect(result.map((p) => p.iso2)).toEqual(DEFAULT_PASSPORT_ISO2);
    expect(result[0]?.demonym).toBe(PASSPORT_DEMONYMS[DEFAULT_PASSPORT_ISO2[0] as string]);
  });

  it('parses a comma list and preserves order', () => {
    const result = resolvePassports('UA,DE,US');
    expect(result.map((p) => p.iso2)).toEqual(['UA', 'DE', 'US']);
  });

  it('throws on unknown iso2 to force explicit additions to the map', () => {
    expect(() => resolvePassports('XX')).toThrow(/XX/);
  });

  it('throws on empty entries', () => {
    expect(() => resolvePassports('UA,,DE')).toThrow();
  });
});
