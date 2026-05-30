import { describe, expect, it, vi, onTestFinished } from 'vitest';
import type Anthropic from '@anthropic-ai/sdk';
import {
  LlmParseError,
  buildExtractReceipt,
} from '../../../src/integrations/llm/intents.js';

type CreateFn = (typeof Anthropic.prototype.messages)['create'];

const toolUseResponse = (input: unknown): Anthropic.Messages.Message =>
  ({
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: 'claude-opus-4-7',
    stop_reason: 'tool_use',
    stop_sequence: null,
    usage: { input_tokens: 0, output_tokens: 0 } as unknown,
    content: [
      { type: 'tool_use', id: 'toolu_test', name: 'receipt_data', input },
    ],
  }) as unknown as Anthropic.Messages.Message;

const textOnlyResponse = (text: string): Anthropic.Messages.Message =>
  ({
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: 'claude-opus-4-7',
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

const VALID = {
  amountUsd: 480,
  currency: 'USD',
  vendor: 'Iberia',
  capturedAt: '2026-05-12T12:00:00Z',
};

const lastCall = (create: ReturnType<typeof vi.fn>) =>
  create.mock.calls[0]?.[0] as {
    model: string;
    system: string;
    messages: { content: unknown }[];
  };

describe('extractReceipt — happy paths', () => {
  it('parses a text receipt', async () => {
    const { client, create } = buildClient(async () => toolUseResponse(VALID));
    const extract = buildExtractReceipt(client);
    expect(
      await extract({ kind: 'text', text: 'Iberia $480.00 on 2026-05-12' }),
    ).toEqual(VALID);
    expect(create).toHaveBeenCalledOnce();
    expect(lastCall(create).model).toBe('claude-opus-4-7');
  });

  it('parses an image receipt and sends an image content block', async () => {
    const { client, create } = buildClient(async () => toolUseResponse(VALID));
    const extract = buildExtractReceipt(client);
    expect(
      await extract({
        kind: 'image',
        data: 'aGVsbG8=',
        mimeType: 'image/jpeg',
        bytes: 100_000,
      }),
    ).toEqual(VALID);
    const content = lastCall(create).messages[0]!.content as readonly {
      type: string;
      source?: { type: string; data?: string };
    }[];
    expect(Array.isArray(content)).toBe(true);
    const img = content.find((b) => b.type === 'image');
    expect(img?.source?.type).toBe('base64');
    expect(img?.source?.data).toBe('aGVsbG8=');
  });

  it('accepts a Cyrillic text receipt', async () => {
    const { client } = buildClient(async () => toolUseResponse(VALID));
    const extract = buildExtractReceipt(client);
    expect(
      await extract({ kind: 'text', text: 'Чек: Аэрофлот 480.00 USD 12.05.2026' }),
    ).toEqual(VALID);
  });
});

describe('extractReceipt — pre-flight image rejection', () => {
  it('throws BEFORE calling the LLM when image bytes exceed 5 MB', async () => {
    const { client, create } = buildClient(async () => toolUseResponse(VALID));
    const extract = buildExtractReceipt(client);
    await expect(
      extract({
        kind: 'image',
        data: 'aGVsbG8=',
        mimeType: 'image/jpeg',
        bytes: 6 * 1024 * 1024,
      }),
    ).rejects.toBeInstanceOf(LlmParseError);
    expect(create).not.toHaveBeenCalled();
  });

  it('throws BEFORE calling the LLM on disallowed mime type', async () => {
    const { client, create } = buildClient(async () => toolUseResponse(VALID));
    const extract = buildExtractReceipt(client);
    await expect(
      extract({
        kind: 'image',
        data: 'aGVsbG8=',
        mimeType: 'application/pdf',
        bytes: 1000,
      }),
    ).rejects.toBeInstanceOf(LlmParseError);
    expect(create).not.toHaveBeenCalled();
  });
});

describe('extractReceipt — PII and schema defences', () => {
  it('PASSPORT-LEAK rejection: extra passportNumber/fullName fields throw LlmParseError', async () => {
    const { client } = buildClient(async () =>
      toolUseResponse({
        ...VALID,
        passportNumber: 'AB1234567',
        fullName: 'John Doe',
      }),
    );
    const extract = buildExtractReceipt(client);
    await expect(
      extract({ kind: 'text', text: 'receipt' }),
    ).rejects.toBeInstanceOf(LlmParseError);
  });

  it('rejects card data fields', async () => {
    const { client } = buildClient(async () =>
      toolUseResponse({ ...VALID, cardNumber: '4242424242424242', cardLast4: '4242' }),
    );
    const extract = buildExtractReceipt(client);
    await expect(
      extract({ kind: 'text', text: 'receipt' }),
    ).rejects.toBeInstanceOf(LlmParseError);
  });

  it('rejects a response missing capturedAt', async () => {
    const { client } = buildClient(async () =>
      toolUseResponse({
        amountUsd: 480,
        currency: 'USD',
        vendor: 'Iberia',
      }),
    );
    const extract = buildExtractReceipt(client);
    await expect(extract({ kind: 'text', text: 'r' })).rejects.toBeInstanceOf(
      LlmParseError,
    );
  });

  it('rejects a negative amount', async () => {
    const { client } = buildClient(async () =>
      toolUseResponse({ ...VALID, amountUsd: -50 }),
    );
    const extract = buildExtractReceipt(client);
    await expect(extract({ kind: 'text', text: 'r' })).rejects.toBeInstanceOf(
      LlmParseError,
    );
  });

  it('rejects a malformed currency code (length != 3)', async () => {
    const { client } = buildClient(async () =>
      toolUseResponse({ ...VALID, currency: 'US' }),
    );
    const extract = buildExtractReceipt(client);
    await expect(extract({ kind: 'text', text: 'r' })).rejects.toBeInstanceOf(
      LlmParseError,
    );
  });
});

describe('extractReceipt — wiring and prompt defences', () => {
  it('throws LlmParseError when the response has no tool_use block', async () => {
    const { client } = buildClient(async () =>
      textOnlyResponse('I cannot extract.'),
    );
    const extract = buildExtractReceipt(client);
    await expect(extract({ kind: 'text', text: 'r' })).rejects.toBeInstanceOf(
      LlmParseError,
    );
  });

  it('strips HTML from text input before sending to the model', async () => {
    const { client, create } = buildClient(async () => toolUseResponse(VALID));
    const extract = buildExtractReceipt(client);
    await extract({
      kind: 'text',
      text: "<script>alert('xss')</script>Iberia 480 USD",
    });
    const content = lastCall(create).messages[0]!.content as string;
    expect(content).not.toContain('<script>');
    expect(content).not.toContain('alert');
    expect(content).toContain('Iberia');
    expect(content).toContain('<receipt>');
  });

  it('system prompt explicitly forbids passport and card extraction', async () => {
    const { client, create } = buildClient(async () => toolUseResponse(VALID));
    const extract = buildExtractReceipt(client);
    await extract({ kind: 'text', text: 'r' });
    const system = lastCall(create).system;
    expect(system).toMatch(/DO NOT EXTRACT/);
    expect(system.toLowerCase()).toContain('passport number');
    expect(system.toLowerCase()).toContain('card number');
  });
});
