import type { Booking as StateBooking } from '../../graph/state.js';
import type { DuffelSearchParams } from '../../integrations/duffel.js';
import type { AirportResult } from '../../services/airport-resolver.js';

export type ResolvedLegs = Readonly<{
  outboundOrigins: readonly string[];
  outboundDestination: string;
  returnOrigin: string;
  returnDestination: string;
  hasReturn: boolean;
}>;

export type ResolveResult =
  | Readonly<{ kind: 'ok'; legs: ResolvedLegs }>
  | Readonly<{ kind: 'unresolved'; city: string }>;

const okIatas = (r: AirportResult): readonly string[] | null =>
  r.confidence === 'unresolved' || r.iata.length === 0 ? null : r.iata;

const defaultIata = (r: AirportResult): string | null => {
  const iatas = okIatas(r);
  if (!iatas) return null;
  return r.default ?? iatas[0] ?? null;
};

export const resolveLegs = (
  booking: StateBooking,
  resolve: (input: string) => AirportResult,
): ResolveResult => {
  const departure = resolve(booking.departureCity);
  const departureIatas = okIatas(departure);
  if (!departureIatas) return { kind: 'unresolved', city: booking.departureCity };
  const destination = resolve(booking.destination);
  const destinationDefault = defaultIata(destination);
  if (!destinationDefault) return { kind: 'unresolved', city: booking.destination };
  const returnCity = booking.returnCity ?? booking.departureCity;
  const returnSide = booking.returnCity ? resolve(returnCity) : departure;
  const returnDefault = defaultIata(returnSide);
  if (!returnDefault) return { kind: 'unresolved', city: returnCity };
  return {
    kind: 'ok',
    legs: {
      outboundOrigins: departureIatas,
      outboundDestination: destinationDefault,
      returnOrigin: destinationDefault,
      returnDestination: returnDefault,
      hasReturn: Boolean(booking.dates.return),
    },
  };
};

export const buildParams = (
  booking: StateBooking,
  legs: ResolvedLegs,
): readonly DuffelSearchParams[] => {
  const departureDate = booking.dates.from;
  const returnDate = booking.dates.return ?? null;
  return legs.outboundOrigins.map((origin) => ({
    origin,
    destination: legs.outboundDestination,
    departureDate,
    ...(legs.hasReturn && returnDate
      ? {
          returnDate,
          returnOrigin: legs.returnOrigin,
          returnDestination: legs.returnDestination,
        }
      : {}),
    maxConnections: 1,
    cabinClass: 'economy' as const,
    passengers: 1,
    limit: 5,
  }));
};

export const summariseParams = (params: readonly DuffelSearchParams[]): string => {
  const origins = Array.from(new Set(params.map((p) => p.origin))).join(',');
  const dest = params[0]?.destination ?? '?';
  const date = params[0]?.departureDate ?? '?';
  const ret = params[0]?.returnDate ?? null;
  const tail = ret ? ` ↔ ${ret}` : '';
  return `${origins}→${dest} ${date}${tail}`;
};
