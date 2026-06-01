import type { Logger } from '../../utils/logger.js';
import type {
  BookingState,
  Booking as StateBooking,
} from '../../graph/state.js';
import type { AuditEntry, Booking as DbBooking } from '../../db/schema.js';
import type { SqliteDatabase } from '../../db/connection.js';
import type {
  GmailPort,
  JobsPort,
  LlmPort,
  SlackPort,
} from '../../integrations/ports.js';
import type { BookingStatus } from '../../services/state-machine.js';
import type {
  ParseAttemptAgent,
  ParseAttemptRow,
} from '../../db/parse-attempts.js';
import type {
  getSummariesForSearch as GetSummariesForSearchFn,
  getLatestSearch as GetLatestSearchFn,
} from '../../db/flight-search.js';
import type { RefreshResult, SelectedRef } from '../search/refresh.js';
import { buildDetectCannotPurchase, buildDetectPurchased, buildNotifyCoordinator } from './standard.js';
import {
  buildEscalateOnReceiptTimeout,
  buildMarkReimbursed,
  buildParseReceipt,
  buildReceiptReminderTick,
  buildRequestReceipt,
  type ParseReceiptInput,
} from './self.js';

export type PurchaseTransition = (
  bookingId: string,
  from: BookingStatus,
  to: BookingStatus,
  reason?: string,
) => Promise<void>;

export type PurchaseQueries = Readonly<{
  getBookingById: (db: SqliteDatabase, bookingId: string) => DbBooking | null;
  recordParseAttempt: (
    db: SqliteDatabase,
    entry: Readonly<{
      id: string;
      bookingId: string;
      agent: ParseAttemptAgent;
      rawInputHash: string;
      error: string | null;
      createdAt: string;
    }>,
  ) => ParseAttemptRow;
  countParseAttempts: (
    db: SqliteDatabase,
    bookingId: string,
    agent: ParseAttemptAgent,
  ) => number;
  findParseAttemptByHash: (
    db: SqliteDatabase,
    bookingId: string,
    agent: ParseAttemptAgent,
    rawInputHash: string,
  ) => ParseAttemptRow | null;
  getLatestSearch: typeof GetLatestSearchFn;
  getSummariesForSearch: typeof GetSummariesForSearchFn;
}>;

export type PurchaseSearch = Readonly<{
  refresh: (state: BookingState, selected: SelectedRef) => Promise<RefreshResult>;
}>;

export type PurchaseDeps = Readonly<{
  db: SqliteDatabase;
  queries: PurchaseQueries;
  slack: SlackPort;
  gmail: GmailPort;
  jobs: JobsPort;
  llm: Pick<LlmPort, 'extractReceipt'>;
  search: PurchaseSearch;
  stateMachine: Readonly<{ transition: PurchaseTransition }>;
  appendAudit: (entry: AuditEntry) => void;
  ids: Readonly<{ newId: () => string }>;
  clock: Readonly<{ nowIso: () => string }>;
  logger: Logger;
}>;

export type PurchaseAgent = Readonly<{
  notifyCoordinator: (state: BookingState) => Promise<Partial<BookingState>>;
  detectPurchased: (state: BookingState) => Promise<Partial<BookingState>>;
  detectCannotPurchase: (state: BookingState, reason: string) => Promise<Partial<BookingState>>;
  requestReceipt: (state: BookingState) => Promise<Partial<BookingState>>;
  parseReceipt: (
    state: BookingState,
    input: ParseReceiptInput,
  ) => Promise<Partial<BookingState>>;
  markReimbursed: (state: BookingState) => Promise<Partial<BookingState>>;
  receiptReminderTick: (state: BookingState) => Promise<Partial<BookingState>>;
  escalateOnReceiptTimeout: (state: BookingState) => Promise<Partial<BookingState>>;
}>;

export const receiptJobPrefix = (bookingId: string): string =>
  `receipt:${bookingId}`;

export const requireBooking = (state: BookingState): StateBooking => {
  if (!state.booking) {
    throw new Error('purchase: state.booking is null');
  }
  return state.booking;
};

export const buildPurchaseAgent = (deps: PurchaseDeps): PurchaseAgent =>
  Object.freeze({
    notifyCoordinator: buildNotifyCoordinator(deps),
    detectPurchased: buildDetectPurchased(deps),
    detectCannotPurchase: buildDetectCannotPurchase(deps),
    requestReceipt: buildRequestReceipt(deps),
    parseReceipt: buildParseReceipt(deps),
    markReimbursed: buildMarkReimbursed(deps),
    receiptReminderTick: buildReceiptReminderTick(deps),
    escalateOnReceiptTimeout: buildEscalateOnReceiptTimeout(deps),
  });

export type { ParseReceiptInput } from './self.js';
