import { AMERICAS_AIRPORTS } from './americas.js';
import { ASIA_PACIFIC_AIRPORTS } from './asia-pacific.js';
import { CIS_AIRPORTS, MIDDLE_EAST_AIRPORTS } from './cis-mideast.js';
import { EUROPE_EAST_AIRPORTS } from './europe.js';
import { EUROPE_WEST_AIRPORTS } from './europe-west.js';
import { MULTI_AIRPORT_CITIES } from './multi.js';
import type { AirportCatalogueEntry } from './types.js';

export type { AirportCatalogueEntry } from './types.js';

export const AIRPORT_CATALOGUE: readonly AirportCatalogueEntry[] = [
  ...MULTI_AIRPORT_CITIES,
  ...EUROPE_EAST_AIRPORTS,
  ...EUROPE_WEST_AIRPORTS,
  ...CIS_AIRPORTS,
  ...MIDDLE_EAST_AIRPORTS,
  ...ASIA_PACIFIC_AIRPORTS,
  ...AMERICAS_AIRPORTS,
];
