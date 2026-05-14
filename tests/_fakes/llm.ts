import { vi } from 'vitest';
import type { ReceiptData } from '../../src/graph/state.js';
import type {
  ConfirmationIntent,
  LlmPort,
  OptionChoiceIntent,
} from '../../src/integrations/ports.js';

const defaultConfirmation: ConfirmationIntent = Object.freeze({ kind: 'confirm' });
const defaultOptionChoice: OptionChoiceIntent = Object.freeze({
  kind: 'none',
  freeText: '',
});
const defaultReceipt: ReceiptData = Object.freeze({
  amountUsd: 0,
  currency: 'USD',
  vendor: 'fake-vendor',
  capturedAt: '2026-05-14T00:00:00.000Z',
});

export type LlmFake = Readonly<{
  parseConfirmationIntent: ReturnType<typeof vi.fn>;
  parseOptionChoice: ReturnType<typeof vi.fn>;
  extractReceipt: ReturnType<typeof vi.fn>;
  generateRecommendation: ReturnType<typeof vi.fn>;
}> &
  LlmPort;

export const createLlmFake = (): LlmFake => {
  const parseConfirmationIntent = vi.fn(
    async (): Promise<ConfirmationIntent> => defaultConfirmation,
  );
  const parseOptionChoice = vi.fn(
    async (): Promise<OptionChoiceIntent> => defaultOptionChoice,
  );
  const extractReceipt = vi.fn(async (): Promise<ReceiptData> => defaultReceipt);
  const generateRecommendation = vi.fn(async (): Promise<string> => 'fake recommendation');
  return Object.freeze({
    parseConfirmationIntent,
    parseOptionChoice,
    extractReceipt,
    generateRecommendation,
  });
};
