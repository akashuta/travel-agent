import { describe, it, expect } from 'vitest';
import { toSummary } from '../../src/integrations/duffel-mapper.js';

const offer = {
  id: 'off_1',
  total_amount: '420.00',
  total_currency: 'USD',
  owner: { iata_code: 'IB', name: 'Iberia' },
  slices: [
    {
      origin: { iata_code: 'MAD' },
      destination: { iata_code: 'TLV' },
      duration: 'PT5H',
      segments: [
        {
          departing_at: '2026-06-01T08:00:00Z',
          arriving_at: '2026-06-01T13:00:00Z',
          origin: { iata_code: 'MAD', iata_country_code: 'ES' },
          destination: { iata_code: 'TLV', iata_country_code: 'IL' },
          marketing_carrier: { iata_code: 'IB', name: 'Iberia' },
          marketing_carrier_flight_number: '3456',
        },
      ],
    },
  ],
};

describe('toSummary — flight number', () => {
  it('captures the marketing flight number from the first outbound segment', () => {
    expect(toSummary(offer as never).flightNumber).toBe('IB3456');
  });

  it('captures the arrival country per segment (for transit visa checks)', () => {
    expect(toSummary(offer as never).outboundSegments[0]?.arriveCountry).toBe('IL');
  });

  it('omits flightNumber when the segment has no flight number', () => {
    const noFn = {
      ...offer,
      slices: [
        {
          ...offer.slices[0],
          segments: [{ ...offer.slices[0]!.segments[0], marketing_carrier_flight_number: undefined }],
        },
      ],
    };
    expect(toSummary(noFn as never).flightNumber).toBeUndefined();
  });
});
