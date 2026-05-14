import { Duffel } from '@duffel/api';
import type { Env } from '../config/env.js';
import type { Logger } from '../utils/logger.js';
import {
  rankSummaries,
  toSummary,
  type DuffelOfferLite,
  type DuffelOptionSummary,
} from './duffel-mapper.js';

export type CabinClass = 'economy' | 'premium_economy' | 'business' | 'first';

export type DuffelSearchParams = Readonly<{
  origin: string;
  destination: string;
  departureDate: string;
  returnDate?: string;
  returnOrigin?: string;
  returnDestination?: string;
  maxConnections?: number;
  cabinClass?: CabinClass;
  passengers?: number;
  limit?: number;
}>;

export type DuffelSearchResult = Readonly<{
  offerRequestId: string;
  summaries: readonly DuffelOptionSummary[];
  fetchedAt: string;
}>;

export type DuffelOfferSnapshot = Readonly<{
  offerId: string;
  totalAmount: number;
  totalCurrency: string;
  expiresAt: string | null;
}>;

export type DuffelClient = Readonly<{
  searchFlights: (params: DuffelSearchParams) => Promise<DuffelSearchResult>;
  getOffer: (offerId: string) => Promise<DuffelOfferSnapshot | null>;
}>;

export type DuffelSdk = Pick<InstanceType<typeof Duffel>, 'offerRequests' | 'offers'>;

const DEFAULT_LIMIT = 3;
const DEFAULT_CABIN: CabinClass = 'economy';

type SliceInput = Readonly<{ origin: string; destination: string; departure_date: string }>;

const buildSlices = (p: DuffelSearchParams): readonly SliceInput[] => {
  const outbound: SliceInput = {
    origin: p.origin,
    destination: p.destination,
    departure_date: p.departureDate,
  };
  if (!p.returnDate) return [outbound];
  const inbound: SliceInput = {
    origin: p.returnOrigin ?? p.destination,
    destination: p.returnDestination ?? p.origin,
    departure_date: p.returnDate,
  };
  return [outbound, inbound];
};

const buildPassengers = (n: number | undefined): readonly Readonly<{ type: 'adult' }>[] => {
  const count = Math.max(1, n ?? 1);
  return Array.from({ length: count }, () => ({ type: 'adult' as const }));
};

type SdkDeps = Readonly<{ sdk: DuffelSdk; logger: Logger }>;

const searchFlights =
  (deps: SdkDeps) =>
  async (params: DuffelSearchParams): Promise<DuffelSearchResult> => {
    const limit = params.limit ?? DEFAULT_LIMIT;
    const requestBody = {
      slices: buildSlices(params),
      passengers: buildPassengers(params.passengers),
      cabin_class: params.cabinClass ?? DEFAULT_CABIN,
      return_offers: true,
      ...(params.maxConnections === undefined ? {} : { max_connections: params.maxConnections }),
    };
    const created = await deps.sdk.offerRequests.create(
      requestBody as unknown as Parameters<DuffelSdk['offerRequests']['create']>[0],
    );
    const offerRequestId = created.data.id;
    const rawOffers = (created.data.offers ?? []) as unknown as readonly DuffelOfferLite[];
    const summaries = rankSummaries(rawOffers.map(toSummary), limit);
    deps.logger.info(
      {
        event: 'duffel.search',
        offerRequestId,
        offersReturned: summaries.length,
        cheapestUsd: summaries[0]?.priceAmount ?? null,
      },
      'duffel offer-request created',
    );
    return Object.freeze({
      offerRequestId,
      summaries,
      fetchedAt: new Date().toISOString(),
    });
  };

const getOffer =
  (deps: SdkDeps) =>
  async (offerId: string): Promise<DuffelOfferSnapshot | null> => {
    try {
      const res = await deps.sdk.offers.get(offerId);
      const data = res.data as unknown as DuffelOfferLite;
      return Object.freeze({
        offerId: data.id,
        totalAmount: Number.parseFloat(data.total_amount),
        totalCurrency: data.total_currency,
        expiresAt: data.expires_at ?? null,
      });
    } catch (err) {
      deps.logger.warn(
        { event: 'duffel.offer.miss', offerId, err: err instanceof Error ? err.message : String(err) },
        'duffel offer fetch failed',
      );
      return null;
    }
  };

export const buildDuffelClient = (
  env: Pick<Env, 'DUFFEL_API_KEY'>,
  logger: Logger,
): DuffelClient => {
  const sdk = new Duffel({ token: env.DUFFEL_API_KEY }) as unknown as DuffelSdk;
  return buildDuffelClientWithSdk(sdk, logger);
};

export const buildDuffelClientWithSdk = (sdk: DuffelSdk, logger: Logger): DuffelClient => {
  const deps: SdkDeps = Object.freeze({ sdk, logger });
  return Object.freeze({
    searchFlights: searchFlights(deps),
    getOffer: getOffer(deps),
  });
};

export type { DuffelOptionSummary };
