import type { VisaCheckOutcome } from '../../integrations/sherpa.js';
import type { VisaCheckResult, VisaStatus } from '../../graph/state.js';
import type { VisaRequirement } from '../../db/visa-rules.js';

const STATUS_FOR: Readonly<Record<VisaRequirement, VisaStatus>> = Object.freeze({
  visa_free: 'no_visa',
  visa_on_arrival: 'visa_on_arrival',
  e_visa: 'e_visa',
  visa_required: 'full_visa',
  no_entry: 'full_visa',
});

const statusFromOutcome = (outcome: VisaCheckOutcome): VisaStatus =>
  outcome.confidence === 'unknown' ? 'unknown' : STATUS_FOR[outcome.requirement];

export const toVisaCheckResult = (outcome: VisaCheckOutcome): VisaCheckResult => ({
  status: statusFromOutcome(outcome),
  source: outcome.confidence === 'unknown' ? 'unknown' : 'sqlite',
  notes: outcome.notes,
  required: outcome.requirement !== 'visa_free',
  maxStayDays: outcome.maxStayDays,
  passportValidityMonths: outcome.passportValidityMonths,
  returnTicketRequired: outcome.returnTicketRequired,
  onwardTravelRequired: outcome.onwardTravelRequired,
});
