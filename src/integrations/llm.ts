import Anthropic from '@anthropic-ai/sdk';
import { ChatAnthropic } from '@langchain/anthropic';
import { Client } from 'langsmith';
import { wrapAnthropic } from 'langsmith/wrappers/anthropic';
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

export const RECEIPT_MODEL = 'claude-opus-4-7';

export const buildReceiptLlmClient = (env: Env): Anthropic =>
  new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });

export const applyLangSmithEnv = (env: Env): void => {
  process.env.LANGSMITH_API_KEY = env.LANGSMITH_API_KEY;
  process.env.LANGSMITH_PROJECT = env.LANGSMITH_PROJECT;
  process.env.LANGSMITH_TRACING = 'true';
};

export type TracedAnthropic = Readonly<{
  client: Anthropic;
  flush: () => Promise<void>;
}>;

export const buildTracedAnthropic = (env: Env): TracedAnthropic => {
  const base = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  if (!env.LANGSMITH_API_KEY) {
    return Object.freeze({ client: base, flush: async () => undefined });
  }
  const lsClient = new Client({ apiKey: env.LANGSMITH_API_KEY });
  const client = wrapAnthropic(base, {
    client: lsClient,
    project_name: env.LANGSMITH_PROJECT,
  }) as unknown as Anthropic;
  return Object.freeze({ client, flush: () => lsClient.awaitPendingTraceBatches() });
};
