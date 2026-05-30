import { describe, expect, it, vi, onTestFinished } from 'vitest';
import type Anthropic from '@anthropic-ai/sdk';
import {
  LlmParseError,
  buildParseConfirmationIntent,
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
      {
        type: 'tool_use',
        id: 'toolu_test',
        name: 'confirmation_intent',
        input,
      },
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

describe('parseConfirmationIntent — happy paths', () => {
  it('parses an English confirm', async () => {
    const { client, create } = buildClient(
      async () => toolUseResponse({ kind: 'confirm' }),
    );
    const parse = buildParseConfirmationIntent(client);
    expect(await parse("Yes, I'm in")).toEqual({ kind: 'confirm' });
    expect(create).toHaveBeenCalledOnce();
  });

  it('parses a Russian confirm', async () => {
    const { client } = buildClient(
      async () => toolUseResponse({ kind: 'confirm' }),
    );
    const parse = buildParseConfirmationIntent(client);
    expect(await parse('Да, всё подходит')).toEqual({ kind: 'confirm' });
  });

  it('parses an English decline with quotedReply', async () => {
    const { client } = buildClient(
      async () =>
        toolUseResponse({ kind: 'decline', quotedReply: "I can't make it" }),
    );
    const parse = buildParseConfirmationIntent(client);
    expect(await parse("I can't make it")).toEqual({
      kind: 'decline',
      quotedReply: "I can't make it",
    });
  });

  it('parses a Russian decline with quotedReply', async () => {
    const { client } = buildClient(
      async () =>
        toolUseResponse({ kind: 'decline', quotedReply: 'Не смогу поехать' }),
    );
    const parse = buildParseConfirmationIntent(client);
    expect(await parse('Не смогу поехать')).toEqual({
      kind: 'decline',
      quotedReply: 'Не смогу поехать',
    });
  });

  it('parses a single-field modify', async () => {
    const reply = 'Can we use a different airport? I prefer JFK';
    const { client } = buildClient(
      async () =>
        toolUseResponse({
          kind: 'modify',
          fields: ['preferred_airport'],
          quotedReply: reply,
        }),
    );
    const parse = buildParseConfirmationIntent(client);
    expect(await parse(reply)).toEqual({
      kind: 'modify',
      fields: ['preferred_airport'],
      quotedReply: reply,
    });
  });

  it('parses a multi-field modify', async () => {
    const reply = 'Different dates and add my partner';
    const { client } = buildClient(
      async () =>
        toolUseResponse({
          kind: 'modify',
          fields: ['dates', 'plus1'],
          quotedReply: reply,
        }),
    );
    const parse = buildParseConfirmationIntent(client);
    expect(await parse(reply)).toEqual({
      kind: 'modify',
      fields: ['dates', 'plus1'],
      quotedReply: reply,
    });
  });
});

describe('parseConfirmationIntent — error paths', () => {
  it('throws LlmParseError on schema mismatch', async () => {
    const { client } = buildClient(
      async () => toolUseResponse({ kind: 'maybe', why: 'unclear' }),
    );
    const parse = buildParseConfirmationIntent(client);
    await expect(parse('eh idk')).rejects.toBeInstanceOf(LlmParseError);
  });

  it('throws LlmParseError when modify is missing fields', async () => {
    const { client } = buildClient(
      async () =>
        toolUseResponse({ kind: 'modify', fields: [], quotedReply: 'x' }),
    );
    const parse = buildParseConfirmationIntent(client);
    await expect(parse('x')).rejects.toBeInstanceOf(LlmParseError);
  });

  it('throws LlmParseError when no tool_use block is returned', async () => {
    const { client } = buildClient(
      async () => textOnlyResponse('Sorry, I can only answer questions.'),
    );
    const parse = buildParseConfirmationIntent(client);
    await expect(parse('whatever')).rejects.toThrow(LlmParseError);
  });
});

describe('parseConfirmationIntent — Anthropic tool schema validity', () => {
  it('sends a top-level object input_schema with no oneOf/anyOf/allOf', async () => {
    const { client, create } = buildClient(async () => toolUseResponse({ kind: 'confirm' }));
    const parse = buildParseConfirmationIntent(client);
    await parse('yes');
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

describe('parseConfirmationIntent — sanitisation', () => {
  it('strips HTML before sending to the model', async () => {
    const { client, create } = buildClient(
      async () => toolUseResponse({ kind: 'confirm' }),
    );
    const parse = buildParseConfirmationIntent(client);
    await parse("<script>alert('xss')</script>Yes, I'm in");
    const call = create.mock.calls[0]?.[0] as { messages: { content: string }[] };
    const userContent = call.messages[0]!.content;
    expect(userContent).not.toContain('<script>');
    expect(userContent).not.toContain('alert');
    expect(userContent).toContain("Yes, I'm in");
    expect(userContent.startsWith('<employee_reply>')).toBe(true);
  });

  it('truncates input above 4096 chars', async () => {
    const { client, create } = buildClient(
      async () => toolUseResponse({ kind: 'confirm' }),
    );
    const parse = buildParseConfirmationIntent(client);
    const huge = 'a'.repeat(10_000);
    await parse(huge);
    const call = create.mock.calls[0]?.[0] as { messages: { content: string }[] };
    const userContent = call.messages[0]!.content;
    const inner = userContent
      .replace(/^<employee_reply><!\[CDATA\[/, '')
      .replace(/\]\]><\/employee_reply>$/, '');
    expect(inner.length).toBeLessThanOrEqual(4096);
    expect(inner.length).toBeGreaterThan(4000);
  });
});
