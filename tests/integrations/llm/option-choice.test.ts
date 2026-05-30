import { describe, expect, it, vi, onTestFinished } from 'vitest';
import type Anthropic from '@anthropic-ai/sdk';
import type { FlightOption } from '../../../src/graph/state.js';
import {
  LlmParseError,
  buildParseOptionChoice,
} from '../../../src/integrations/llm/intents.js';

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
    content: [
      { type: 'tool_use', id: 'toolu_test', name: 'option_choice', input },
    ],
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
  onTestFinished(() => {
    vi.clearAllMocks();
  });
  return { client: { messages: { create } } as never, create };
};

const opt = (id: string, carrier = 'Iberia', summary = 'MAD-TLV 9h 420 USD'): FlightOption => ({
  id,
  carrier,
  priceUsd: 420,
  durationMinutes: 540,
  segments: 1,
  summary,
});

const OPTIONS_ABC = [opt('A'), opt('B', 'LOT'), opt('C', 'Wizz')] as const;

const userContentFrom = (create: ReturnType<typeof vi.fn>): string => {
  const call = create.mock.calls[0]?.[0] as { messages: { content: string }[] };
  return call.messages[0]!.content;
};

describe('parseOptionChoice — Anthropic tool schema validity', () => {
  it('sends a top-level object input_schema with no oneOf/anyOf/allOf', async () => {
    const { client, create } = buildClient(
      async () => toolUseResponse({ kind: 'option', optionId: 'A' }),
    );
    const parse = buildParseOptionChoice(client);
    await parse('first one', OPTIONS_ABC);
    const call = create.mock.calls[0]?.[0] as {
      tools: { input_schema: Record<string, unknown> }[];
    };
    const schema = call.tools[0]!.input_schema;
    expect(schema.type).toBe('object');
    expect(schema.oneOf).toBeUndefined();
    expect(schema.anyOf).toBeUndefined();
    expect(schema.allOf).toBeUndefined();
    expect((schema.properties as Record<string, unknown>).kind).toBeDefined();
  });
});

describe('parseOptionChoice — happy paths', () => {
  it('parses an English option pick', async () => {
    const { client, create } = buildClient(
      async () => toolUseResponse({ kind: 'option', optionId: 'A' }),
    );
    const parse = buildParseOptionChoice(client);
    expect(await parse("I'll take option 1", OPTIONS_ABC)).toEqual({
      kind: 'option',
      optionId: 'A',
    });
    expect(create).toHaveBeenCalledOnce();
  });

  it('parses a Russian option pick', async () => {
    const { client } = buildClient(
      async () => toolUseResponse({ kind: 'option', optionId: 'A' }),
    );
    const parse = buildParseOptionChoice(client);
    expect(await parse('Беру первый', OPTIONS_ABC)).toEqual({
      kind: 'option',
      optionId: 'A',
    });
  });

  it('parses self_book', async () => {
    const { client } = buildClient(
      async () => toolUseResponse({ kind: 'self_book' }),
    );
    const parse = buildParseOptionChoice(client);
    expect(await parse("I'll book it myself", OPTIONS_ABC)).toEqual({
      kind: 'self_book',
    });
  });

  it('parses none with freeText', async () => {
    const reply = 'None work for me, can we try a different date?';
    const { client } = buildClient(
      async () => toolUseResponse({ kind: 'none', freeText: reply }),
    );
    const parse = buildParseOptionChoice(client);
    expect(await parse(reply, OPTIONS_ABC)).toEqual({
      kind: 'none',
      freeText: reply,
    });
  });

  it('parses an English decline with quotedReply', async () => {
    const reply = "I can't go on this trip";
    const { client } = buildClient(
      async () => toolUseResponse({ kind: 'decline', quotedReply: reply }),
    );
    const parse = buildParseOptionChoice(client);
    expect(await parse(reply, OPTIONS_ABC)).toEqual({
      kind: 'decline',
      quotedReply: reply,
    });
  });

  it('parses a Russian decline with quotedReply', async () => {
    const reply = 'Не поеду';
    const { client } = buildClient(
      async () => toolUseResponse({ kind: 'decline', quotedReply: reply }),
    );
    const parse = buildParseOptionChoice(client);
    expect(await parse(reply, OPTIONS_ABC)).toEqual({
      kind: 'decline',
      quotedReply: reply,
    });
  });
});

describe('parseOptionChoice — error paths', () => {
  it('rejects a hallucinated optionId not in the presented set', async () => {
    const { client } = buildClient(
      async () => toolUseResponse({ kind: 'option', optionId: 'Z' }),
    );
    const parse = buildParseOptionChoice(client);
    await expect(parse('option Z', OPTIONS_ABC)).rejects.toBeInstanceOf(LlmParseError);
  });

  it('throws LlmParseError when no tool_use block is returned', async () => {
    const { client } = buildClient(
      async () => textOnlyResponse('I cannot answer that.'),
    );
    const parse = buildParseOptionChoice(client);
    await expect(parse('whatever', OPTIONS_ABC)).rejects.toThrow(LlmParseError);
  });

  it('throws LlmParseError on schema mismatch', async () => {
    const { client } = buildClient(
      async () => toolUseResponse({ kind: 'unknown' }),
    );
    const parse = buildParseOptionChoice(client);
    await expect(parse('???', OPTIONS_ABC)).rejects.toBeInstanceOf(LlmParseError);
  });

  it('rejects any option kind when no options are presented', async () => {
    const { client } = buildClient(
      async () => toolUseResponse({ kind: 'option', optionId: 'X' }),
    );
    const parse = buildParseOptionChoice(client);
    await expect(parse('option X', [])).rejects.toBeInstanceOf(LlmParseError);
  });
});

describe('parseOptionChoice — sanitisation and wiring', () => {
  it('strips HTML from the reply before sending to the model', async () => {
    const { client, create } = buildClient(
      async () => toolUseResponse({ kind: 'option', optionId: 'A' }),
    );
    const parse = buildParseOptionChoice(client);
    await parse("<script>alert('xss')</script>option A", OPTIONS_ABC);
    const userContent = userContentFrom(create);
    expect(userContent).not.toContain('<script>');
    expect(userContent).not.toContain('alert');
    expect(userContent).toContain('option A');
  });

  it('truncates reply input above 4096 chars inside the boundary tag', async () => {
    const { client, create } = buildClient(
      async () => toolUseResponse({ kind: 'self_book' }),
    );
    const parse = buildParseOptionChoice(client);
    await parse('a'.repeat(10_000), OPTIONS_ABC);
    const userContent = userContentFrom(create);
    const match = userContent.match(/<employee_reply><!\[CDATA\[([\s\S]*?)\]\]><\/employee_reply>/);
    expect(match).not.toBeNull();
    const inner = match![1]!;
    expect(inner.length).toBeLessThanOrEqual(4096);
    expect(inner.length).toBeGreaterThan(4000);
  });

  it('wraps the reply in the <employee_reply> boundary tag', async () => {
    const { client, create } = buildClient(
      async () => toolUseResponse({ kind: 'self_book' }),
    );
    const parse = buildParseOptionChoice(client);
    await parse('self book', OPTIONS_ABC);
    expect(userContentFrom(create)).toContain('<employee_reply>');
  });

  it('honours a custom model argument', async () => {
    const { client, create } = buildClient(
      async () => toolUseResponse({ kind: 'self_book' }),
    );
    const parse = buildParseOptionChoice(client, 'claude-opus-4-7');
    await parse('self book', OPTIONS_ABC);
    const call = create.mock.calls[0]?.[0] as { model: string };
    expect(call.model).toBe('claude-opus-4-7');
  });
});
