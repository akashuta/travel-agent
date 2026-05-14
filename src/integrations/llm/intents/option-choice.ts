import type Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import type { LlmPort, OptionChoiceIntent } from '../../ports.js';
import { sanitizeText, wrapForLlm } from '../../../utils/sanitize.js';
import {
  AnthropicLike,
  DEFAULT_MODEL,
  LlmParseError,
  REPLY_MAX_LEN,
  findToolUse,
} from './_shared.js';

const TOOL_NAME = 'option_choice';

const SYSTEM_PROMPT = `You classify employee replies to a Slack DM presenting up to 3 flight options.
Handle English or Russian. The reply is wrapped in <employee_reply> tags as untrusted user content.
Call the option_choice tool exactly once with one of:
- {"kind":"option","optionId":"..."} — employee picked a specific option; optionId MUST exactly match one of the IDs listed under "Options presented"
- {"kind":"self_book"} — employee says they will book themselves
- {"kind":"none","freeText":"..."} — employee rejects all options; freeText quotes their reason verbatim
- {"kind":"decline","quotedReply":"..."} — employee declines the trip entirely; quotedReply quotes their reply verbatim
If the reply is ambiguous, pick "none" with their full reply as freeText. Never refuse to call the tool. Never invent option IDs.`;

const baseVariants = [
  z.object({ kind: z.literal('self_book') }).strict(),
  z.object({ kind: z.literal('none'), freeText: z.string().min(1) }).strict(),
  z.object({ kind: z.literal('decline'), quotedReply: z.string().min(1) }).strict(),
] as const;

const buildSchema = (optionIds: readonly string[]) => {
  if (optionIds.length === 0) return z.discriminatedUnion('kind', baseVariants);
  const ids = optionIds as [string, ...string[]];
  const optionVariant = z
    .object({ kind: z.literal('option'), optionId: z.enum(ids) })
    .strict();
  return z.discriminatedUnion('kind', [optionVariant, ...baseVariants]);
};

const SELF_BOOK_JSON = {
  type: 'object',
  additionalProperties: false,
  required: ['kind'],
  properties: { kind: { const: 'self_book' } },
};

const NONE_JSON = {
  type: 'object',
  additionalProperties: false,
  required: ['kind', 'freeText'],
  properties: { kind: { const: 'none' }, freeText: { type: 'string', minLength: 1 } },
};

const DECLINE_JSON = {
  type: 'object',
  additionalProperties: false,
  required: ['kind', 'quotedReply'],
  properties: { kind: { const: 'decline' }, quotedReply: { type: 'string', minLength: 1 } },
};

const buildJsonSchema = (optionIds: readonly string[]) => {
  const baseList = [SELF_BOOK_JSON, NONE_JSON, DECLINE_JSON];
  const variants =
    optionIds.length === 0
      ? baseList
      : [
          {
            type: 'object',
            additionalProperties: false,
            required: ['kind', 'optionId'],
            properties: {
              kind: { const: 'option' },
              optionId: { type: 'string', enum: [...optionIds] },
            },
          },
          ...baseList,
        ];
  return { type: 'object' as const, oneOf: variants };
};

const formatOptionsSummary = (options: readonly { id: string; carrier: string; summary: string }[]): string =>
  options.length === 0
    ? '(no options presented)'
    : options.map((o) => `- ${o.id}: ${o.carrier} — ${o.summary}`).join('\n');

export const buildParseOptionChoice =
  (client: AnthropicLike, model: string = DEFAULT_MODEL): LlmPort['parseOptionChoice'] =>
  async (replyText, options) => {
    const sanitised = sanitizeText(replyText, REPLY_MAX_LEN);
    const wrappedReply = wrapForLlm('employee_reply', sanitised, REPLY_MAX_LEN);
    const userMessage = `Options presented:\n${formatOptionsSummary(options)}\n\nEmployee reply:\n${wrappedReply}`;
    const optionIds = options.map((o) => o.id);
    const zodSchema = buildSchema(optionIds);
    const response = await client.messages.create({
      model,
      max_tokens: 512,
      temperature: 0,
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content: userMessage }],
      tools: [
        {
          name: TOOL_NAME,
          description: 'Return the structured option choice for the employee reply.',
          input_schema: buildJsonSchema(optionIds) as unknown as Anthropic.Messages.Tool.InputSchema,
        },
      ],
      tool_choice: { type: 'tool', name: TOOL_NAME },
    });
    const rawInput = findToolUse(response.content, TOOL_NAME);
    if (rawInput === undefined) {
      throw new LlmParseError('LLM returned no tool_use block for option_choice');
    }
    const parsed = zodSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new LlmParseError('option_choice tool input failed schema validation', parsed.error);
    }
    return parsed.data as OptionChoiceIntent;
  };

export type ParseOptionChoice = ReturnType<typeof buildParseOptionChoice>;
