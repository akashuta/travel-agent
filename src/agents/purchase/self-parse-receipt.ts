import { createHash } from 'node:crypto';
import type {
  BookingState,
  Booking as StateBooking,
  ReceiptData,
} from '../../graph/state.js';
import type { ReceiptInput } from '../../integrations/ports.js';
import { LlmParseError } from '../../integrations/llm/intents.js';
import {
  receiptJobPrefix,
  requireBooking,
  type PurchaseDeps,
} from './index.js';
import { NODE } from './node-names.js';
import {
  buildReceiptParsedBlocks,
  buildReceiptUnparseableBlocks,
} from './blocks.js';
import { fetchPersonLabel } from '../../integrations/person-label.js';

export type ParseReceiptInput =
  | Readonly<{
      kind: 'text';
      text: string;
      slackMessageTs: string;
    }>
  | Readonly<{
      kind: 'image';
      data: string;
      mimeType: string;
      bytes: number;
      slackMessageTs: string;
    }>;

const hashReceiptKey = (slackMessageTs: string): string =>
  createHash('sha256').update(`ts:${slackMessageTs}`).digest('hex');

const recordAttempt = (
  deps: PurchaseDeps,
  bookingId: string,
  rawInputHash: string,
  error: string | null,
): void => {
  deps.queries.recordParseAttempt(deps.db, {
    id: deps.ids.newId(),
    bookingId,
    agent: 'purchase',
    rawInputHash,
    error,
    createdAt: deps.clock.nowIso(),
  });
};

const toReceiptInput = (input: ParseReceiptInput): ReceiptInput =>
  input.kind === 'text'
    ? { kind: 'text', text: input.text }
    : { kind: 'image', data: input.data, mimeType: input.mimeType, bytes: input.bytes };

const escalateUnparseable = async (
  deps: PurchaseDeps,
  b: StateBooking,
): Promise<Partial<BookingState>> => {
  await deps.stateMachine.transition(
    b.bookingId,
    b.status,
    'Escalated',
    'receipt could not be parsed',
  );
  await deps.jobs.cancelByPrefix(receiptJobPrefix(b.bookingId));
  const label = await fetchPersonLabel(deps.slack, b.employeeId);
  await deps.slack.sendCoordinatorDm(
    buildReceiptUnparseableBlocks(b, label),
    `Booking ${b.bookingId}: receipt unparseable`,
  );
  return { currentAgent: NODE.escalated };
};

const handleParseError = async (
  deps: PurchaseDeps,
  b: StateBooking,
  rawInputHash: string,
  err: LlmParseError,
): Promise<Partial<BookingState>> => {
  recordAttempt(deps, b.bookingId, rawInputHash, err.message);
  const total = deps.queries.countParseAttempts(deps.db, b.bookingId, 'purchase');
  if (total >= 2) return escalateUnparseable(deps, b);
  return { currentAgent: NODE.awaitReceipt };
};

const handleParseSuccess = async (
  deps: PurchaseDeps,
  b: StateBooking,
  rawInputHash: string,
  data: ReceiptData,
): Promise<Partial<BookingState>> => {
  recordAttempt(deps, b.bookingId, rawInputHash, null);
  await deps.stateMachine.transition(
    b.bookingId,
    b.status,
    'Self-purchased — awaiting reimbursement',
    'receipt parsed',
  );
  await deps.jobs.cancelByPrefix(receiptJobPrefix(b.bookingId));
  const label = await fetchPersonLabel(deps.slack, b.employeeId);
  await deps.slack.sendCoordinatorDm(
    buildReceiptParsedBlocks(b, data, label),
    `Booking ${b.bookingId}: receipt parsed`,
  );
  return {
    receiptData: data,
    currentAgent: NODE.awaitReimbursement,
  };
};

export const buildParseReceipt =
  (deps: PurchaseDeps) =>
  async (
    state: BookingState,
    input: ParseReceiptInput,
  ): Promise<Partial<BookingState>> => {
    const b = requireBooking(state);
    if (b.status !== 'Self-purchase — awaiting receipt') {
      deps.logger.warn(
        { event: 'purchase.parseReceipt.status_drift', bookingId: b.bookingId, status: b.status },
        'receipt arrived but status drifted — ignoring',
      );
      return {};
    }
    const rawInputHash = hashReceiptKey(input.slackMessageTs);
    const dupe = deps.queries.findParseAttemptByHash(
      deps.db,
      b.bookingId,
      'purchase',
      rawInputHash,
    );
    if (dupe) return {};
    try {
      const data = await deps.llm.extractReceipt(toReceiptInput(input));
      return await handleParseSuccess(deps, b, rawInputHash, data);
    } catch (err: unknown) {
      if (!(err instanceof LlmParseError)) throw err;
      return handleParseError(deps, b, rawInputHash, err);
    }
  };
