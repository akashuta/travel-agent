export type VisaRequirement =
  | 'visa_free'
  | 'visa_on_arrival'
  | 'e_visa'
  | 'visa_required'
  | 'no_entry';

export type RawRow = Readonly<{
  destinationName: string;
  rawCells: readonly string[];
  sourceUrl: string;
}>;

export type NormalizedRow = Readonly<{
  passportCountry: string;
  destinationCountry: string;
  requirement: VisaRequirement;
  maxStayDays: number | null;
  passportValidityMonths: number | null;
  returnTicketRequired: boolean;
  onwardTravelRequired: boolean;
  notes: string | null;
  sourceUrl: string;
}>;

export type QuarantineEntry = Readonly<{
  runId: string;
  passportCountry: string;
  rawInput: RawRow;
  error: string;
  at: string;
}>;

export type IngestCounts = Readonly<{
  passportsProcessed: number;
  rowsInserted: number;
  rowsChanged: number;
  rowsUnchanged: number;
  rowsSkippedHumanVerified: number;
  rowsQuarantined: number;
  pagesSkipped: number;
  zeroRowPassports: readonly string[];
  failedPassports: readonly string[];
  durationMs: number;
}>;

export type WriteCounts = Readonly<{
  inserted: number;
  changed: number;
  unchanged: number;
  skippedHumanVerified: number;
}>;
