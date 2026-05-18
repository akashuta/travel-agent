import { describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import { buildDuffelClientWithSdk, type DuffelSdk } from '../../src/integrations/duffel.js';
import {
  parseIsoMinutes,
  rankSummaries,
  toSummary,
  type DuffelOfferLite,
} from '../../src/integrations/duffel-mapper.js';

const silent = (): pino.Logger =>
  pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

const makeOffer = (overrides: Partial<DuffelOfferLite> = {}): DuffelOfferLite => ({
  id: 'off_1',
  total_amount: '500.00',
  total_currency: 'USD',
  owner: { iata_code: 'BA', name: 'British Airways' },
  slices: [
    {
      origin: { iata_code: 'LHR' },
      destination: { iata_code: 'JFK' },
      duration: 'PT8H30M',
      segments: [
        {
          departing_at: '2026-06-15T09:00:00Z',
          arriving_at: '2026-06-15T17:30:00Z',
          origin: { iata_code: 'LHR' },
          destination: { iata_code: 'JFK' },
          marketing_carrier: { iata_code: 'BA', name: 'British Airways' },
        },
      ],
    },
  ],
  passengers: [
    {
      baggages: [
        { type: 'carry_on', quantity: 1 },
        { type: 'checked', quantity: 1 },
      ],
    },
  ],
  expires_at: '2026-06-15T10:00:00Z',
  ...overrides,
});

describe('duffel-mapper', () => {
  it('parses ISO durations', () => {
    expect(parseIsoMinutes('PT8H30M')).toBe(510);
    expect(parseIsoMinutes('P1DT2H')).toBe(24 * 60 + 120);
    expect(parseIsoMinutes('')).toBe(0);
    expect(parseIsoMinutes(null)).toBe(0);
  });

  it('summarises a single-segment offer', () => {
    const summary = toSummary(makeOffer());
    expect(summary.carrierIata).toBe('BA');
    expect(summary.carrierName).toBe('British Airways');
    expect(summary.priceAmount).toBe(500);
    expect(summary.priceCurrency).toBe('USD');
    expect(summary.durationMinutes).toBe(510);
    expect(summary.segments).toBe(1);
    expect(summary.stops).toBe(0);
    expect(summary.origin).toBe('LHR');
    expect(summary.destination).toBe('JFK');
    expect(summary.summary).toContain('LHR→JFK');
    expect(summary.operatingCarriers).toEqual(['British Airways']);
  });

  it('surfaces operating carrier when distinct from marketing carrier', () => {
    const summary = toSummary(
      makeOffer({
        slices: [
          {
            origin: { iata_code: 'LHR' },
            destination: { iata_code: 'JFK' },
            duration: 'PT8H',
            segments: [
              {
                departing_at: 'x',
                arriving_at: 'y',
                origin: { iata_code: 'LHR' },
                destination: { iata_code: 'JFK' },
                marketing_carrier: { iata_code: 'BA', name: 'British Airways' },
                operating_carrier: { iata_code: 'AA', name: 'American Airlines' },
              },
            ],
          },
        ],
      }),
    );
    expect(summary.operatingCarriers).toEqual(['American Airlines']);
  });

  it('summarises a multi-slice offer with stops', () => {
    const offer = makeOffer({
      slices: [
        {
          origin: { iata_code: 'LHR' },
          destination: { iata_code: 'JFK' },
          duration: 'PT10H',
          segments: [
            {
              departing_at: '2026-06-15T09:00:00Z',
              arriving_at: '2026-06-15T13:00:00Z',
              origin: { iata_code: 'LHR' },
              destination: { iata_code: 'CDG' },
              marketing_carrier: { iata_code: 'AF', name: 'Air France' },
            },
            {
              departing_at: '2026-06-15T15:00:00Z',
              arriving_at: '2026-06-15T19:00:00Z',
              origin: { iata_code: 'CDG' },
              destination: { iata_code: 'JFK' },
              marketing_carrier: { iata_code: 'AF', name: 'Air France' },
            },
          ],
        },
        {
          origin: { iata_code: 'JFK' },
          destination: { iata_code: 'LHR' },
          duration: 'PT8H',
          segments: [
            {
              departing_at: '2026-06-22T18:00:00Z',
              arriving_at: '2026-06-23T06:00:00Z',
              origin: { iata_code: 'JFK' },
              destination: { iata_code: 'LHR' },
              marketing_carrier: { iata_code: 'AF', name: 'Air France' },
            },
          ],
        },
      ],
    });
    const summary = toSummary(offer);
    expect(summary.segments).toBe(3);
    expect(summary.stops).toBe(1);
    expect(summary.durationMinutes).toBe(18 * 60);
    expect(summary.returnDeparture).toBe('2026-06-22T18:00:00Z');
  });

  it('ranks by price then duration', () => {
    const cheap = toSummary(makeOffer({ id: 'a', total_amount: '300.00' }));
    const expensive = toSummary(makeOffer({ id: 'b', total_amount: '600.00' }));
    const cheapButLong = toSummary(
      makeOffer({
        id: 'c',
        total_amount: '300.00',
        slices: [
          {
            origin: { iata_code: 'LHR' },
            destination: { iata_code: 'JFK' },
            duration: 'PT20H',
            segments: [
              {
                departing_at: 'x',
                arriving_at: 'y',
                origin: { iata_code: 'LHR' },
                destination: { iata_code: 'JFK' },
                marketing_carrier: { iata_code: 'BA', name: 'British Airways' },
              },
            ],
          },
        ],
      }),
    );
    const ranked = rankSummaries([expensive, cheapButLong, cheap], 3);
    expect(ranked.map((r) => r.searchOfferId)).toEqual(['a', 'c', 'b']);
  });

  it('toSummary populates outboundSegments from outbound slice', () => {
    const offer = makeOffer({
      slices: [
        {
          origin: { iata_code: 'LHR' },
          destination: { iata_code: 'JFK' },
          duration: 'PT10H',
          segments: [
            {
              departing_at: '2026-06-15T09:00:00Z',
              arriving_at: '2026-06-15T13:00:00Z',
              origin: { iata_code: 'LHR' },
              destination: { iata_code: 'CDG' },
              marketing_carrier: { iata_code: 'AF', name: 'Air France' },
            },
            {
              departing_at: '2026-06-15T15:00:00Z',
              arriving_at: '2026-06-15T19:00:00Z',
              origin: { iata_code: 'CDG' },
              destination: { iata_code: 'JFK' },
              marketing_carrier: { iata_code: 'AF', name: 'Air France' },
            },
          ],
        },
      ],
    });
    const s = toSummary(offer);
    expect(s.outboundSegments).toHaveLength(2);
    expect(s.outboundSegments[0]).toEqual({
      departIata: 'LHR',
      arriveIata: 'CDG',
      departAt: '2026-06-15T09:00:00Z',
      arriveAt: '2026-06-15T13:00:00Z',
    });
    expect(s.outboundSegments[1]?.departIata).toBe('CDG');
    expect(s.outboundSegments[1]?.arriveIata).toBe('JFK');
  });

  it('toSummary populates returnSegments from return slice', () => {
    const offer = makeOffer({
      slices: [
        {
          origin: { iata_code: 'LHR' },
          destination: { iata_code: 'JFK' },
          duration: 'PT8H',
          segments: [
            {
              departing_at: '2026-06-15T09:00:00Z',
              arriving_at: '2026-06-15T17:00:00Z',
              origin: { iata_code: 'LHR' },
              destination: { iata_code: 'JFK' },
              marketing_carrier: { iata_code: 'BA', name: 'British Airways' },
            },
          ],
        },
        {
          origin: { iata_code: 'JFK' },
          destination: { iata_code: 'LHR' },
          duration: 'PT8H',
          segments: [
            {
              departing_at: '2026-06-22T18:00:00Z',
              arriving_at: '2026-06-23T02:00:00Z',
              origin: { iata_code: 'JFK' },
              destination: { iata_code: 'LHR' },
              marketing_carrier: { iata_code: 'BA', name: 'British Airways' },
            },
          ],
        },
      ],
    });
    const s = toSummary(offer);
    expect(s.outboundSegments).toHaveLength(1);
    expect(s.returnSegments).toHaveLength(1);
    expect(s.returnSegments[0]).toEqual({
      departIata: 'JFK',
      arriveIata: 'LHR',
      departAt: '2026-06-22T18:00:00Z',
      arriveAt: '2026-06-23T02:00:00Z',
    });
  });

  it('toSummary one-way offer has empty returnSegments', () => {
    const s = toSummary(makeOffer());
    expect(s.outboundSegments).toHaveLength(1);
    expect(s.returnSegments).toEqual([]);
  });

  it('toSummary carryOnIncluded=true when passenger has carry_on quantity > 0', () => {
    const s = toSummary(
      makeOffer({
        passengers: [{ baggages: [{ type: 'carry_on', quantity: 1 }] }],
      }),
    );
    expect(s.carryOnIncluded).toBe(true);
    expect(s.checkedBagsIncluded).toBe(false);
  });

  it('toSummary checkedBagsIncluded=true when passenger has checked quantity > 0', () => {
    const s = toSummary(
      makeOffer({
        passengers: [{ baggages: [{ type: 'checked', quantity: 2 }] }],
      }),
    );
    expect(s.checkedBagsIncluded).toBe(true);
    expect(s.carryOnIncluded).toBe(false);
  });

  it('toSummary carryOnIncluded=false when no passengers field', () => {
    const s = toSummary(makeOffer({ passengers: undefined }));
    expect(s.carryOnIncluded).toBe(false);
    expect(s.checkedBagsIncluded).toBe(false);
  });

  it('toSummary carryOnIncluded=false when baggage quantity is 0', () => {
    const s = toSummary(
      makeOffer({
        passengers: [
          {
            baggages: [
              { type: 'carry_on', quantity: 0 },
              { type: 'checked', quantity: 0 },
            ],
          },
        ],
      }),
    );
    expect(s.carryOnIncluded).toBe(false);
    expect(s.checkedBagsIncluded).toBe(false);
  });
});

describe('duffel client', () => {
  it('searchFlights sends slices and returns summaries', async () => {
    const create = vi.fn(async (_body: unknown) => ({
      data: { id: 'orq_1', offers: [makeOffer({ id: 'a', total_amount: '600' }), makeOffer({ id: 'b', total_amount: '400' })] },
    }));
    const sdk = {
      offerRequests: { create },
      offers: { get: vi.fn() },
    } as unknown as DuffelSdk;
    const client = buildDuffelClientWithSdk(sdk, silent());
    const res = await client.searchFlights({
      origin: 'LHR',
      destination: 'JFK',
      departureDate: '2026-06-15',
      returnDate: '2026-06-22',
    });
    expect(create).toHaveBeenCalledTimes(1);
    const sent = create.mock.calls[0]?.[0] as { slices: unknown[]; passengers: unknown[]; cabin_class: string; return_offers: boolean };
    expect(sent.slices).toHaveLength(2);
    expect(sent.passengers).toEqual([{ type: 'adult' }]);
    expect(sent.cabin_class).toBe('economy');
    expect(sent.return_offers).toBe(true);
    expect(res.offerRequestId).toBe('orq_1');
    expect(res.summaries.map((s) => s.searchOfferId)).toEqual(['b', 'a']);
  });

  it('getOffer maps the snapshot and returns null on failure', async () => {
    const get = vi
      .fn(async (id: string) => {
        if (id === 'bad') throw new Error('boom');
        return { data: makeOffer({ id }) };
      });
    const sdk = {
      offerRequests: { create: vi.fn() },
      offers: { get },
    } as unknown as DuffelSdk;
    const client = buildDuffelClientWithSdk(sdk, silent());
    const ok = await client.getOffer('off_2');
    expect(ok?.offerId).toBe('off_2');
    expect(ok?.totalAmount).toBe(500);
    expect(ok?.totalCurrency).toBe('USD');
    const miss = await client.getOffer('bad');
    expect(miss).toBeNull();
  });
});
