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

export type VisaDetailFields = Readonly<{
  maxStayDays?: number | null;
  passportValidityMonths?: number | null;
  returnTicketRequired?: boolean;
  onwardTravelRequired?: boolean;
}>;

export const visaDetailLines = (f: VisaDetailFields): readonly string[] =>
  [
    f.maxStayDays != null ? `• Max stay: ${f.maxStayDays} days` : null,
    f.passportValidityMonths != null
      ? `• Passport must be valid ${f.passportValidityMonths}+ months`
      : null,
    f.returnTicketRequired ? '• Return/onward ticket required' : null,
    f.onwardTravelRequired ? '• Proof of onward travel required' : null,
  ].filter((line): line is string => line !== null);
