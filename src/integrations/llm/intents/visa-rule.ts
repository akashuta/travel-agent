import type Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { sanitizeText, wrapForLlm } from '../../../utils/sanitize.js';
import type { NormalizedRow, RawRow } from '../../../services/visa-ingest/types.js';
import { AnthropicLike, DEFAULT_MODEL, LlmParseError, findToolUse } from './_shared.js';

const TOOL_NAME = 'visa_rule';
const ISO2_RE = /^[A-Z]{2}$/;
const MAX_RAW_ROW_LEN = 2_000;
const MAX_NAME_LEN = 200;

const visaRequirementSchema = z.enum([
  'visa_free',
  'visa_on_arrival',
  'e_visa',
  'visa_required',
  'no_entry',
]);

export const normalizedRowSchema: z.ZodType<NormalizedRow> = z
  .object({
    passportCountry: z.string().length(2).regex(ISO2_RE),
    destinationCountry: z.string().length(2).regex(ISO2_RE),
    requirement: visaRequirementSchema,
    maxStayDays: z.number().int().positive().max(3650).nullable(),
    passportValidityMonths: z.number().int().positive().max(24).nullable(),
    returnTicketRequired: z.boolean(),
    onwardTravelRequired: z.boolean(),
    notes: z.string().max(500).nullable(),
    sourceUrl: z.string().url(),
  })
  .strict();

const TOOL_INPUT_SCHEMA = {
  type: 'object' as const,
  additionalProperties: false,
  required: [
    'passportCountry',
    'destinationCountry',
    'requirement',
    'maxStayDays',
    'passportValidityMonths',
    'returnTicketRequired',
    'onwardTravelRequired',
    'notes',
    'sourceUrl',
  ],
  properties: {
    passportCountry: { type: 'string', minLength: 2, maxLength: 2, pattern: '^[A-Z]{2}$' },
    destinationCountry: { type: 'string', minLength: 2, maxLength: 2, pattern: '^[A-Z]{2}$' },
    requirement: {
      type: 'string',
      enum: ['visa_free', 'visa_on_arrival', 'e_visa', 'visa_required', 'no_entry'],
    },
    maxStayDays: { type: ['integer', 'null'], minimum: 1, maximum: 3650 },
    passportValidityMonths: { type: ['integer', 'null'], minimum: 1, maximum: 24 },
    returnTicketRequired: { type: 'boolean' },
    onwardTravelRequired: { type: 'boolean' },
    notes: { type: ['string', 'null'], maxLength: 500 },
    sourceUrl: { type: 'string', format: 'uri' },
  },
};

export const VISA_NORMALIZE_SYSTEM_PROMPT = `You normalize one row from a Wikipedia visa-requirements table into a fixed JSON shape.

INPUTS (each wrapped in XML tags):
- <passport_country>: ISO alpha-2 of the passport holder.
- <destination_name>: country name as it appears in the row's first cell.
- <raw_row>: pipe-joined cell text from the same row.
- <source_url>: the Wikipedia page URL (return verbatim as sourceUrl).

YOU MUST:
- Map <destination_name> to its ISO alpha-2 code. If you cannot, return destinationCountry = "??" (the zod layer will reject it — that is the desired outcome).
- Read requirement, max stay, passport validity, return-ticket, onward-travel ONLY from <raw_row>. Do not consult prior knowledge of visa policy or your training data or memory.
- maxStayDays: the permitted stay length in DAYS stated in the row, as a positive integer; null if not stated.
- passportValidityMonths: null UNLESS the row explicitly states a required passport-validity duration; express it in whole MONTHS (1-24). NEVER put stay-day counts, reference/footnote numbers, or any other unrelated figure here.
- Ignore stray reference/footnote numbers in the text (e.g. a lone "77" next to "Visa not required") — they are Wikipedia citation markers, not data.
- Output only the tool call. No prose.
- Set requirement to the closest match from: visa_free, visa_on_arrival, e_visa, visa_required, no_entry. "Freedom of movement" or "Visa not required" → visa_free. "Visa on arrival" → visa_on_arrival. "eVisa" / "Electronic travel authority" / "ETA" / "ESTA" → e_visa. "Visa required" → visa_required. "Admission refused" / "No admittance" / "Banned" → no_entry.
- notes: brief excerpt of relevant caveats from the raw row (biometric, ESTA, ETA, etc.), or null if none.
- Return passportCountry verbatim from <passport_country>.

YOU MUST NEVER:
- Use prior knowledge or memory of visa rules — formatting only.
- Invent fields not present in the schema.
- Override what the row literally says because it "seems wrong". Garbage in / garbage out is desired; corrections happen via human verification.`;

const buildUserMessage = (passportIso2: string, row: RawRow): string =>
  [
    wrapForLlm('passport_country', sanitizeText(passportIso2, 8), 8),
    wrapForLlm('destination_name', sanitizeText(row.destinationName, MAX_NAME_LEN), MAX_NAME_LEN),
    wrapForLlm('raw_row', sanitizeText(row.rawCells.join(' | '), MAX_RAW_ROW_LEN), MAX_RAW_ROW_LEN),
    wrapForLlm('source_url', sanitizeText(row.sourceUrl, 500), 500),
  ].join('\n');

export type NormalizeVisaRow = (passportIso2: string, row: RawRow) => Promise<NormalizedRow>;

export const buildNormalizeVisaRow =
  (client: AnthropicLike, model: string = DEFAULT_MODEL): NormalizeVisaRow =>
  async (passportIso2, row) => {
    const response = await client.messages.create({
      model,
      max_tokens: 512,
      temperature: 0,
      system: VISA_NORMALIZE_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: buildUserMessage(passportIso2, row) }],
      tools: [
        {
          name: TOOL_NAME,
          description: 'Normalize one wikitable visa row into the fixed schema. No extra fields.',
          input_schema: TOOL_INPUT_SCHEMA as unknown as Anthropic.Messages.Tool.InputSchema,
        },
      ],
      tool_choice: { type: 'tool', name: TOOL_NAME },
    });
    const raw = findToolUse(response.content, TOOL_NAME);
    if (raw === undefined) {
      throw new LlmParseError('LLM returned no tool_use block for visa_rule');
    }
    const parsed = normalizedRowSchema.safeParse(raw);
    if (!parsed.success) {
      throw new LlmParseError('visa_rule tool input failed schema validation', parsed.error);
    }
    return parsed.data;
  };
