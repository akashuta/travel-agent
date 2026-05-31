import { AIRPORT_CATALOGUE, type AirportCatalogueEntry } from '../config/airports.js';
import { levenshtein } from './_levenshtein.js';

export type AirportConfidence = 'exact' | 'fuzzy' | 'unresolved';

export type AirportResult = Readonly<{
  iata: readonly string[];
  default: string | null;
  isMultiAirport: boolean;
  confidence: AirportConfidence;
  needsCity?: boolean;
}>;

const UNRESOLVED: AirportResult = {
  iata: [],
  default: null,
  isMultiAirport: false,
  confidence: 'unresolved',
};

const CYRILLIC_MAP: Readonly<Record<string, string>> = {
  а: 'a', б: 'b', в: 'v', г: 'g', ґ: 'g', д: 'd', е: 'e', ё: 'e',
  є: 'ie', ж: 'zh', з: 'z', и: 'i', і: 'i', ї: 'i', й: 'i', к: 'k',
  л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't',
  у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch',
  ъ: '', ы: 'y', ь: '', э: 'e', ю: 'iu', я: 'ia',
};

const HAS_CYRILLIC = /[Ѐ-ӿ]/;

const COUNTRY_NAMES: Readonly<Record<string, readonly string[]>> = {
  RU: ['russia', 'россия', 'rossiya', 'russian federation'],
  UA: ['ukraine', 'украина', 'україна', 'ukraina'],
  IL: ['israel', 'израиль', 'izrail'],
  BY: ['belarus', 'беларусь', 'белоруссия'],
  KZ: ['kazakhstan', 'казахстан'],
  AM: ['armenia', 'армения', 'hayastan'],
  GE: ['georgia', 'грузия', 'sakartvelo'],
  AZ: ['azerbaijan', 'азербайджан'],
  UZ: ['uzbekistan', 'узбекистан'],
  KG: ['kyrgyzstan', 'киргизия', 'кыргызстан'],
  TJ: ['tajikistan', 'таджикистан'],
  TM: ['turkmenistan', 'туркменистан'],
  MD: ['moldova', 'молдова', 'молдавия'],
  RO: ['romania', 'румыния'],
  PL: ['poland', 'польша', 'polska'],
  CZ: ['czech republic', 'чехия', 'czechia'],
  DE: ['germany', 'германия', 'deutschland'],
  ES: ['spain', 'испания', 'españa'],
  PT: ['portugal', 'португалия'],
  FR: ['france', 'франция'],
  NL: ['netherlands', 'нидерланды', 'holland', 'голландия'],
  GB: ['united kingdom', 'uk', 'britain', 'great britain', 'великобритания', 'англия'],
  IE: ['ireland', 'ирландия'],
  US: ['united states', 'usa', 'america', 'сша', 'америка'],
  CA: ['canada', 'канада'],
  AU: ['australia', 'австралия'],
  AE: ['united arab emirates', 'uae', 'оаэ', 'эмираты'],
  TR: ['turkey', 'турция', 'türkiye'],
  TH: ['thailand', 'таиланд'],
  ID: ['indonesia', 'индонезия'],
  JP: ['japan', 'япония', 'nippon'],
  CN: ['china', 'китай'],
  IN: ['india', 'индия'],
  SG: ['singapore', 'сингапур'],
  KR: ['south korea', 'korea', 'южная корея', 'корея'],
  VN: ['vietnam', 'вьетнам'],
  MX: ['mexico', 'мексика'],
  BR: ['brazil', 'бразилия'],
};

const normalize = (raw: string): string =>
  raw
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .toLowerCase();

const transliterate = (raw: string): string =>
  Array.from(raw.toLowerCase())
    .map((ch) => CYRILLIC_MAP[ch] ?? ch)
    .join('');

const exactMatch = (input: string): AirportCatalogueEntry | null => {
  const hit = AIRPORT_CATALOGUE.find(
    (entry) =>
      normalize(entry.canonicalName) === input ||
      entry.aliases.some((alias) => normalize(alias) === input),
  );
  return hit ?? null;
};

type FuzzyHit = Readonly<{ entry: AirportCatalogueEntry; distance: number; isCanonical: boolean }>;

const candidateDistance = (input: string, candidate: string): number =>
  levenshtein(input, normalize(candidate));

const bestEntryHit = (input: string, entry: AirportCatalogueEntry): FuzzyHit => {
  const canonicalDist = candidateDistance(input, entry.canonicalName);
  const aliasHits = entry.aliases.map((alias) => candidateDistance(input, alias));
  const aliasMin = aliasHits.reduce((m, d) => (d < m ? d : m), Number.POSITIVE_INFINITY);
  const useCanonical = canonicalDist <= aliasMin;
  return {
    entry,
    distance: Math.min(canonicalDist, aliasMin),
    isCanonical: useCanonical,
  };
};

const fuzzyMatch = (input: string): AirportCatalogueEntry | null => {
  if (input.length < 5) return null;
  const hits = AIRPORT_CATALOGUE.map((entry) => bestEntryHit(input, entry)).filter(
    (h) => h.distance <= 2,
  );
  if (hits.length === 0) return null;
  const best = hits.reduce((acc, h) => {
    if (h.distance < acc.distance) return h;
    if (h.distance === acc.distance && h.isCanonical && !acc.isCanonical) return h;
    return acc;
  });
  return best.entry;
};

const toResult = (entry: AirportCatalogueEntry, confidence: AirportConfidence): AirportResult => ({
  iata: entry.iata,
  default: entry.default,
  isMultiAirport: entry.iata.length > 1,
  confidence,
});

const tryMatch = (input: string): AirportResult | null => {
  const exact = exactMatch(input);
  if (exact) return toResult(exact, 'exact');
  const fuzzy = fuzzyMatch(input);
  if (fuzzy) return toResult(fuzzy, 'fuzzy');
  return null;
};

const isCountryOnly = (input: string): boolean => {
  const codeHit = AIRPORT_CATALOGUE.some((entry) => normalize(entry.country) === input);
  if (codeHit) return true;
  return Object.values(COUNTRY_NAMES).some((names) => names.some((n) => normalize(n) === input));
};

export const resolve = (rawInput: string): AirportResult => {
  if (!rawInput || rawInput.trim().length === 0) return UNRESOLVED;
  const normalized = normalize(rawInput);
  const direct = tryMatch(normalized);
  if (direct) return direct;
  if (HAS_CYRILLIC.test(rawInput)) {
    const transliterated = normalize(transliterate(rawInput));
    const viaTranslit = tryMatch(transliterated);
    if (viaTranslit) return viaTranslit;
  }
  if (isCountryOnly(normalized)) {
    return { ...UNRESOLVED, needsCity: true };
  }
  return UNRESOLVED;
};

const matchEntry = (rawInput: string): AirportCatalogueEntry | null => {
  const normalized = normalize(rawInput);
  const exact = exactMatch(normalized);
  if (exact) return exact;
  if (HAS_CYRILLIC.test(rawInput)) {
    const viaTranslit = exactMatch(normalize(transliterate(rawInput)));
    if (viaTranslit) return viaTranslit;
  }
  return fuzzyMatch(normalized);
};

export const resolveCountry = (rawInput: string): string | null => {
  const trimmed = (rawInput ?? '').trim();
  if (trimmed.length === 0) return null;
  const entry = matchEntry(trimmed);
  if (entry) return entry.country;
  const code = trimmed.toUpperCase();
  if (code.length === 2 && AIRPORT_CATALOGUE.some((e) => e.country === code)) return code;
  const normalized = normalize(trimmed);
  const named = Object.entries(COUNTRY_NAMES).find(([, names]) =>
    names.some((n) => normalize(n) === normalized),
  );
  return named ? named[0] : null;
};
