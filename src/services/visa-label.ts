import type { VisaCheckResult, VisaStatus } from '../graph/state.js';

const LABEL_BY_STATUS: Readonly<Record<VisaStatus, string>> = Object.freeze({
  no_visa: 'not required',
  e_visa: 'e-Visa',
  visa_on_arrival: 'visa on arrival',
  full_visa: 'required',
  unknown: 'unverified',
});

export const visaLabel = (visaStatus: VisaCheckResult | null | undefined): string => {
  const status = visaStatus?.status;
  return status ? LABEL_BY_STATUS[status] : 'unverified';
};
