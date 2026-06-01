import { describe, expect, it } from 'vitest';
import { filterSummaries, topThree } from '../../../src/agents/search/filter-sort.js';
import type { DuffelSegmentSummary } from '../../../src/integrations/duffel-mapper.js';
import { buildBooking, summary } from './_harness.js';

const seg = (
  departIata: string,
  arriveIata: string,
  departAt: string,
  arriveAt: string,
): DuffelSegmentSummary => ({ departIata, arriveIata, departAt, arriveAt });

describe('filter-sort.filterSummaries — baggage', () => {
  it('rejects offers without carry-on when booking.baggageOutbound=carry-on', () => {
    const booking = buildBooking({ baggageOutbound: 'carry-on', baggageReturn: 'carry-on' });
    const s = summary({ carryOnIncluded: false, checkedBagsIncluded: false });
    expect(filterSummaries([s], booking)).toEqual([]);
  });

  it('rejects offers without checked bags when booking.baggageOutbound=checked', () => {
    const booking = buildBooking({ baggageOutbound: 'checked', baggageReturn: 'checked' });
    const s = summary({ carryOnIncluded: true, checkedBagsIncluded: false });
    expect(filterSummaries([s], booking)).toEqual([]);
  });

  it('accepts offers with bags when booking.baggageOutbound=none', () => {
    const booking = buildBooking({ baggageOutbound: 'none', baggageReturn: 'none' });
    const s = summary({ carryOnIncluded: false, checkedBagsIncluded: false });
    expect(filterSummaries([s], booking)).toHaveLength(1);
  });

  it('return baggage required — same offer that fails outbound also fails return', () => {
    const booking = buildBooking({ baggageOutbound: 'none', baggageReturn: 'checked' });
    const s = summary({ carryOnIncluded: true, checkedBagsIncluded: false });
    expect(filterSummaries([s], booking)).toEqual([]);
  });
});

describe('filter-sort.topThree — sort order (price primary, duration secondary)', () => {
  it('ranks the cheapest option first even if it has a stop', () => {
    const cheapWith1Stop = summary({ priceAmount: 300, stops: 1, durationMinutes: 600 });
    const midNonstop = summary({ priceAmount: 500, stops: 0, durationMinutes: 300 });
    const pricyNonstop = summary({ priceAmount: 900, stops: 0, durationMinutes: 200 });
    const sorted = topThree([pricyNonstop, midNonstop, cheapWith1Stop]);
    expect(sorted.map((s) => s.priceAmount)).toEqual([300, 500, 900]);
  });

  it('breaks a price tie by shorter total duration', () => {
    const slower = summary({ priceAmount: 400, durationMinutes: 500 });
    const faster = summary({ priceAmount: 400, durationMinutes: 300 });
    const sorted = topThree([slower, faster]);
    expect(sorted.map((s) => s.durationMinutes)).toEqual([300, 500]);
  });
});

describe('filter-sort.filterSummaries — airport change on stopover', () => {
  it('rejects when outbound segments have airport change between legs (JFK→LHR, ORY→MAD)', () => {
    const booking = buildBooking({
      baggageOutbound: 'none',
      baggageReturn: 'none',
      dates: { from: '2026-06-10', return: '2026-06-17' },
    });
    const s = summary({
      outboundDeparture: '2026-06-10T08:00:00Z',
      outboundArrival: '2026-06-10T20:00:00Z',
      returnDeparture: '2026-06-17T08:00:00Z',
      returnArrival: '2026-06-17T18:00:00Z',
      outboundSegments: [
        seg('JFK', 'LHR', '2026-06-10T08:00:00Z', '2026-06-10T14:00:00Z'),
        seg('ORY', 'MAD', '2026-06-10T16:00:00Z', '2026-06-10T20:00:00Z'),
      ],
      returnSegments: [
        seg('MAD', 'JFK', '2026-06-17T08:00:00Z', '2026-06-17T18:00:00Z'),
      ],
    });
    expect(filterSummaries([s], booking)).toEqual([]);
  });

  it('rejects when return segments have airport change between legs (MAD→ORY, LHR→JFK)', () => {
    const booking = buildBooking({
      baggageOutbound: 'none',
      baggageReturn: 'none',
      dates: { from: '2026-06-10', return: '2026-06-17' },
    });
    const s = summary({
      outboundDeparture: '2026-06-10T08:00:00Z',
      outboundArrival: '2026-06-10T18:00:00Z',
      returnDeparture: '2026-06-17T08:00:00Z',
      returnArrival: '2026-06-17T20:00:00Z',
      outboundSegments: [
        seg('JFK', 'MAD', '2026-06-10T08:00:00Z', '2026-06-10T18:00:00Z'),
      ],
      returnSegments: [
        seg('MAD', 'ORY', '2026-06-17T08:00:00Z', '2026-06-17T14:00:00Z'),
        seg('LHR', 'JFK', '2026-06-17T16:00:00Z', '2026-06-17T20:00:00Z'),
      ],
    });
    expect(filterSummaries([s], booking)).toEqual([]);
  });

  it('accepts contiguous stopover on outbound (JFK→LHR, LHR→MAD)', () => {
    const booking = buildBooking({
      baggageOutbound: 'none',
      baggageReturn: 'none',
      dates: { from: '2026-06-10', return: '2026-06-17' },
    });
    const s = summary({
      stops: 1,
      outboundDeparture: '2026-06-10T08:00:00Z',
      outboundArrival: '2026-06-10T20:00:00Z',
      returnDeparture: '2026-06-17T08:00:00Z',
      returnArrival: '2026-06-17T18:00:00Z',
      outboundSegments: [
        seg('JFK', 'LHR', '2026-06-10T08:00:00Z', '2026-06-10T14:00:00Z'),
        seg('LHR', 'MAD', '2026-06-10T16:00:00Z', '2026-06-10T20:00:00Z'),
      ],
      returnSegments: [
        seg('MAD', 'JFK', '2026-06-17T08:00:00Z', '2026-06-17T18:00:00Z'),
      ],
    });
    expect(filterSummaries([s], booking)).toHaveLength(1);
  });

  it('accepts non-stop (segments.length === 1)', () => {
    const booking = buildBooking({
      baggageOutbound: 'none',
      baggageReturn: 'none',
      dates: { from: '2026-06-10', return: '2026-06-17' },
    });
    const s = summary({
      stops: 0,
      segments: 1,
      outboundDeparture: '2026-06-10T08:00:00Z',
      outboundArrival: '2026-06-10T14:00:00Z',
      returnDeparture: '2026-06-17T08:00:00Z',
      returnArrival: '2026-06-17T14:00:00Z',
      outboundSegments: [
        seg('JFK', 'MAD', '2026-06-10T08:00:00Z', '2026-06-10T14:00:00Z'),
      ],
      returnSegments: [
        seg('MAD', 'JFK', '2026-06-17T08:00:00Z', '2026-06-17T14:00:00Z'),
      ],
    });
    expect(filterSummaries([s], booking)).toHaveLength(1);
  });
});
