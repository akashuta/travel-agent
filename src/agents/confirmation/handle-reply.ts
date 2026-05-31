import { createHash } from 'node:crypto';
import type { BookingState } from '../../graph/state.js';
import type { Booking as StateBooking } from '../../graph/state.js';
import type { ConfirmationIntent } from '../../integrations/ports.js';
import { LlmParseError } from '../../integrations/llm/intents.js';
import type { ConfirmationDeps } from './index.js';
import { fetchPersonLabel } from '../../integrations/person-label.js';
import { NODE } from './node-names.js';

export type ConfirmationReply = Readonly<{
  text: string;
  slackMessageTs: string;
}>;

const hashReplyKey = (slackMessageTs: string): string =>
  createHash('sha256').update(`ts:${slackMessageTs}`).digest('hex');

const requireBooking = (state: BookingState): StateBooking => {
  const booking = state.booking;
  if (!booking) {
    throw new Error('confirmation: state.booking is null');
  }
  return booking;
};

const declineBlocks = (
  b: StateBooking,
  label: string,
  quotedReply: string,
): readonly Readonly<Record<string, unknown>>[] => [
  {
    type: 'section',
    text: {
      type: 'mrkdwn',
      text: `*Employee declined* — booking \`${b.bookingId}\` (${label}).\n> ${quotedReply}`,
    },
  },
];

const modifyBlocks = (
  b: StateBooking,
  label: string,
  fields: readonly string[],
  quotedReply: string,
): readonly Readonly<Record<string, unknown>>[] => [
  {
    type: 'section',
    text: {
      type: 'mrkdwn',
      text: `*Employee requested changes* — booking \`${b.bookingId}\` (${label}).\n*Fields:* ${fields.join(', ')}\n*Original params:* ${b.departureCity} → ${b.destination} (${b.dates.from})\n> ${quotedReply}`,
    },
  },
];

const parseFailureBlocks = (
  b: StateBooking,
  label: string,
): readonly Readonly<Record<string, unknown>>[] => [
  {
    type: 'section',
    text: {
      type: 'mrkdwn',
      text: `*Confirmation reply unparseable* — booking \`${b.bookingId}\` (${label}). Two parse attempts failed; escalated for manual review.`,
    },
  },
];

const recordAttempt = (
  deps: ConfirmationDeps,
  b: StateBooking,
  rawInputHash: string,
  error: string | null,
): void => {
  deps.queries.recordParseAttempt(deps.db, {
    id: deps.ids.newId(),
    bookingId: b.bookingId,
    agent: 'confirmation',
    rawInputHash,
    error,
    createdAt: deps.clock.nowIso(),
  });
};

export const handleConfirm = async (
  deps: ConfirmationDeps,
  b: StateBooking,
): Promise<Partial<BookingState>> => {
  await deps.stateMachine.transition(
    b.bookingId,
    b.status,
    'Searching',
    'employee confirmed',
  );
  await deps.jobs.cancelByPrefix(`confirm:${b.bookingId}`);
  return { currentAgent: NODE.toSearch };
};

export const handleDecline = async (
  deps: ConfirmationDeps,
  b: StateBooking,
  quotedReply: string,
): Promise<Partial<BookingState>> => {
  await deps.stateMachine.transition(
    b.bookingId,
    b.status,
    'Declined by employee',
    quotedReply,
  );
  await deps.jobs.cancelByPrefix(b.bookingId);
  const label = await fetchPersonLabel(deps.slack, b.employeeId);
  await deps.slack.sendCoordinatorDm(
    declineBlocks(b, label, quotedReply),
    `Booking ${b.bookingId}: employee declined`,
  );
  return { currentAgent: NODE.declined };
};

const handleModify = async (
  deps: ConfirmationDeps,
  b: StateBooking,
  fields: readonly string[],
  quotedReply: string,
): Promise<Partial<BookingState>> => {
  await deps.stateMachine.transition(
    b.bookingId,
    b.status,
    'Escalated',
    `employee requested change: ${fields.join(', ')}`,
  );
  const label = await fetchPersonLabel(deps.slack, b.employeeId);
  await deps.slack.sendCoordinatorDm(
    modifyBlocks(b, label, fields, quotedReply),
    `Booking ${b.bookingId}: employee requested changes`,
  );
  return { currentAgent: NODE.escalated };
};

const branch = (
  deps: ConfirmationDeps,
  b: StateBooking,
  intent: ConfirmationIntent,
): Promise<Partial<BookingState>> => {
  if (intent.kind === 'confirm') return handleConfirm(deps, b);
  if (intent.kind === 'decline') return handleDecline(deps, b, intent.quotedReply);
  return handleModify(deps, b, intent.fields, intent.quotedReply);
};

const escalateUnparseable = async (
  deps: ConfirmationDeps,
  b: StateBooking,
): Promise<Partial<BookingState>> => {
  await deps.stateMachine.transition(
    b.bookingId,
    b.status,
    'Escalated',
    'reply could not be parsed',
  );
  const label = await fetchPersonLabel(deps.slack, b.employeeId);
  await deps.slack.sendCoordinatorDm(
    parseFailureBlocks(b, label),
    `Booking ${b.bookingId}: confirmation reply unparseable`,
  );
  return { currentAgent: NODE.escalated };
};

export const buildHandleReply =
  (deps: ConfirmationDeps) =>
  async (
    state: BookingState,
    reply: ConfirmationReply,
  ): Promise<Partial<BookingState>> => {
    const b = requireBooking(state);
    const rawInputHash = hashReplyKey(reply.slackMessageTs);
    const dupe = deps.queries.findParseAttemptByHash(
      deps.db,
      b.bookingId,
      'confirmation',
      rawInputHash,
    );
    if (dupe) {
      return {};
    }
    try {
      const intent = await deps.llm.parseConfirmationIntent(reply.text);
      recordAttempt(deps, b, rawInputHash, null);
      return await branch(deps, b, intent);
    } catch (err: unknown) {
      if (!(err instanceof LlmParseError)) throw err;
      recordAttempt(deps, b, rawInputHash, err.message);
      const total = deps.queries.countParseAttempts(deps.db, b.bookingId, 'confirmation');
      if (total >= 2) {
        return escalateUnparseable(deps, b);
      }
      return { currentAgent: NODE.awaitReply };
    }
  };
