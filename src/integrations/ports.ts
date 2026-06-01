import type { SlackBlock } from './slack-blocks.js';
import type { SlackMessageRef } from './slack.js';
import type {
  DuffelSearchParams,
  DuffelSearchResult,
} from './duffel.js';
import type { DuffelOptionSummary } from './duffel-mapper.js';
import type { BookingEmailDetails } from './gmail-template.js';
import type { VisaCheckOutcome } from './sherpa.js';
import type { AgentWritableFields, AuditSheetEntry, BookingRow, BookingRowInput } from './sheets-schema.js';
import type { MainQueueName } from '../jobs/queue-names.js';
import type { JobData } from '../jobs/types.js';
import type { FlightOption, ReceiptData } from '../graph/state.js';

export type UserProfile = Readonly<{
  realName: string | null;
  displayName: string | null;
  title: string | null;
}>;

export type SlackPort = Readonly<{
  getUserProfile(slackId: string): Promise<UserProfile>;
  sendEmployeeDm(
    employeeSlackId: string,
    blocks: readonly SlackBlock[],
    fallbackText: string,
  ): Promise<SlackMessageRef>;
  sendCoordinatorDm(
    blocks: readonly SlackBlock[],
    fallbackText: string,
  ): Promise<SlackMessageRef>;
  sendEscalation(
    target: string,
    bookingId: string,
    reason: string,
    context: string,
  ): Promise<SlackMessageRef>;
  listUsers(): Promise<readonly { id: string; name: string }[]>;
}>;

export type DuffelPort = Readonly<{
  searchFlights(params: DuffelSearchParams): Promise<DuffelSearchResult>;
}>;

export type SheetsBookingLocator = Readonly<{
  rowNumber: number;
  trigger: string;
}>;

export type SheetsPort = Readonly<{
  readAllRows(): Promise<readonly BookingRow[]>;
  updateRow(rowNumber: number, fields: AgentWritableFields): Promise<void>;
  clearTrigger(rowNumber: number): Promise<void>;
  appendAuditLog(entry: AuditSheetEntry): Promise<void>;
  findRowByEmployeeId(employeeId: string): Promise<SheetsBookingLocator | null>;
  findRowByBookingId(bookingId: string): Promise<SheetsBookingLocator | null>;
  appendRow(fields: BookingRowInput): Promise<void>;
}>;

export type GmailPort = Readonly<{
  sendConfirmation(
    to: string,
    details: BookingEmailDetails,
  ): Promise<{ messageId: string }>;
}>;

export type SherpaPort = Readonly<{
  checkVisa(
    passportCountry: string,
    destinationCountry: string,
    transitCountries?: readonly string[],
  ): Promise<VisaCheckOutcome>;
}>;

export type JobsPort = Readonly<{
  schedule(
    queue: MainQueueName,
    jobId: string,
    delayMs: number,
    data: JobData,
  ): Promise<void>;
  cancelByPrefix(prefix: string): Promise<void>;
}>;

export type ReceiptInput =
  | Readonly<{ kind: 'text'; text: string }>
  | Readonly<{ kind: 'image'; data: string; mimeType: string; bytes: number }>;

export type ConfirmationIntent = Readonly<
  | { kind: 'confirm' }
  | { kind: 'decline'; quotedReply: string }
  | { kind: 'modify'; fields: readonly string[]; quotedReply: string }
>;

export type OptionChoiceIntent = Readonly<
  | { kind: 'option'; optionId: string }
  | { kind: 'self_book' }
  | { kind: 'none'; freeText: string }
  | { kind: 'decline'; quotedReply: string }
>;

export type LlmPort = Readonly<{
  parseConfirmationIntent(replyText: string): Promise<ConfirmationIntent>;
  parseOptionChoice(
    replyText: string,
    options: readonly FlightOption[],
  ): Promise<OptionChoiceIntent>;
  extractReceipt(input: ReceiptInput): Promise<ReceiptData>;
  generateRecommendation(
    summaries: readonly DuffelOptionSummary[],
    coordinatorPrompt?: string,
  ): Promise<string>;
}>;

export type Ports = Readonly<{
  slack: SlackPort;
  duffel: DuffelPort;
  sheets: SheetsPort;
  gmail: GmailPort;
  sherpa: SherpaPort;
  jobs: JobsPort;
  llm: LlmPort;
}>;
