import Anthropic from '@anthropic-ai/sdk';
import { ChatAnthropic } from '@langchain/anthropic';
import type { Env } from '../config/env.js';

export type LlmClients = Readonly<{
  chatAnthropic: ChatAnthropic;
  anthropic: Anthropic;
}>;

export const buildLlmClients = (env: Env): LlmClients => {
  const chatAnthropic = new ChatAnthropic({
    apiKey: env.ANTHROPIC_API_KEY,
    model: 'claude-sonnet-4-6',
    temperature: 0,
  });
  const anthropic = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  return Object.freeze({ chatAnthropic, anthropic });
};

export const buildReceiptLlmClient = (env: Env): ChatAnthropic =>
  new ChatAnthropic({
    apiKey: env.ANTHROPIC_API_KEY,
    model: 'claude-opus-4-7',
    temperature: 0,
  });

export const applyLangSmithEnv = (env: Env): void => {
  process.env.LANGSMITH_API_KEY = env.LANGSMITH_API_KEY;
  process.env.LANGSMITH_PROJECT = env.LANGSMITH_PROJECT;
  process.env.LANGSMITH_TRACING = 'true';
};
