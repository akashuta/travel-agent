import { vi } from 'vitest';
import type { JobsPort } from '../../src/integrations/ports.js';

export type JobsFake = Readonly<{
  schedule: ReturnType<typeof vi.fn>;
  cancelByPrefix: ReturnType<typeof vi.fn>;
}> &
  JobsPort;

export const createJobsFake = (): JobsFake => {
  const schedule = vi.fn(async (): Promise<void> => undefined);
  const cancelByPrefix = vi.fn(async (): Promise<void> => undefined);
  return Object.freeze({ schedule, cancelByPrefix });
};
