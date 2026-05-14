import { vi } from 'vitest';
import type { VisaCheckOutcome } from '../../src/integrations/sherpa.js';
import type { SherpaPort } from '../../src/integrations/ports.js';

const defaultOutcome: VisaCheckOutcome = Object.freeze({
  status: 'unknown',
  source: 'static-mapping',
  passport: 'XX',
  destination: 'YY',
  details: null,
  applyLink: null,
});

export type SherpaFake = Readonly<{
  checkVisa: ReturnType<typeof vi.fn>;
}> &
  SherpaPort;

export const createSherpaFake = (): SherpaFake => {
  const checkVisa = vi.fn(async (): Promise<VisaCheckOutcome> => defaultOutcome);
  return Object.freeze({ checkVisa });
};
