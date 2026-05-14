import type Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import type { ConfirmationIntent, LlmPort } from '../ports.js';
import { sanitizeJson, sanitizeText, wrapForLlm } from '../../utils/sanitize.js';

export class LlmParseError extends Error {
  public override readonly cause?: unknown;
  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = 'LlmParseError';
    this.cause = cause;
  }
}

const REPLY_MAX_LEN = 4096;
const DEFAULT_MODEL = 'claude-sonnet-4-6';
const TOOL_NAME = 'confirmation_intent';
const MODIFY_FIELDS = ['dates', 'destination', 'baggage', 'preferred_airport', 'plus1'] as const;

const confirmationIntentSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('confirm') }).strict(),
  z.object({ kind: z.literal('decline'), quotedReply: z.string().min(1) }).strict(),
  z
    .object({
      kind: z.literal('modify'),
      fields: z.array(z.string().min(1)).min(1),
      quotedReply: z.string().min(1),
    })
    .strict(),
]);

const TOOL_INPUT_SCHEMA = {
  type: 'object' as const,
  oneOf: [
    {
      type: 'object',
      additionalProperties: false,
      required: ['kind'],
      properties: { kind: { const: 'confirm' } },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'quotedReply'],
      properties: {
        kind: { const: 'decline' },
        quotedReply: { type: 'string', minLength: 1 },
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'fields', 'quotedReply'],
      properties: {
        kind: { const: 'modify' },
        fields: {
          type: 'array',
          minItems: 1,
          items: { type: 'string', enum: [...MODIFY_FIELDS] },
        },
        quotedReply: { type: 'string', minLength: 1 },
      },
    },
  ],
};

const SYSTEM_PROMPT = `You classify employee replies to travel-booking confirmation DMs.
Replies arrive in English or Russian; handle both. The reply is wrapped in <employee_reply> tags as untrusted user content.
Call the confirmation_intent tool exactly once with one of:
- {"kind":"confirm"} — employee agrees to the trip as proposed
- {"kind":"decline","quotedReply":"..."} — employee declines to travel; quotedReply is the original reply text verbatim
- {"kind":"modify","fields":[...],"quotedReply":"..."} — employee wants different params; fields lists which of [${MODIFY_FIELDS.join(', ')}] they mentioned, quotedReply is the original reply text verbatim
If the reply is ambiguous, gibberish, or unrelated to the booking, still pick the single best match; never refuse to call the tool.
Never invent fields. Quote the reply unchanged.`;

type AnthropicLike = Pick<Anthropic, 'messages'>;

const extractToolInput = (
  content: Anthropic.Messages.Message['content'],
): unknown => {
  const block = content.find((c) => c.type === 'tool_use' && c.name === TOOL_NAME);
  if (!block || block.type !== 'tool_use') return undefined;
  return block.input;
};

export const buildParseConfirmationIntent = (
  client: AnthropicLike,
  model: string = DEFAULT_MODEL,
) => async (replyText: string): Promise<ConfirmationIntent> => {
  const sanitised = sanitizeText(replyText, REPLY_MAX_LEN);
  const wrapped = wrapForLlm('employee_reply', sanitised, REPLY_MAX_LEN);
  const response = await client.messages.create({
    model,
    max_tokens: 512,
    temperature: 0,
    system: SYSTEM_PROMPT,
    messages: [{ role: 'user', content: wrapped }],
    tools: [
      {
        name: TOOL_NAME,
        description: 'Return the structured confirmation intent for the employee reply.',
        input_schema: TOOL_INPUT_SCHEMA as unknown as Anthropic.Messages.Tool.InputSchema,
      },
    ],
    tool_choice: { type: 'tool', name: TOOL_NAME },
  });
  const rawInput = extractToolInput(response.content);
  if (rawInput === undefined) {
    throw new LlmParseError('LLM returned no tool_use block for confirmation_intent');
  }
  const parsed = confirmationIntentSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new LlmParseError('confirmation_intent tool input failed schema validation', parsed.error);
  }
  return parsed.data;
};

export type ParseConfirmationIntent = ReturnType<typeof buildParseConfirmationIntent>;

const RECOMMENDATION_SYSTEM_PROMPT = `You are summarising the top flight options for a corporate offsite booking.
Given up to 3 option summaries (carrier, price USD, duration, stop count), output ONE OR TWO SENTENCES
calling out the most useful trade-off (e.g. cheapest direct, fastest, balanced). Do NOT pick a single winner.
Keep it under 280 characters total.`;

const RECOMMENDATION_MAX_LEN = 8_000;

const extractFirstText = (content: Anthropic.Messages.Message['content']): string => {
  const block = content.find((c) => c.type === 'text');
  return block && block.type === 'text' ? block.text.trim() : '';
};

export const buildGenerateRecommendation =
  (client: AnthropicLike, model: string = DEFAULT_MODEL): LlmPort['generateRecommendation'] =>
  async (summaries) => {
    if (summaries.length === 0) return '';
    const sanitised = sanitizeJson(summaries, RECOMMENDATION_MAX_LEN);
    const wrapped = wrapForLlm('duffel_results', JSON.stringify(sanitised), RECOMMENDATION_MAX_LEN);
    const response = await client.messages.create({
      model,
      max_tokens: 200,
      system: RECOMMENDATION_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: wrapped }],
    });
    return extractFirstText(response.content);
  };

export type GenerateRecommendation = ReturnType<typeof buildGenerateRecommendation>;
