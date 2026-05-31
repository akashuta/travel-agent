import { AIRPORT_CATALOGUE, type AirportCatalogueEntry } from '../config/airports.js';
import { countryNameOf } from './country-names.js';

const entryForIata = (iata: string): AirportCatalogueEntry | null =>
  AIRPORT_CATALOGUE.find((entry) => entry.iata.includes(iata)) ?? null;

export const airportLabel = (iata: string): string => {
  const code = (iata ?? '').trim().toUpperCase();
  if (code.length === 0) return iata;
  const entry = entryForIata(code);
  if (!entry) return code;
  const country = countryNameOf(entry.country);
  const place = country ? `${entry.canonicalName}, ${country}` : entry.canonicalName;
  return `${place} (${code})`;
};
