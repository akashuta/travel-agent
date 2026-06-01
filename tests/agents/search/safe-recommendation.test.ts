import { describe, it, expect, vi } from 'vitest';
import pino from 'pino';
import { safeRecommendation } from '../../../src/agents/search/core.js';
import type { SearchDeps } from '../../../src/agents/search/shared.js';

const logger = pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

describe('safeRecommendation', () => {
  it('forwards the trip prompt to generateRecommendation', async () => {
    const generateRecommendation = vi.fn<(s: unknown, p?: string) => Promise<string>>(async () => 'rec');
    const deps = {
      llm: { generateRecommendation },
      logger,
      tripPrompt: () => 'Prefer morning departures',
    } as unknown as SearchDeps;

    await safeRecommendation(deps, [{} as never]);

    expect(generateRecommendation).toHaveBeenCalledTimes(1);
    expect(generateRecommendation.mock.calls[0]?.[1]).toBe('Prefer morning departures');
  });

  it('passes undefined when there is no trip prompt configured', async () => {
    const generateRecommendation = vi.fn<(s: unknown, p?: string) => Promise<string>>(async () => 'rec');
    const deps = { llm: { generateRecommendation }, logger } as unknown as SearchDeps;

    await safeRecommendation(deps, [{} as never]);

    expect(generateRecommendation.mock.calls[0]?.[1]).toBeUndefined();
  });
});
