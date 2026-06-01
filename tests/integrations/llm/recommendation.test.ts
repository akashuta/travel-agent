import { describe, expect, it, vi, onTestFinished } from 'vitest';
import type Anthropic from '@anthropic-ai/sdk';
import type { DuffelOptionSummary } from '../../../src/integrations/duffel-mapper.js';
import { buildGenerateRecommendation } from '../../../src/integrations/llm/intents.js';

type CreateFn = (typeof Anthropic.prototype.messages)['create'];

const BASE_SUMMARY: DuffelOptionSummary = {
  carrierIata: 'IB',
  carrierName: 'Iberia',
  operatingCarriers: ['Iberia'],
  priceAmount: 420,
  priceCurrency: 'USD',
  durationMinutes: 540,
  segments: 1,
  stops: 0,
  outboundDeparture: '2026-06-01T08:00:00Z',
  outboundArrival: '2026-06-01T17:00:00Z',
  returnDeparture: '2026-06-08T08:00:00Z',
  returnArrival: '2026-06-08T17:00:00Z',
  origin: 'MAD',
  destination: 'TLV',
  summary: 'Iberia MAD-TLV 9h0m 420 USD',
  searchOfferId: 'off_1',
  searchOfferExpiresAt: '2026-06-01T07:00:00Z',
  carryOnIncluded: true,
  checkedBagsIncluded: true,
  outboundSegments: [
    {
      departIata: 'MAD',
      arriveIata: 'TLV',
      departAt: '2026-06-01T08:00:00Z',
      arriveAt: '2026-06-01T17:00:00Z',
    },
  ],
  returnSegments: [
    {
      departIata: 'TLV',
      arriveIata: 'MAD',
      departAt: '2026-06-08T08:00:00Z',
      arriveAt: '2026-06-08T17:00:00Z',
    },
  ],
};

const sampleSummary = (overrides: Partial<DuffelOptionSummary> = {}): DuffelOptionSummary => ({
  ...BASE_SUMMARY,
  ...overrides,
});

const textResponse = (text: string): Anthropic.Messages.Message =>
  ({
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: 'claude-sonnet-4-6',
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: 0, output_tokens: 0 } as unknown,
    content: [{ type: 'text', text, citations: null }],
  }) as unknown as Anthropic.Messages.Message;

const toolOnlyResponse = (): Anthropic.Messages.Message =>
  ({
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: 'claude-sonnet-4-6',
    stop_reason: 'tool_use',
    stop_sequence: null,
    usage: { input_tokens: 0, output_tokens: 0 } as unknown,
    content: [{ type: 'tool_use', id: 'toolu_x', name: 'noop', input: {} }],
  }) as unknown as Anthropic.Messages.Message;

const buildClient = (impl: CreateFn) => {
  const create = vi.fn(impl);
  onTestFinished(() => {
    vi.clearAllMocks();
  });
  return { client: { messages: { create } } as never, create };
};

describe('generateRecommendation', () => {
  it('returns trimmed text from the first text block on the happy path', async () => {
    const { client, create } = buildClient(
      async () =>
        textResponse(
          'Top option is direct on Iberia at $420; alternates trade 30 min for $80 savings.',
        ),
    );
    const generate = buildGenerateRecommendation(client);
    const result = await generate([sampleSummary(), sampleSummary(), sampleSummary()]);
    expect(result).toBe(
      'Top option is direct on Iberia at $420; alternates trade 30 min for $80 savings.',
    );
    expect(create).toHaveBeenCalledOnce();
  });

  it('short-circuits on empty summaries without calling the client', async () => {
    const { client, create } = buildClient(async () => textResponse('unused'));
    const generate = buildGenerateRecommendation(client);
    expect(await generate([])).toBe('');
    expect(create).not.toHaveBeenCalled();
  });

  it('returns empty string when the response has no text block', async () => {
    const { client } = buildClient(async () => toolOnlyResponse());
    const generate = buildGenerateRecommendation(client);
    expect(await generate([sampleSummary()])).toBe('');
  });

  it('trims surrounding whitespace from the model output', async () => {
    const { client } = buildClient(async () => textResponse('  recommendation here  \n'));
    const generate = buildGenerateRecommendation(client);
    expect(await generate([sampleSummary()])).toBe('recommendation here');
  });

  it('strips HTML from summary fields before sending to the model', async () => {
    const { client, create } = buildClient(async () => textResponse('ok'));
    const generate = buildGenerateRecommendation(client);
    await generate([sampleSummary({ carrierName: '<script>bad</script>Iberia' })]);
    const call = create.mock.calls[0]?.[0] as { messages: { content: string }[] };
    const userContent = call.messages[0]!.content;
    expect(userContent).not.toContain('<script>');
    expect(userContent).not.toContain('bad');
    expect(userContent).toContain('Iberia');
  });

  it('wraps the payload in <duffel_results> CDATA boundary', async () => {
    const { client, create } = buildClient(async () => textResponse('ok'));
    const generate = buildGenerateRecommendation(client);
    await generate([sampleSummary()]);
    const call = create.mock.calls[0]?.[0] as { messages: { content: string }[] };
    const userContent = call.messages[0]!.content;
    expect(userContent.startsWith('<duffel_results><![CDATA[')).toBe(true);
    expect(userContent.endsWith(']]></duffel_results>')).toBe(true);
  });

  it('defaults to claude-sonnet-4-6', async () => {
    const { client, create } = buildClient(async () => textResponse('ok'));
    const generate = buildGenerateRecommendation(client);
    await generate([sampleSummary()]);
    const call = create.mock.calls[0]?.[0] as { model: string };
    expect(call.model).toBe('claude-sonnet-4-6');
  });

  it('injects the coordinator trip prompt into the system prompt when provided', async () => {
    const { client, create } = buildClient(async () => textResponse('ok'));
    const generate = buildGenerateRecommendation(client);
    await generate([sampleSummary()], 'Arrival in Antalya no later than 20:00 on June 12');
    const call = create.mock.calls[0]?.[0] as { system: string };
    expect(call.system).toContain('Arrival in Antalya no later than 20:00 on June 12');
  });

  it('omits the coordinator section when the prompt is empty', async () => {
    const { client, create } = buildClient(async () => textResponse('ok'));
    const generate = buildGenerateRecommendation(client);
    await generate([sampleSummary()], '   ');
    const call = create.mock.calls[0]?.[0] as { system: string };
    expect(call.system).not.toContain('Coordinator');
  });

  it('honours a custom model argument', async () => {
    const { client, create } = buildClient(async () => textResponse('ok'));
    const generate = buildGenerateRecommendation(client, 'claude-opus-4-7');
    await generate([sampleSummary()]);
    const call = create.mock.calls[0]?.[0] as { model: string };
    expect(call.model).toBe('claude-opus-4-7');
  });
});
