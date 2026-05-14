import { describe, expect, it } from 'vitest';
import { buildHarness, makeJob } from '../_doubles.js';
import { makeSheetSyncHandler } from '../../../src/jobs/handlers/sheet-sync.js';

describe('sheet-sync handler', () => {
  it('runs healthCheck and returns without throwing', async () => {
    const harness = buildHarness(null);
    const handler = makeSheetSyncHandler(harness.deps);

    await expect(handler(makeJob({ bookingId: 'sheet-sync', enqueuedAt: 1 }))).resolves.not.toThrow();
  });
});
