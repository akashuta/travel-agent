import { describe, expect, it, vi, onTestFinished } from 'vitest';
import type Anthropic from '@anthropic-ai/sdk';
import {
  LlmParseError,
  buildNormalizeVisaRow,
  VISA_NORMALIZE_SYSTEM_PROMPT,
  normalizedRowSchema,
} from '../../../src/integrations/llm/intents.js';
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

const textOnlyResponse = (text: string): Anthropic.Messages.Message =>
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

const buildClient = (impl: CreateFn) => {
  const create = vi.fn(impl);
  onTestFinished(() => vi.clearAllMocks());
  return { client: { messages: { create } } as never, create };
};

const VALID = {
  passportCountry: 'DE',
  destinationCountry: 'FR',
  requirement: 'visa_free',
  maxStayDays: null,
  passportValidityMonths: null,
  returnTicketRequired: false,
  onwardTravelRequired: false,
  notes: 'Schengen',
  sourceUrl: 'https://en.wikipedia.org/wiki/Visa_requirements_for_German_citizens',
};

const ROW: RawRow = {
  destinationName: 'France',
  rawCells: ['France', 'Freedom of movement', 'Unlimited', 'Schengen'],
  sourceUrl: VALID.sourceUrl,
};

describe('buildNormalizeVisaRow', () => {
  it('returns a parsed NormalizedRow on a valid tool_use', async () => {
    const { client, create } = buildClient(async () => toolUseResponse(VALID));
    const normalize = buildNormalizeVisaRow(client);
    const got = await normalize('DE', ROW);
    expect(got).toEqual(VALID);
    expect(create).toHaveBeenCalledOnce();
  });

  it('throws LlmParseError when the tool input has an extra invented field', async () => {
    const { client } = buildClient(async () =>
      toolUseResponse({ ...VALID, hallucinatedField: true }),
    );
    const normalize = buildNormalizeVisaRow(client);
    await expect(normalize('DE', ROW)).rejects.toBeInstanceOf(LlmParseError);
  });

  it('throws LlmParseError when a required field is missing', async () => {
    const partial = { ...VALID } as Record<string, unknown>;
    delete partial.requirement;
    const { client } = buildClient(async () => toolUseResponse(partial));
    const normalize = buildNormalizeVisaRow(client);
    await expect(normalize('DE', ROW)).rejects.toBeInstanceOf(LlmParseError);
  });

  it('rejects the destinationCountry="??" sentinel via zod', async () => {
    const { client } = buildClient(async () =>
      toolUseResponse({ ...VALID, destinationCountry: '??' }),
    );
    const normalize = buildNormalizeVisaRow(client);
    await expect(normalize('DE', ROW)).rejects.toBeInstanceOf(LlmParseError);
  });

  it('throws LlmParseError when the response has no tool_use block', async () => {
    const { client } = buildClient(async () => textOnlyResponse('cannot'));
    const normalize = buildNormalizeVisaRow(client);
    await expect(normalize('DE', ROW)).rejects.toBeInstanceOf(LlmParseError);
  });

  it('wraps inputs in tagged CDATA so raw row text is untrusted to the model', async () => {
    const { client, create } = buildClient(async () => toolUseResponse(VALID));
    const normalize = buildNormalizeVisaRow(client);
    await normalize('DE', {
      ...ROW,
      rawCells: ['<script>x</script>France', 'Freedom of movement'],
    });
    const call = create.mock.calls[0]?.[0] as { messages: { content: string }[] };
    const userText = call.messages[0]!.content;
    expect(userText).toContain('<passport_country>');
    expect(userText).toContain('<destination_name>');
    expect(userText).toContain('<raw_row>');
    expect(userText).not.toContain('<script>');
  });

  it('system prompt forbids recalling visa rules from memory', () => {
    const lower = VISA_NORMALIZE_SYSTEM_PROMPT.toLowerCase();
    expect(lower).toContain('do not');
    expect(lower).toMatch(/(memory|training data|prior knowledge)/);
    expect(lower).toContain('normaliz');
  });

  it('exported zod schema is strict and rejects unknown keys', () => {
    const parsed = normalizedRowSchema.safeParse({ ...VALID, unexpected: 1 });
    expect(parsed.success).toBe(false);
  });
});
