import { AIRPORT_CATALOGUE } from '../../config/airports.js';
import { resolve as resolveAirport } from '../../services/airport-resolver.js';

const byDefault: ReadonlyMap<string, string> = new Map(
  AIRPORT_CATALOGUE.map((entry) => [entry.default, entry.country]),
);

export const resolveDestinationCountry = (raw: string): string | null => {
  if (!raw || raw.trim().length === 0) return null;
  const result = resolveAirport(raw);
  if (result.confidence === 'unresolved' || result.default === null) return null;
  return byDefault.get(result.default) ?? null;
};
