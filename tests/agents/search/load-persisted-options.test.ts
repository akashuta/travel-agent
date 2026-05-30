import { describe, expect, it } from 'vitest';
import { freshTempDb, sampleBooking } from '../../db/helpers.js';
import { insertBooking } from '../../../src/db/queries.js';
import { insertSearch, insertSummaries } from '../../../src/db/flight-search.js';
import { loadPersistedFlightOptions } from '../../../src/agents/search/shared.js';

const summary = {
  origin: 'KBP', destination: 'LIS', carrierIata: 'LO', carrierName: 'LOT',
  priceAmount: 500, durationMinutes: 200, segments: 1, stops: 0,
  outboundDeparture: '2026-07-01T08:00:00Z', outboundArrival: '2026-07-01T11:20:00Z',
};

describe('loadPersistedFlightOptions', () => {
  it('rebuilds FlightOptions from the latest search summaries (rank order)', () => {
    const { db } = freshTempDb();
    const { bookingId } = insertBooking(db, sampleBooking({ bookingId: 'bk-1' }));
    const search = insertSearch(db, { id: 'srch-1', bookingId, paramsJson: '[]', source: 'initial', createdAt: '2026-05-14T10:00:00.000Z' });
    insertSummaries(db, [{
      id: 'opt-1', searchId: search.id, rank: 1, airline: 'LOT', flightNumber: 'LO',
      departIata: 'KBP', arriveIata: 'LIS', departAt: summary.outboundDeparture, arriveAt: summary.outboundArrival,
      segments: 1, baggageOutbound: 'carry-on', baggageReturn: 'none', priceUsd: 500,
      routeJson: JSON.stringify(['KBP', 'LIS']), rawSummaryJson: JSON.stringify(summary),
    }]);

    const options = loadPersistedFlightOptions(db, bookingId);

    expect(options).toHaveLength(1);
    expect(options[0]).toMatchObject({ id: 'opt-1', carrier: 'LOT', priceUsd: 500, segments: 1 });
  });

  it('returns [] when there is no search for the booking', () => {
    const { db } = freshTempDb();
    expect(loadPersistedFlightOptions(db, 'missing')).toEqual([]);
  });
});
