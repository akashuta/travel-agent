import { describe, expect, it } from 'vitest';
import { PASSPORT_DEMONYMS, DEFAULT_PASSPORT_ISO2, resolvePassports } from '../../../src/cli/visa-refresh/passports.js';

const EXPECTED = ['RU', 'MX', 'BY', 'US', 'CO', 'RO', 'AR', 'MA', 'EC', 'BR', 'UA', 'AM', 'BG', 'NG', 'CA', 'DE', 'RS', 'VE'];

describe('passport demonyms (18 HR nationalities)', () => {
  it('covers exactly the 18 canonical ISO codes', () => {
    expect([...DEFAULT_PASSPORT_ISO2].sort()).toEqual([...EXPECTED].sort());
  });

  it('maps each to a non-empty demonym', () => {
    EXPECTED.forEach((iso2) => expect(PASSPORT_DEMONYMS[iso2]?.length ?? 0).toBeGreaterThan(0));
  });

  it('resolvePassports(undefined) returns all 18', () => {
    expect(resolvePassports(undefined).length).toBe(18);
  });

  it('AR resolves to the Argentine demonym (Wikipedia title)', () => {
    expect(PASSPORT_DEMONYMS.AR).toBe('Argentine');
  });
});
