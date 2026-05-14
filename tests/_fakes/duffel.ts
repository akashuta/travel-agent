import { vi } from 'vitest';
import type { DuffelSearchResult } from '../../src/integrations/duffel.js';
import type { DuffelPort } from '../../src/integrations/ports.js';

const defaultResult: DuffelSearchResult = Object.freeze({
  offerRequestId: 'orq-test',
  summaries: Object.freeze([]),
  fetchedAt: '2026-05-14T00:00:00.000Z',
});

export type DuffelFake = Readonly<{
  searchFlights: ReturnType<typeof vi.fn>;
}> &
  DuffelPort;

export const createDuffelFake = (): DuffelFake => {
  const searchFlights = vi.fn(async (): Promise<DuffelSearchResult> => defaultResult);
  return Object.freeze({ searchFlights });
};
