import type { BookingState } from '../../graph/state.js';
import { QUEUE } from '../../jobs/queue-names.js';
import {
  receiptJobPrefix,
  requireBooking,
  type PurchaseDeps,
} from './index.js';
import { NODE } from './node-names.js';
import {
  buildReceiptReminderBlocks,
  buildReceiptTimeoutBlocks,
  buildReimbursedBlocks,
  buildRequestReceiptBlocks,
} from './blocks.js';
import { fetchPersonLabel } from '../../integrations/person-label.js';
import {
  buildReimbursementEmailDetails,
  sendConfirmationEmailSafe,
} from './email.js';
import { buildParseReceipt, type ParseReceiptInput } from './self-parse-receipt.js';

export { buildParseReceipt };
export type { ParseReceiptInput };

const RECEIPT_REMINDER_MS = 48 * 60 * 60 * 1000;
const RECEIPT_ESCALATION_MS = 96 * 60 * 60 * 1000;

export const buildRequestReceipt =
  (deps: PurchaseDeps) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    const b = requireBooking(state);
    await deps.slack.sendEmployeeDm(
      b.employeeId,
      buildRequestReceiptBlocks(b),
      `Please send your receipt for booking ${b.bookingId}`,
    );
    const enqueuedAt = Date.now();
    const jobId = receiptJobPrefix(b.bookingId);
    await deps.jobs.schedule(QUEUE.receiptReminder, jobId, RECEIPT_REMINDER_MS, {
      bookingId: b.bookingId,
      enqueuedAt,
      cause: 'receipt-reminder',
    });
    await deps.jobs.schedule(QUEUE.receiptEscalation, jobId, RECEIPT_ESCALATION_MS, {
      bookingId: b.bookingId,
      enqueuedAt,
      cause: 'receipt-escalation',
    });
    return { currentAgent: NODE.awaitReceipt };
  };

export const buildMarkReimbursed =
  (deps: PurchaseDeps) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    const b = requireBooking(state);
    if (b.status === 'Purchased') return {};
    await deps.stateMachine.transition(
      b.bookingId,
      b.status,
      'Purchased',
      'reimbursement processed',
    );
    await sendConfirmationEmailSafe(
      deps,
      b.bookingId,
      b.employeeId,
      buildReimbursementEmailDetails(b, state.selectedOption, state.receiptData),
      'reimbursement',
    );
    await deps.slack.sendEmployeeDm(
      b.employeeId,
      buildReimbursedBlocks(b),
      `Reimbursement processed for booking ${b.bookingId}`,
    );
    return { currentAgent: NODE.terminal };
  };

export const buildReceiptReminderTick =
  (deps: PurchaseDeps) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    const b = requireBooking(state);
    if (b.status !== 'Self-purchase — awaiting receipt') return {};
    await deps.slack.sendEmployeeDm(
      b.employeeId,
      buildReceiptReminderBlocks(b),
      `Reminder: send your receipt for ${b.bookingId}`,
    );
    return {};
  };

export const buildEscalateOnReceiptTimeout =
  (deps: PurchaseDeps) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    const b = requireBooking(state);
    if (b.status !== 'Self-purchase — awaiting receipt') return {};
    await deps.stateMachine.transition(
      b.bookingId,
      b.status,
      'Escalated',
      'receipt timeout — 96h',
    );
    const label = await fetchPersonLabel(deps.slack, b.employeeId);
    await deps.slack.sendCoordinatorDm(
      buildReceiptTimeoutBlocks(b, label),
      `Receipt timeout for booking ${b.bookingId}`,
    );
    return { currentAgent: NODE.escalated };
  };
