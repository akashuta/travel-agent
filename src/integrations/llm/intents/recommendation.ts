import type { LlmPort } from '../../ports.js';
import { sanitizeJson, wrapForLlm } from '../../../utils/sanitize.js';
import { AnthropicLike, DEFAULT_MODEL, findFirstText } from './_shared.js';

const RECOMMENDATION_SYSTEM_PROMPT = `You are summarising the top flight options for a corporate offsite booking.
Given up to 3 option summaries (carrier, price USD, duration, stop count), output ONE OR TWO SENTENCES
calling out the most useful trade-off (e.g. cheapest direct, fastest, balanced). Do NOT pick a single winner.
Keep it under 280 characters total.`;

const RECOMMENDATION_MAX_LEN = 8_000;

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
    return findFirstText(response.content);
  };

export type GenerateRecommendation = ReturnType<typeof buildGenerateRecommendation>;
