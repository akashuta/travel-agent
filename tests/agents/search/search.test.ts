import { describe, expect, it } from 'vitest';
import { buildSearchAgent } from '../../../src/agents/search/index.js';
import {
  buildBooking,
  buildHarness,
  buildState,
  duffelResult,
  summary,
} from './_harness.js';

describe('search.search — happy path', () => {
  it('resolves, filters to 3, persists, recommends, returns delta with no transition', async () => {
    const booking = buildBooking();
    const h = buildHarness();
    const summaries = [
      summary({ priceAmount: 480, durationMinutes: 445, stops: 1, segments: 2, carrierIata: 'IB', carrierName: 'Iberia' }),
      summary({ priceAmount: 520, durationMinutes: 460, stops: 1, segments: 2, carrierIata: 'AF', carrierName: 'Air France' }),
      summary({ priceAmount: 550, durationMinutes: 470, stops: 1, segments: 2, carrierIata: 'LH', carrierName: 'Lufthansa' }),
      summary({ priceAmount: 610, durationMinutes: 500, stops: 1, segments: 2, carrierIata: 'BA', carrierName: 'British Airways' }),
      summary({ priceAmount: 700, durationMinutes: 600, stops: 1, segments: 2, carrierIata: 'KL', carrierName: 'KLM' }),
    ];
    h.duffel.searchFlights.mockResolvedValueOnce(duffelResult(summaries));
    const agent = buildSearchAgent(h.deps);

    const result = await agent.search(buildState(booking));

    expect(h.transition).not.toHaveBeenCalled();
    expect(h.duffel.searchFlights).toHaveBeenCalledTimes(1);
    expect(h.insertSearch).toHaveBeenCalledTimes(1);
    const searchEntry = h.insertSearch.mock.calls[0]?.[1];
    expect(searchEntry?.source).toBe('initial');
    expect(searchEntry?.bookingId).toBe('bk_1');
    expect(h.insertSummaries).toHaveBeenCalledTimes(1);
    expect(h.insertSummaries.mock.calls[0]?.[1].length).toBe(3);
    expect(h.llm.generateRecommendation).toHaveBeenCalledTimes(1);
    expect(result.flightOptions?.length).toBe(3);
    expect(result.recommendation).toBe('fake recommendation');
    expect(result.currentAgent).toBe('compliance.check');
  });

  it('no offer IDs leaked: FlightOption ids match the row ids returned by insertSummaries', async () => {
    const booking = buildBooking();
    const h = buildHarness({ newIds: ['search_xyz', 'row_a', 'row_b', 'row_c'] });
    const summaries = [
      summary({ priceAmount: 480, searchOfferId: 'off_DUFFEL_1' }),
      summary({ priceAmount: 520, searchOfferId: 'off_DUFFEL_2' }),
      summary({ priceAmount: 550, searchOfferId: 'off_DUFFEL_3' }),
    ];
    h.duffel.searchFlights.mockResolvedValueOnce(duffelResult(summaries));
    const agent = buildSearchAgent(h.deps);

    const result = await agent.search(buildState(booking));

    const ids = (result.flightOptions ?? []).map((o) => o.id);
    expect(ids).toEqual(['row_a', 'row_b', 'row_c']);
    expect(ids.every((id) => !id.startsWith('off_'))).toBe(true);
  });
});

describe('search.search — multi-airport departure', () => {
  it('Moscow → 3 calls to duffel.searchFlights (SVO, DME, VKO)', async () => {
    const booking = buildBooking({ departureCity: 'Moscow', destination: 'Madrid', returnCity: 'Moscow' });
    const h = buildHarness();
    h.duffel.searchFlights.mockResolvedValue(duffelResult([summary({ priceAmount: 700 })]));
    const agent = buildSearchAgent(h.deps);

    await agent.search(buildState(booking));

    expect(h.duffel.searchFlights).toHaveBeenCalledTimes(3);
    const origins = h.duffel.searchFlights.mock.calls.map((c) => c[0]?.origin).sort();
    expect(origins).toEqual(['DME', 'SVO', 'VKO']);
  });

  it('different return city: resolves outbound + return separately', async () => {
    const booking = buildBooking({
      departureCity: 'Kyiv',
      destination: 'Lisbon',
      returnCity: 'Berlin',
    });
    const h = buildHarness();
    h.duffel.searchFlights.mockResolvedValue(duffelResult([summary({ priceAmount: 500 })]));
    const agent = buildSearchAgent(h.deps);

    await agent.search(buildState(booking));

    expect(h.resolve).toHaveBeenCalledWith('Kyiv');
    expect(h.resolve).toHaveBeenCalledWith('Lisbon');
    expect(h.resolve).toHaveBeenCalledWith('Berlin');
    const call = h.duffel.searchFlights.mock.calls[0]?.[0];
    expect(call?.origin).toBe('KBP');
    expect(call?.destination).toBe('LIS');
    expect(call?.returnDestination).toBe('BER');
  });
});

describe('search.search — escalation branches', () => {
  it('country-only departureCity → transition Escalated, reason names the city', async () => {
    const booking = buildBooking({ departureCity: 'Russia' });
    const h = buildHarness();
    const agent = buildSearchAgent(h.deps);

    const result = await agent.search(buildState(booking));

    expect(h.transition).toHaveBeenCalledTimes(1);
    expect(h.transition).toHaveBeenCalledWith(
      'bk_1',
      'Searching',
      'Escalated',
      'airport resolution failed: Russia',
    );
    expect(h.duffel.searchFlights).not.toHaveBeenCalled();
    expect(result.currentAgent).toBe('escalation.toCoordinator');
  });

  it('no flights → transition Escalated with params summary', async () => {
    const booking = buildBooking();
    const h = buildHarness();
    h.duffel.searchFlights.mockResolvedValueOnce(duffelResult([]));
    const agent = buildSearchAgent(h.deps);

    const result = await agent.search(buildState(booking));

    expect(h.transition).toHaveBeenCalledTimes(1);
    const call = h.transition.mock.calls[0];
    expect(call?.[0]).toBe('bk_1');
    expect(call?.[1]).toBe('Searching');
    expect(call?.[2]).toBe('Escalated');
    expect(call?.[3]).toMatch(/no flights/);
    expect(call?.[3]).toMatch(/KBP/);
    expect(call?.[3]).toMatch(/LIS/);
    expect(result.currentAgent).toBe('escalation.toCoordinator');
  });

  it('duffel 500 retried 3× then escalates with error code', async () => {
    const booking = buildBooking();
    const h = buildHarness();
    const boom = Object.assign(new Error('upstream 500'), { code: 'duffel_500' });
    h.duffel.searchFlights.mockRejectedValue(boom);
    const agent = buildSearchAgent(h.deps);

    const result = await agent.search(buildState(booking));

    expect(h.duffel.searchFlights).toHaveBeenCalledTimes(3);
    expect(h.transition).toHaveBeenCalledWith(
      'bk_1',
      'Searching',
      'Escalated',
      'duffel error: duffel_500',
    );
    expect(result.currentAgent).toBe('escalation.toCoordinator');
  });

  it('duffel 500 → 200 on retry: happy path, no escalation', async () => {
    const booking = buildBooking();
    const h = buildHarness();
    h.duffel.searchFlights
      .mockRejectedValueOnce(new Error('flaky'))
      .mockResolvedValueOnce(duffelResult([summary({ priceAmount: 480 })]));
    const agent = buildSearchAgent(h.deps);

    const result = await agent.search(buildState(booking));

    expect(h.transition).not.toHaveBeenCalled();
    expect(h.duffel.searchFlights).toHaveBeenCalledTimes(2);
    expect(result.flightOptions?.length).toBe(1);
    expect(result.currentAgent).toBe('compliance.check');
  });
});

describe('search.search — sort + sanitisation + LLM tolerance', () => {
  it('price-primary: $500 1-stop ranks above $600 non-stop (brief sort rule)', async () => {
    const booking = buildBooking();
    const h = buildHarness();
    const summaries = [
      summary({
        priceAmount: 500,
        stops: 1,
        segments: 2,
        carrierIata: 'A1',
        carrierName: 'Stop Air',
      }),
      summary({
        priceAmount: 600,
        stops: 0,
        segments: 1,
        carrierIata: 'A2',
        carrierName: 'Direct Air',
      }),
      summary({
        priceAmount: 700,
        stops: 1,
        segments: 2,
        carrierIata: 'A3',
        carrierName: 'Slow Air',
      }),
    ];
    h.duffel.searchFlights.mockResolvedValueOnce(duffelResult(summaries));
    const agent = buildSearchAgent(h.deps);

    const result = await agent.search(buildState(booking));

    expect(result.flightOptions?.[0]?.carrier).toBe('Stop Air');
    expect(result.flightOptions?.[0]?.priceUsd).toBe(500);
  });

  it('writes a "results-found" audit entry on a successful search', async () => {
    const booking = buildBooking();
    const h = buildHarness();
    h.duffel.searchFlights.mockResolvedValueOnce(duffelResult([summary({ priceAmount: 420 })]));
    const agent = buildSearchAgent(h.deps);

    await agent.search(buildState(booking));

    expect(h.appendAudit).toHaveBeenCalledTimes(1);
    expect(h.appendAudit.mock.calls[0]?.[0]).toMatchObject({ step: 'search', action: 'results-found' });
  });

  it('sanitiser: <script> in carrier name does not reach generateRecommendation raw', async () => {
    const booking = buildBooking();
    const h = buildHarness();
    h.duffel.searchFlights.mockResolvedValueOnce(
      duffelResult([
        summary({
          carrierIata: 'XX',
          carrierName: '<script>bad</script>Iberia',
          priceAmount: 480,
        }),
      ]),
    );
    const agent = buildSearchAgent(h.deps);

    await agent.search(buildState(booking));

    expect(h.llm.generateRecommendation).toHaveBeenCalledTimes(1);
    const passed = h.llm.generateRecommendation.mock.calls[0]?.[0];
    const json = JSON.stringify(passed);
    expect(json).not.toContain('<script>');
  });

  it('LLM throws → search still succeeds with empty recommendation', async () => {
    const booking = buildBooking();
    const h = buildHarness();
    h.duffel.searchFlights.mockResolvedValueOnce(duffelResult([summary({ priceAmount: 480 })]));
    h.llm.generateRecommendation.mockRejectedValueOnce(new Error('llm down'));
    const agent = buildSearchAgent(h.deps);

    const result = await agent.search(buildState(booking));

    expect(h.transition).not.toHaveBeenCalled();
    expect(result.recommendation).toBe('');
    expect(result.flightOptions?.length).toBe(1);
    expect(result.currentAgent).toBe('compliance.check');
  });

  it('delta-on-reject: transition throws → re-throws + no partial delta', async () => {
    const booking = buildBooking();
    const boom = new Error('invalid transition');
    const h = buildHarness({
      transitionImpl: async () => {
        throw boom;
      },
    });
    h.duffel.searchFlights.mockResolvedValueOnce(duffelResult([]));
    const agent = buildSearchAgent(h.deps);

    await expect(agent.search(buildState(booking))).rejects.toBe(boom);
    expect(h.insertSearch).not.toHaveBeenCalled();
    expect(h.llm.generateRecommendation).not.toHaveBeenCalled();
  });
});
