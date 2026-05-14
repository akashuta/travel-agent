import type { Env } from '../config/env.js';
import type { Logger } from '../utils/logger.js';
import visaRequirements from '../config/visa-requirements.json' with { type: 'json' };

export type VisaStatus = 'no_visa' | 'e_visa' | 'visa_on_arrival' | 'full_visa' | 'unknown';
export type VisaSource = 'sherpa' | 'static-mapping';

export type VisaCheckOutcome = Readonly<{
  status: VisaStatus;
  source: VisaSource;
  passport: string;
  destination: string;
  details: string | null;
  applyLink: string | null;
}>;

export type VisaChecker = Readonly<{
  checkVisa: (
    passportCountry: string,
    destinationCountry: string,
    transitCountries?: readonly string[],
  ) => Promise<VisaCheckOutcome>;
}>;

type StaticRule = Readonly<{ passport: string; destination: string; result: VisaStatus }>;

type StaticMapping = Readonly<{
  version: string;
  rules: readonly StaticRule[];
  airportToCountry: Readonly<Record<string, string>>;
}>;

const SEVERITY: Readonly<Record<VisaStatus, number>> = Object.freeze({
  no_visa: 0,
  e_visa: 1,
  visa_on_arrival: 2,
  full_visa: 3,
  unknown: 4,
});

const STATIC: StaticMapping = visaRequirements as unknown as StaticMapping;

const buildRuleIndex = (
  m: StaticMapping,
): ReadonlyMap<string, VisaStatus> =>
  new Map(m.rules.map((r) => [`${r.passport.toUpperCase()}:${r.destination.toUpperCase()}`, r.result]));

const RULE_INDEX = buildRuleIndex(STATIC);

const AIRPORT_INDEX: ReadonlyMap<string, string> = new Map(
  Object.entries(STATIC.airportToCountry).map(([k, v]) => [k.toUpperCase(), v.toUpperCase()]),
);

const resolveCountry = (codeOrAirport: string): string => {
  const upper = codeOrAirport.toUpperCase();
  return upper.length === 3 ? AIRPORT_INDEX.get(upper) ?? upper : upper;
};

const ruleFor = (passport: string, destination: string): VisaStatus =>
  RULE_INDEX.get(`${passport.toUpperCase()}:${resolveCountry(destination)}`) ?? 'unknown';

const maxStatus = (a: VisaStatus, b: VisaStatus): VisaStatus =>
  SEVERITY[a] >= SEVERITY[b] ? a : b;

export const checkStatic = (
  passport: string,
  destination: string,
  transits: readonly string[] = [],
): VisaCheckOutcome => {
  const direct = ruleFor(passport, destination);
  const overall = transits.reduce<VisaStatus>(
    (acc, hub) => maxStatus(acc, ruleFor(passport, hub)),
    direct,
  );
  return Object.freeze({
    status: overall,
    source: 'static-mapping',
    passport: passport.toUpperCase(),
    destination: destination.toUpperCase(),
    details:
      overall === 'unknown'
        ? 'Visa requirement could not be verified automatically. Please check manually.'
        : null,
    applyLink: null,
  });
};

type SherpaApiResponse = Readonly<{
  status?: VisaStatus;
  details?: string;
  apply_link?: string;
}>;

const SHERPA_BASE_URL = 'https://requirements-api.sherpa.com/v3';

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

type SherpaDeps = Readonly<{
  apiKey: string;
  fetchImpl: FetchLike;
  baseUrl: string;
  logger: Logger;
}>;

const callSherpa = async (
  deps: SherpaDeps,
  passport: string,
  destination: string,
): Promise<VisaCheckOutcome | null> => {
  const url = `${deps.baseUrl}/check?passport=${encodeURIComponent(passport)}&destination=${encodeURIComponent(destination)}`;
  try {
    const res = await deps.fetchImpl(url, {
      headers: { Authorization: `Bearer ${deps.apiKey}`, Accept: 'application/json' },
    });
    if (!res.ok) {
      deps.logger.warn({ event: 'sherpa.http', status: res.status }, 'sherpa non-200');
      return null;
    }
    const body = (await res.json()) as SherpaApiResponse;
    if (!body.status) return null;
    return Object.freeze({
      status: body.status,
      source: 'sherpa',
      passport: passport.toUpperCase(),
      destination: destination.toUpperCase(),
      details: body.details ?? null,
      applyLink: body.apply_link ?? null,
    });
  } catch (err) {
    deps.logger.warn(
      { event: 'sherpa.error', err: err instanceof Error ? err.message : String(err) },
      'sherpa request failed',
    );
    return null;
  }
};

export type VisaCheckerDeps = Readonly<{
  env: Pick<Env, 'SHERPA_ENABLED' | 'SHERPA_API_KEY'>;
  logger: Logger;
  fetchImpl?: FetchLike;
  baseUrl?: string;
}>;

export const buildVisaChecker = (deps: VisaCheckerDeps): VisaChecker => ({
  checkVisa: async (passport, destination, transits) => {
    const fallback = checkStatic(passport, destination, transits ?? []);
    if (!deps.env.SHERPA_ENABLED || !deps.env.SHERPA_API_KEY) return fallback;
    const sherpa = await callSherpa(
      {
        apiKey: deps.env.SHERPA_API_KEY,
        fetchImpl: deps.fetchImpl ?? fetch,
        baseUrl: deps.baseUrl ?? SHERPA_BASE_URL,
        logger: deps.logger,
      },
      passport,
      destination,
    );
    if (!sherpa) return fallback;
    const transitFloor = (transits ?? []).reduce<VisaStatus>(
      (acc, hub) => maxStatus(acc, ruleFor(passport, hub)),
      'no_visa',
    );
    return maxStatus(sherpa.status, transitFloor) === sherpa.status
      ? sherpa
      : Object.freeze({ ...sherpa, status: transitFloor, details: null, applyLink: null });
  },
});
