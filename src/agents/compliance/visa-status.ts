import type { VisaCheckOutcome } from '../../integrations/sherpa.js';
import type { VisaCheckResult } from '../../graph/state.js';

const buildNotes = (outcome: VisaCheckOutcome): string | null => {
  const parts: readonly string[] = [
    outcome.details ?? '',
    outcome.applyLink ? `Apply: ${outcome.applyLink}` : '',
  ].filter((s) => s.length > 0);
  return parts.length === 0 ? null : parts.join(' — ');
};

export const toVisaCheckResult = (outcome: VisaCheckOutcome): VisaCheckResult => ({
  status: outcome.status,
  source: outcome.source,
  notes: buildNotes(outcome),
  required: outcome.status !== 'no_visa',
});
