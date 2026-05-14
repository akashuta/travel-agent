import type Anthropic from '@anthropic-ai/sdk';

export class LlmParseError extends Error {
  public override readonly cause?: unknown;
  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = 'LlmParseError';
    this.cause = cause;
  }
}

export const REPLY_MAX_LEN = 4096;
export const DEFAULT_MODEL = 'claude-sonnet-4-6';

export type AnthropicLike = Pick<Anthropic, 'messages'>;

export const findToolUse = (
  content: Anthropic.Messages.Message['content'],
  toolName: string,
): unknown => {
  const block = content.find((c) => c.type === 'tool_use' && c.name === toolName);
  if (!block || block.type !== 'tool_use') return undefined;
  return block.input;
};

export const findFirstText = (content: Anthropic.Messages.Message['content']): string => {
  const block = content.find((c) => c.type === 'text');
  return block && block.type === 'text' ? block.text.trim() : '';
};
