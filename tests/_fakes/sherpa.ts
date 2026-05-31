import { vi } from 'vitest';
import type { VisaCheckOutcome } from '../../src/integrations/sherpa.js';
import type { SherpaPort } from '../../src/integrations/ports.js';

const defaultOutcome: VisaCheckOutcome = Object.freeze({
  requirement: 'visa_required',
  notes: 'no visa rule on record',
  source: 'unknown',
  sourceUrl: null,
  confidence: 'unknown',
  maxStayDays: null,
  passportValidityMonths: null,
  returnTicketRequired: false,
  onwardTravelRequired: false,
});

export type SherpaFake = Readonly<{
  checkVisa: ReturnType<typeof vi.fn>;
}> &
  SherpaPort;

export const createSherpaFake = (): SherpaFake => {
  const checkVisa = vi.fn(async (): Promise<VisaCheckOutcome> => defaultOutcome);
  return Object.freeze({ checkVisa });
};
