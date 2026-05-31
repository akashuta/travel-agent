import { describe, expect, it } from 'vitest';
import { airportLabel } from '../../src/services/airport-label.js';

describe('airportLabel', () => {
  it('renders city, country and IATA for a known multi-airport code', () => {
    expect(airportLabel('LHR')).toBe('London, United Kingdom (LHR)');
  });

  it('renders city, country and IATA for a known single-airport code', () => {
    expect(airportLabel('LIS')).toBe('Lisbon, Portugal (LIS)');
  });

  it('matches any IATA in a multi-airport city', () => {
    expect(airportLabel('LGW')).toBe('London, United Kingdom (LGW)');
  });

  it('is case-insensitive on the input code', () => {
    expect(airportLabel('lis')).toBe('Lisbon, Portugal (LIS)');
  });

  it('falls back to the bare IATA for an unknown code', () => {
    expect(airportLabel('ZZZ')).toBe('ZZZ');
  });
});
