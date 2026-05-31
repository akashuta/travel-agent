export type Passport = Readonly<{ iso2: string; demonym: string }>;

export const PASSPORT_DEMONYMS: Readonly<Record<string, string>> = Object.freeze({
  RU: 'Russian',
  MX: 'Mexican',
  BY: 'Belarusian',
  US: 'American',
  CO: 'Colombian',
  RO: 'Romanian',
  AR: 'Argentine',
  MA: 'Moroccan',
  EC: 'Ecuadorian',
  BR: 'Brazilian',
  UA: 'Ukrainian',
  AM: 'Armenian',
  BG: 'Bulgarian',
  NG: 'Nigerian',
  CA: 'Canadian',
  DE: 'German',
  RS: 'Serbian',
  VE: 'Venezuelan',
});

export const DEFAULT_PASSPORT_ISO2: readonly string[] = Object.freeze(
  Object.keys(PASSPORT_DEMONYMS),
);

const toPassport = (iso2: string): Passport => {
  const demonym = PASSPORT_DEMONYMS[iso2];
  if (!demonym) {
    throw new Error(
      `unknown passport iso2 '${iso2}'. Add it to PASSPORT_DEMONYMS in src/cli/visa-refresh/passports.ts.`,
    );
  }
  return Object.freeze({ iso2, demonym });
};

const splitCsv = (raw: string): readonly string[] =>
  raw.split(',').map((s) => s.trim());

export const resolvePassports = (override: string | undefined): readonly Passport[] => {
  if (override === undefined) {
    return DEFAULT_PASSPORT_ISO2.map(toPassport);
  }
  const items = splitCsv(override);
  const invalid = items.some((s) => s.length === 0);
  if (invalid) {
    throw new Error(`--passports contains an empty entry: '${override}'`);
  }
  return items.map((s) => toPassport(s.toUpperCase()));
};
