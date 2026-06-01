import type { preHandlerAsyncHookHandler } from 'fastify';
import type { DevRouteHost } from '../dev-bookings.js';
import { AIRPORT_CATALOGUE } from '../../config/airports.js';

export type AirportsRoutesDeps = Readonly<{ guard: preHandlerAsyncHookHandler }>;

const AIRPORTS = AIRPORT_CATALOGUE.map((e) => ({
  city: e.canonicalName,
  country: e.country,
  iata: e.iata,
}));

export const registerAirportsRoutes = (app: DevRouteHost, deps: AirportsRoutesDeps): void => {
  app.get('/api/airports', { preHandler: deps.guard }, async () => ({ airports: AIRPORTS }));
};
