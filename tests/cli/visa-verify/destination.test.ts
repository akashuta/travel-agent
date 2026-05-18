import { describe, expect, it } from 'vitest';
import { resolveDestinationCountry } from '../../../src/cli/visa-verify/destination.js';

describe('resolveDestinationCountry', () => {
  it('maps "Lisbon" to PT', () => {
    expect(resolveDestinationCountry('Lisbon')).toBe('PT');
  });

  it('maps "Istanbul" to TR', () => {
    expect(resolveDestinationCountry('Istanbul')).toBe('TR');
  });

  it('maps "Madrid" to ES', () => {
    expect(resolveDestinationCountry('Madrid')).toBe('ES');
  });

  it('returns null for unresolvable input', () => {
    expect(resolveDestinationCountry('Atlantis')).toBeNull();
  });

  it('returns null for empty input', () => {
    expect(resolveDestinationCountry('')).toBeNull();
  });

  it('handles Cyrillic input via the airport resolver', () => {
    expect(resolveDestinationCountry('Лиссабон')).toBe('PT');
  });
});
