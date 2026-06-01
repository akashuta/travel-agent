import { sanitizeText } from '../utils/sanitize.js';

export type DuffelSegmentLite = Readonly<{
  departing_at: string;
  arriving_at: string;
  origin: { iata_code: string; iata_country_code?: string };
  destination: { iata_code: string; iata_country_code?: string };
  marketing_carrier: { iata_code: string; name?: string };
  marketing_carrier_flight_number?: string;
  operating_carrier?: { iata_code?: string; name?: string };
}>;

export type DuffelSliceLite = Readonly<{
  origin: { iata_code: string };
  destination: { iata_code: string };
  duration: string | null;
  segments: ReadonlyArray<DuffelSegmentLite>;
}>;

export type DuffelPassengerBaggageLite = Readonly<{
  type: 'carry_on' | 'checked';
  quantity: number;
}>;

export type DuffelPassengerLite = Readonly<{
  baggages?: ReadonlyArray<DuffelPassengerBaggageLite>;
}>;

export type DuffelOfferLite = Readonly<{
  id: string;
  total_amount: string;
  total_currency: string;
  owner?: { iata_code?: string; name?: string };
  slices: ReadonlyArray<DuffelSliceLite>;
  passengers?: ReadonlyArray<DuffelPassengerLite>;
  expires_at?: string;
}>;

export type DuffelSegmentSummary = Readonly<{
  departIata: string;
  arriveIata: string;
  arriveCountry?: string;
  departAt: string;
  arriveAt: string;
}>;

export type DuffelOptionSummary = Readonly<{
  carrierIata: string;
  carrierName: string | null;
  flightNumber?: string;
  operatingCarriers: readonly string[];
  priceAmount: number;
  priceCurrency: string;
  durationMinutes: number;
  segments: number;
  stops: number;
  outboundDeparture: string;
  outboundArrival: string;
  returnDeparture: string | null;
  returnArrival: string | null;
  origin: string;
  destination: string;
  summary: string;
  searchOfferId: string;
  searchOfferExpiresAt: string | null;
  carryOnIncluded: boolean;
  checkedBagsIncluded: boolean;
  outboundSegments: readonly DuffelSegmentSummary[];
  returnSegments: readonly DuffelSegmentSummary[];
}>;

const ISO_DURATION = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?)?$/;

export const parseIsoMinutes = (iso: string | null): number => {
  if (!iso) return 0;
  const m = ISO_DURATION.exec(iso);
  if (!m) return 0;
  const d = Number.parseInt(m[1] ?? '0', 10);
  const h = Number.parseInt(m[2] ?? '0', 10);
  const min = Number.parseInt(m[3] ?? '0', 10);
  return d * 24 * 60 + h * 60 + min;
};

const totalMinutes = (slices: ReadonlyArray<DuffelSliceLite>): number =>
  slices.reduce<number>((acc, slice) => acc + parseIsoMinutes(slice.duration), 0);

const totalSegments = (slices: ReadonlyArray<DuffelSliceLite>): number =>
  slices.reduce<number>((acc, slice) => acc + slice.segments.length, 0);

const totalStops = (slices: ReadonlyArray<DuffelSliceLite>): number =>
  slices.reduce<number>((acc, slice) => acc + Math.max(0, slice.segments.length - 1), 0);

const sliceEndpoints = (
  slice: DuffelSliceLite | undefined,
): { departure: string | null; arrival: string | null } => {
  if (!slice || slice.segments.length === 0) return { departure: null, arrival: null };
  const first = slice.segments[0];
  const last = slice.segments[slice.segments.length - 1];
  return {
    departure: first ? first.departing_at : null,
    arrival: last ? last.arriving_at : null,
  };
};

const formatRoute = (slices: ReadonlyArray<DuffelSliceLite>): string =>
  slices
    .map((slice) => `${slice.origin.iata_code}→${slice.destination.iata_code}`)
    .join(' / ');

const formatSummary = (offer: DuffelOfferLite, route: string, minutes: number): string => {
  const carrierName = sanitizeText(offer.owner?.name ?? offer.owner?.iata_code ?? '', 64);
  const dur = `${Math.floor(minutes / 60)}h${minutes % 60}m`;
  const price = `${offer.total_amount} ${offer.total_currency}`;
  return sanitizeText(`${carrierName} ${route} ${dur} ${price}`, 200);
};

const operatingCarriers = (slices: ReadonlyArray<DuffelSliceLite>): readonly string[] => {
  const names = slices.flatMap((slice) =>
    slice.segments.map((segment) => {
      const op = segment.operating_carrier;
      return op?.name ?? op?.iata_code ?? segment.marketing_carrier.name ?? segment.marketing_carrier.iata_code;
    }),
  );
  const deduped = Array.from(new Set(names.filter((n): n is string => Boolean(n))));
  return deduped.map((n) => sanitizeText(n, 64));
};

const summariseSegment = (s: DuffelSegmentLite): DuffelSegmentSummary => ({
  departIata: sanitizeText(s.origin.iata_code, 8),
  arriveIata: sanitizeText(s.destination.iata_code, 8),
  ...(s.destination.iata_country_code
    ? { arriveCountry: sanitizeText(s.destination.iata_country_code, 2).toUpperCase() }
    : {}),
  departAt: s.departing_at,
  arriveAt: s.arriving_at,
});

const summariseSegments = (
  slice: DuffelSliceLite | undefined,
): readonly DuffelSegmentSummary[] =>
  slice ? slice.segments.map(summariseSegment) : [];

export const toSummary = (offer: DuffelOfferLite): DuffelOptionSummary => {
  const outbound = offer.slices[0];
  const inbound = offer.slices.length > 1 ? offer.slices[offer.slices.length - 1] : undefined;
  const outboundPoints = sliceEndpoints(outbound);
  const inboundPoints = inbound ? sliceEndpoints(inbound) : { departure: null, arrival: null };
  const minutes = totalMinutes(offer.slices);
  const route = formatRoute(offer.slices);
  const baggages = offer.passengers?.[0]?.baggages ?? [];
  const carryOnIncluded = baggages.some((b) => b.type === 'carry_on' && b.quantity > 0);
  const checkedBagsIncluded = baggages.some((b) => b.type === 'checked' && b.quantity > 0);
  const firstSeg = outbound?.segments[0];
  const flightNumber = firstSeg?.marketing_carrier_flight_number
    ? sanitizeText(`${firstSeg.marketing_carrier.iata_code}${firstSeg.marketing_carrier_flight_number}`, 16)
    : undefined;
  return Object.freeze({
    carrierIata: sanitizeText(offer.owner?.iata_code ?? '', 8),
    carrierName: offer.owner?.name ? sanitizeText(offer.owner.name, 64) : null,
    ...(flightNumber ? { flightNumber } : {}),
    operatingCarriers: operatingCarriers(offer.slices),
    priceAmount: Number.parseFloat(offer.total_amount),
    priceCurrency: sanitizeText(offer.total_currency, 8),
    durationMinutes: minutes,
    segments: totalSegments(offer.slices),
    stops: totalStops(offer.slices),
    outboundDeparture: outboundPoints.departure ?? '',
    outboundArrival: outboundPoints.arrival ?? '',
    returnDeparture: inbound ? inboundPoints.departure : null,
    returnArrival: inbound ? inboundPoints.arrival : null,
    origin: outbound?.origin.iata_code ?? '',
    destination: outbound?.destination.iata_code ?? '',
    summary: formatSummary(offer, route, minutes),
    searchOfferId: sanitizeText(offer.id, 64),
    searchOfferExpiresAt: offer.expires_at ?? null,
    carryOnIncluded,
    checkedBagsIncluded,
    outboundSegments: summariseSegments(outbound),
    returnSegments: summariseSegments(inbound),
  });
};

const compareByPriceThenDuration = (a: DuffelOptionSummary, b: DuffelOptionSummary): number =>
  a.priceAmount !== b.priceAmount
    ? a.priceAmount - b.priceAmount
    : a.durationMinutes - b.durationMinutes;

export const rankSummaries = (
  summaries: ReadonlyArray<DuffelOptionSummary>,
  limit: number,
): readonly DuffelOptionSummary[] =>
  [...summaries].sort(compareByPriceThenDuration).slice(0, Math.max(0, limit));
