import type Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import type { LlmPort, ReceiptInput } from '../../ports.js';
import type { ReceiptData } from '../../../graph/state.js';
import { sanitizeText, wrapForLlm } from '../../../utils/sanitize.js';
import { RECEIPT_MODEL } from '../../llm.js';
import { AnthropicLike, LlmParseError, findToolUse } from './_shared.js';

const TOOL_NAME = 'receipt_data';
const RECEIPT_MAX_LEN = 8_192;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_IMAGE_MIME = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const;

export const receiptDataSchema = z
  .object({
    amountUsd: z.number().positive(),
    currency: z.string().length(3),
    vendor: z.string().min(1).max(200),
    capturedAt: z.string().min(1),
  })
  .strict();

const TOOL_INPUT_SCHEMA = {
  type: 'object' as const,
  additionalProperties: false,
  required: ['amountUsd', 'currency', 'vendor', 'capturedAt'],
  properties: {
    amountUsd: { type: 'number', exclusiveMinimum: 0 },
    currency: { type: 'string', minLength: 3, maxLength: 3 },
    vendor: { type: 'string', minLength: 1, maxLength: 200 },
    capturedAt: { type: 'string', minLength: 1 },
  },
};

export const RECEIPT_SYSTEM_PROMPT = `You extract structured data from a flight purchase receipt.
You receive a receipt (text or image). Extract ONLY these four fields:
- amountUsd: total paid in USD (number). If the receipt is in another currency and shows the USD equivalent, use it; otherwise report the source amount and set currency accordingly.
- currency: ISO 4217 three-letter code (e.g. "USD", "EUR", "RUB").
- vendor: the airline or booking service name (e.g. "Iberia", "Booking.com").
- capturedAt: the date/time the receipt was issued (ISO 8601). If only a date is present, use noon UTC on that date.

CRITICAL — DO NOT EXTRACT OR REPORT:
- Passenger passport number, full name, date of birth, or nationality.
- Credit/debit card numbers, CVV, expiry date, card last four digits, or any payment-method identifier.
- Booking reference codes that contain personal data.
- Any field not in the list above.
If the receipt contains personal or payment data, ignore those fields entirely.
Your tool call must match the schema exactly — no extra fields, ever.`;

const buildUserContent = (
  input: ReceiptInput,
): string | readonly Anthropic.Messages.ContentBlockParam[] => {
  if (input.kind === 'text') {
    return wrapForLlm('receipt', sanitizeText(input.text, RECEIPT_MAX_LEN), RECEIPT_MAX_LEN);
  }
  const imageBlock: Anthropic.Messages.ImageBlockParam = {
    type: 'image',
    source: {
      type: 'base64',
      media_type: input.mimeType as 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp',
      data: input.data,
    },
  };
  const textBlock: Anthropic.Messages.TextBlockParam = {
    type: 'text',
    text: 'Extract the receipt data from the attached image.',
  };
  return [imageBlock, textBlock];
};

const validateImage = (input: ReceiptInput): void => {
  if (input.kind !== 'image') return;
  if (input.bytes > MAX_IMAGE_BYTES) {
    throw new LlmParseError(
      `receipt image exceeds ${MAX_IMAGE_BYTES} bytes (got ${input.bytes})`,
    );
  }
  if (!ALLOWED_IMAGE_MIME.includes(input.mimeType as (typeof ALLOWED_IMAGE_MIME)[number])) {
    throw new LlmParseError(`receipt image mimeType not allowed: ${input.mimeType}`);
  }
};

export const buildExtractReceipt =
  (client: AnthropicLike, model: string = RECEIPT_MODEL): LlmPort['extractReceipt'] =>
  async (input: ReceiptInput): Promise<ReceiptData> => {
    validateImage(input);
    const userContent = buildUserContent(input);
    const response = await client.messages.create({
      model,
      max_tokens: 512,
      temperature: 0,
      system: RECEIPT_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: userContent as never }],
      tools: [
        {
          name: TOOL_NAME,
          description: 'Return the four structured receipt fields. No extra fields permitted.',
          input_schema: TOOL_INPUT_SCHEMA as unknown as Anthropic.Messages.Tool.InputSchema,
        },
      ],
      tool_choice: { type: 'tool', name: TOOL_NAME },
    });
    const rawInput = findToolUse(response.content, TOOL_NAME);
    if (rawInput === undefined) {
      throw new LlmParseError('LLM returned no tool_use block for receipt_data');
    }
    const parsed = receiptDataSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new LlmParseError('receipt_data tool input failed schema validation', parsed.error);
    }
    return parsed.data;
  };

export type ExtractReceipt = ReturnType<typeof buildExtractReceipt>;
