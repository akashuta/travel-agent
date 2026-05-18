import { describe, expect, it, vi, onTestFinished } from 'vitest';
import type Anthropic from '@anthropic-ai/sdk';
import { buildNormalizeRows } from '../../../src/services/visa-ingest/normalize.js';
import type { RawRow } from '../../../src/services/visa-ingest/types.js';

type CreateFn = (typeof Anthropic.prototype.messages)['create'];

const toolUseResponse = (input: unknown): Anthropic.Messages.Message =>
  ({
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: 'claude-sonnet-4-6',
    stop_reason: 'tool_use',
    stop_sequence: null,
    usage: { input_tokens: 0, output_tokens: 0 } as unknown,
    content: [{ type: 'tool_use', id: 'toolu_test', name: 'visa_rule', input }],
  }) as unknown as Anthropic.Messages.Message;

const buildClient = (impl: CreateFn) => {
  const create = vi.fn(impl);
  onTestFinished(() => vi.clearAllMocks());
  return { client: { messages: { create } } as never, create };
};

const URL_DE = 'https://en.wikipedia.org/wiki/Visa_requirements_for_German_citizens';

const row = (name: string, cells: readonly string[]): RawRow => ({
  destinationName: name,
  rawCells: cells,
  sourceUrl: URL_DE,
});

const okFr = {
  passportCountry: 'DE',
  destinationCountry: 'FR',
  requirement: 'visa_free',
  maxStayDays: null,
  passportValidityMonths: null,
  returnTicketRequired: false,
  onwardTravelRequired: false,
  notes: 'Schengen',
  sourceUrl: URL_DE,
};

const okJp = {
  ...okFr,
  destinationCountry: 'JP',
  notes: '90 days',
  maxStayDays: 90,
};

describe('buildNormalizeRows', () => {
  it('routes ok rows to ok and failed rows to failed', async () => {
    const responses: unknown[] = [okFr, { ...okJp, hallucinated: true }];
    const { client } = buildClient(async () => toolUseResponse(responses.shift()));
    const normalize = buildNormalizeRows(client);
    const { ok, failed } = await normalize('DE', [
      row('France', ['France', 'Freedom of movement']),
      row('Japan', ['Japan', 'Visa not required', '90 days']),
    ]);
    expect(ok).toHaveLength(1);
    expect(ok[0]?.destinationCountry).toBe('FR');
    expect(failed).toHaveLength(1);
    expect(failed[0]?.row.destinationName).toBe('Japan');
    expect(failed[0]?.error.length).toBeGreaterThan(0);
  });

  it('calls the LLM once per row, sequentially', async () => {
    const { client, create } = buildClient(async () => toolUseResponse(okFr));
    const normalize = buildNormalizeRows(client);
    const inputs = [row('France', ['France', 'a']), row('France', ['France', 'b']), row('France', ['France', 'c'])];
    const { ok, failed } = await normalize('DE', inputs);
    expect(ok).toHaveLength(3);
    expect(failed).toHaveLength(0);
    expect(create).toHaveBeenCalledTimes(3);
  });

  it('returns empty ok/failed for empty input without calling the LLM', async () => {
    const { client, create } = buildClient(async () => toolUseResponse(okFr));
    const normalize = buildNormalizeRows(client);
    const { ok, failed } = await normalize('DE', []);
    expect(ok).toEqual([]);
    expect(failed).toEqual([]);
    expect(create).not.toHaveBeenCalled();
  });
});
