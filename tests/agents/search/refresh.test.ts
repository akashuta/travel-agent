import { describe, expect, it } from 'vitest';
import { buildSearchAgent } from '../../../src/agents/search/index.js';
import type { FlightOption } from '../../../src/graph/state.js';
import {
  buildBooking,
  buildHarness,
  buildState,
  duffelResult,
  summary,
} from './_harness.js';

const stateWithSelected = (priceUsd: number) => {
  const booking = buildBooking();
  const selectedOption: FlightOption = {
    id: 'prev_row_1',
    carrier: 'Iberia',
    priceUsd,
    durationMinutes: 445,
    segments: 2,
    summary: 'Iberia KBP→LIS',
  };
  const state = buildState(booking);
  return { booking, state: { ...state, selectedOption } };
};

describe('search.refresh', () => {
  it('exact match (60-min window, same carrier, same destination) at stable price → priceChanged:false', async () => {
    const { state } = stateWithSelected(500);
    const h = buildHarness();
    h.duffel.searchFlights.mockResolvedValueOnce(
      duffelResult([
        summary({
          carrierIata: 'IB',
          priceAmount: 505,
          outboundDeparture: '2026-06-10T09:30:00Z',
          destination: 'LIS',
        }),
      ]),
    );
    const agent = buildSearchAgent(h.deps);

    const result = await agent.refresh(state, {
      carrier: 'IB',
      departAt: '2026-06-10T09:00:00Z',
      route: ['KBP', 'LIS'],
    });

    expect(h.transition).not.toHaveBeenCalled();
    expect(result.priceChanged).toBe(false);
    expect(result.freshOption).not.toBeNull();
    expect(result.freshOption?.priceUsd).toBe(505);
  });

  it('price delta > 10% → priceChanged:true with old + new prices', async () => {
    const { state } = stateWithSelected(500);
    const h = buildHarness();
    h.duffel.searchFlights.mockResolvedValueOnce(
      duffelResult([
        summary({
          carrierIata: 'IB',
          priceAmount: 600,
          outboundDeparture: '2026-06-10T09:10:00Z',
          destination: 'LIS',
        }),
      ]),
    );
    const agent = buildSearchAgent(h.deps);

    const result = await agent.refresh(state, {
      carrier: 'IB',
      departAt: '2026-06-10T09:00:00Z',
      route: ['KBP', 'LIS'],
    });

    expect(result.priceChanged).toBe(true);
    expect(result.oldPriceUsd).toBe(500);
    expect(result.newPriceUsd).toBe(600);
    expect(result.freshOption?.priceUsd).toBe(600);
  });

  it('no match (carrier mismatch) → freshOption:null, priceChanged:true', async () => {
    const { state } = stateWithSelected(500);
    const h = buildHarness();
    h.duffel.searchFlights.mockResolvedValueOnce(
      duffelResult([
        summary({
          carrierIata: 'AF',
          priceAmount: 510,
          outboundDeparture: '2026-06-10T09:00:00Z',
          destination: 'LIS',
        }),
      ]),
    );
    const agent = buildSearchAgent(h.deps);

    const result = await agent.refresh(state, {
      carrier: 'IB',
      departAt: '2026-06-10T09:00:00Z',
      route: ['KBP', 'LIS'],
    });

    expect(result.freshOption).toBeNull();
    expect(result.priceChanged).toBe(true);
    expect(h.transition).not.toHaveBeenCalled();
  });

  it('no match (depart > 60 min apart) → freshOption:null', async () => {
    const { state } = stateWithSelected(500);
    const h = buildHarness();
    h.duffel.searchFlights.mockResolvedValueOnce(
      duffelResult([
        summary({
          carrierIata: 'IB',
          priceAmount: 510,
          outboundDeparture: '2026-06-10T13:00:00Z',
          destination: 'LIS',
        }),
      ]),
    );
    const agent = buildSearchAgent(h.deps);

    const result = await agent.refresh(state, {
      carrier: 'IB',
      departAt: '2026-06-10T09:00:00Z',
      route: ['KBP', 'LIS'],
    });

    expect(result.freshOption).toBeNull();
    expect(result.priceChanged).toBe(true);
  });

  it('persists with source:"refresh"', async () => {
    const { state } = stateWithSelected(500);
    const h = buildHarness();
    h.duffel.searchFlights.mockResolvedValueOnce(
      duffelResult([
        summary({
          carrierIata: 'IB',
          priceAmount: 505,
          outboundDeparture: '2026-06-10T09:15:00Z',
          destination: 'LIS',
        }),
      ]),
    );
    const agent = buildSearchAgent(h.deps);

    await agent.refresh(state, {
      carrier: 'IB',
      departAt: '2026-06-10T09:00:00Z',
      route: ['KBP', 'LIS'],
    });

    expect(h.insertSearch).toHaveBeenCalledTimes(1);
    expect(h.insertSearch.mock.calls[0]?.[1].source).toBe('refresh');
  });
});
