import { describe, expect, it } from 'vitest';
import { runSearchCore } from '../../../src/agents/search/core.js';
import {
  buildBooking,
  buildHarness,
  duffelResult,
  summary,
} from './_harness.js';

describe('runSearchCore — status-neutral search pipeline', () => {
  it('resolves, filters, persists and ranks with NO transition and NO recommendation', async () => {
    const booking = buildBooking();
    const h = buildHarness();
    const summaries = [
      summary({ priceAmount: 480, carrierIata: 'IB', carrierName: 'Iberia' }),
      summary({ priceAmount: 520, carrierIata: 'AF', carrierName: 'Air France' }),
      summary({ priceAmount: 550, carrierIata: 'LH', carrierName: 'Lufthansa' }),
      summary({ priceAmount: 610, carrierIata: 'BA', carrierName: 'British Airways' }),
    ];
    h.duffel.searchFlights.mockResolvedValueOnce(duffelResult(summaries));

    const result = await runSearchCore(h.deps, booking, 'refresh');

    expect(h.transition).not.toHaveBeenCalled();
    expect(h.llm.generateRecommendation).not.toHaveBeenCalled();
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') throw new Error('expected ok');
    expect(result.count).toBe(3);
    expect(result.options.length).toBe(3);
    expect(h.insertSearch).toHaveBeenCalledTimes(1);
    expect(h.insertSearch.mock.calls[0]?.[1].source).toBe('refresh');
    expect(h.insertSummaries).toHaveBeenCalledTimes(1);
  });

  it('returns kind "empty" with no transition when nothing matches', async () => {
    const booking = buildBooking();
    const h = buildHarness();
    h.duffel.searchFlights.mockResolvedValueOnce(duffelResult([]));

    const result = await runSearchCore(h.deps, booking, 'refresh');

    expect(result.kind).toBe('empty');
    expect(h.transition).not.toHaveBeenCalled();
    expect(h.insertSearch).not.toHaveBeenCalled();
  });

  it('returns kind "unresolved" with no transition when airports cannot resolve', async () => {
    const booking = buildBooking({ departureCity: 'Atlantis', destination: 'Lisbon' });
    const h = buildHarness();

    const result = await runSearchCore(h.deps, booking, 'refresh');

    expect(result.kind).toBe('unresolved');
    expect(h.transition).not.toHaveBeenCalled();
    expect(h.duffel.searchFlights).not.toHaveBeenCalled();
  });

  it('returns kind "duffel-error" with no transition when Duffel throws', async () => {
    const booking = buildBooking();
    const h = buildHarness();
    h.duffel.searchFlights.mockRejectedValue(Object.assign(new Error('boom'), { code: 'duffel_503' }));

    const result = await runSearchCore(h.deps, booking, 'refresh');

    expect(result.kind).toBe('duffel-error');
    expect(h.transition).not.toHaveBeenCalled();
  });
});
