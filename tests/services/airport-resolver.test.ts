import { describe, expect, it } from 'vitest';
import { resolve, resolveCountry } from '../../src/services/airport-resolver.js';

describe('airport-resolver: exact matches', () => {
  it('resolves Moscow to three IATAs with SVO default', () => {
    const result = resolve('Moscow');
    expect(result.confidence).toBe('exact');
    expect(result.iata).toEqual(['SVO', 'DME', 'VKO']);
    expect(result.default).toBe('SVO');
    expect(result.isMultiAirport).toBe(true);
  });

  it('resolves Russian Москва via alias to same Moscow result', () => {
    const result = resolve('Москва');
    expect(result.confidence).toBe('exact');
    expect(result.iata).toEqual(['SVO', 'DME', 'VKO']);
    expect(result.default).toBe('SVO');
    expect(result.isMultiAirport).toBe(true);
  });

  it('resolves London to four IATAs with LHR default', () => {
    const result = resolve('London');
    expect(result.confidence).toBe('exact');
    expect(result.iata).toEqual(['LHR', 'LGW', 'STN', 'LTN']);
    expect(result.default).toBe('LHR');
    expect(result.isMultiAirport).toBe(true);
  });

  it('resolves single-airport city Lisbon', () => {
    const result = resolve('Lisbon');
    expect(result.confidence).toBe('exact');
    expect(result.iata).toEqual(['LIS']);
    expect(result.default).toBe('LIS');
    expect(result.isMultiAirport).toBe(false);
  });

  it('resolves Tokyo to HND + NRT', () => {
    const result = resolve('Tokyo');
    expect(result.confidence).toBe('exact');
    expect(result.iata).toEqual(['HND', 'NRT']);
    expect(result.default).toBe('HND');
    expect(result.isMultiAirport).toBe(true);
  });

  it('trims surrounding whitespace', () => {
    const result = resolve('  Bangkok  ');
    expect(result.confidence).toBe('exact');
    expect(result.iata).toEqual(['BKK', 'DMK']);
  });

  it('is case-insensitive (uppercase)', () => {
    expect(resolve('BANGKOK').confidence).toBe('exact');
  });

  it('is case-insensitive (lowercase)', () => {
    expect(resolve('bangkok').confidence).toBe('exact');
  });

  it('resolves Стамбул via Cyrillic alias to Istanbul', () => {
    const result = resolve('Стамбул');
    expect(result.confidence).toBe('exact');
    expect(result.iata).toEqual(['IST', 'SAW']);
    expect(result.default).toBe('IST');
  });
});

describe('airport-resolver: fuzzy matches', () => {
  it('resolves "Mowcow" (distance 1) to Moscow with confidence=fuzzy', () => {
    const result = resolve('Mowcow');
    expect(result.confidence).toBe('fuzzy');
    expect(result.iata).toEqual(['SVO', 'DME', 'VKO']);
    expect(result.default).toBe('SVO');
  });

  it('resolves Russian typo "Маскова" via transliteration + fuzzy to Moscow', () => {
    const result = resolve('Маскова');
    expect(result.confidence).toBe('fuzzy');
    expect(result.iata).toEqual(['SVO', 'DME', 'VKO']);
  });

  it('does not fuzzy-match inputs shorter than 5 characters', () => {
    const result = resolve('Mosc');
    expect(result.confidence).toBe('unresolved');
    expect(result.iata).toEqual([]);
  });
});

describe('airport-resolver: country-only inputs', () => {
  it('returns needsCity for English country name "Russia"', () => {
    const result = resolve('Russia');
    expect(result.confidence).toBe('unresolved');
    expect(result.needsCity).toBe(true);
    expect(result.iata).toEqual([]);
    expect(result.default).toBeNull();
  });

  it('returns needsCity for Russian country name "Россия"', () => {
    const result = resolve('Россия');
    expect(result.confidence).toBe('unresolved');
    expect(result.needsCity).toBe(true);
    expect(result.iata).toEqual([]);
  });

  it('returns needsCity for ISO country code "UA"', () => {
    const result = resolve('UA');
    expect(result.confidence).toBe('unresolved');
    expect(result.needsCity).toBe(true);
  });
});

describe('airport-resolver: unresolved inputs', () => {
  it('returns unresolved for empty string', () => {
    const result = resolve('');
    expect(result.confidence).toBe('unresolved');
    expect(result.iata).toEqual([]);
    expect(result.default).toBeNull();
    expect(result.needsCity).toBeUndefined();
  });

  it('returns unresolved for whitespace-only input', () => {
    const result = resolve('   ');
    expect(result.confidence).toBe('unresolved');
    expect(result.needsCity).toBeUndefined();
  });

  it('returns unresolved for unknown city "Atlantis"', () => {
    const result = resolve('Atlantis');
    expect(result.confidence).toBe('unresolved');
    expect(result.iata).toEqual([]);
    expect(result.needsCity).toBeUndefined();
  });
});

describe('airport-resolver: result shape invariants', () => {
  const cases: ReadonlyArray<readonly [string, number, boolean]> = [
    ['Paris', 2, true],
    ['Lisbon', 1, false],
    ['New York', 3, true],
    ['Singapore', 1, false],
    ['Bali', 1, false],
  ];
  it.each(cases)('resolves %s with %i IATAs (multi=%s)', (input, count, multi) => {
    const result = resolve(input);
    expect(result.confidence).toBe('exact');
    expect(result.iata.length).toBe(count);
    expect(result.isMultiAirport).toBe(multi);
  });
});

describe('airport-resolver: resolveCountry', () => {
  it('resolves a city to its ISO-3166 country code', () => {
    expect(resolveCountry('Lisbon')).toBe('PT');
    expect(resolveCountry('London')).toBe('GB');
  });

  it('resolves an English country name to its code', () => {
    expect(resolveCountry('Portugal')).toBe('PT');
  });

  it('passes through a known 2-letter country code', () => {
    expect(resolveCountry('PT')).toBe('PT');
  });

  it('resolves a Cyrillic city alias to its country', () => {
    expect(resolveCountry('Лиссабон')).toBe('PT');
  });

  it('returns null for an unknown destination', () => {
    expect(resolveCountry('Atlantis')).toBeNull();
    expect(resolveCountry('')).toBeNull();
  });
});
