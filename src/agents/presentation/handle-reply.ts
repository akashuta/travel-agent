import { createHash } from 'node:crypto';
import type { BookingState, Booking as StateBooking } from '../../graph/state.js';
import type { OptionChoiceIntent } from '../../integrations/ports.js';
import { LlmParseError } from '../../integrations/llm/intents.js';
import {
  presentationJobId,
  requireBooking,
  type PresentationDeps,
} from './index.js';
import { NODE } from './node-names.js';
import { branchIntent } from './branches.js';
import { buildParseFailBlocks } from './blocks.js';
import { fetchPersonLabel } from '../../integrations/person-label.js';

export type PresentationReply = Readonly<{
  text: string;
  slackMessageTs: string;
}>;

const hashReplyKey = (slackMessageTs: string): string =>
  createHash('sha256').update(`ts:${slackMessageTs}`).digest('hex');

const recordAttempt = (
  deps: PresentationDeps,
  bookingId: string,
  rawInputHash: string,
  error: string | null,
): void => {
  deps.queries.recordParseAttempt(deps.db, {
    id: deps.ids.newId(),
    bookingId,
    agent: 'presentation',
    rawInputHash,
    error,
    createdAt: deps.clock.nowIso(),
  });
};

const escalateUnparseable = async (
  deps: PresentationDeps,
  b: StateBooking,
): Promise<Partial<BookingState>> => {
  await deps.stateMachine.transition(
    b.bookingId,
    b.status,
    'Escalated',
    'option choice could not be parsed',
  );
  await deps.jobs.cancelByPrefix(presentationJobId(b.bookingId));
  const label = await fetchPersonLabel(deps.slack, b.employeeId);
  await deps.slack.sendCoordinatorDm(
    buildParseFailBlocks(b, label),
    `Booking ${b.bookingId}: option choice unparseable`,
  );
  return { currentAgent: NODE.escalated };
};

const handleParseError = async (
  deps: PresentationDeps,
  b: StateBooking,
  rawInputHash: string,
  err: LlmParseError,
): Promise<Partial<BookingState>> => {
  recordAttempt(deps, b.bookingId, rawInputHash, err.message);
  const total = deps.queries.countParseAttempts(deps.db, b.bookingId, 'presentation');
  if (total >= 2) return escalateUnparseable(deps, b);
  return { currentAgent: NODE.awaitReply };
};

const tryParse = async (
  deps: PresentationDeps,
  state: BookingState,
  b: StateBooking,
  reply: PresentationReply,
  rawInputHash: string,
): Promise<Partial<BookingState>> => {
  try {
    const intent: OptionChoiceIntent = await deps.llm.parseOptionChoice(
      reply.text,
      state.flightOptions,
    );
    recordAttempt(deps, b.bookingId, rawInputHash, null);
    return await branchIntent(deps, state, b, intent);
  } catch (err: unknown) {
    if (!(err instanceof LlmParseError)) throw err;
    return handleParseError(deps, b, rawInputHash, err);
  }
};

const guardOrPass = (
  deps: PresentationDeps,
  state: BookingState,
  b: StateBooking,
): true | Partial<BookingState> => {
  if (state.flightOptions.length === 0) {
    deps.logger.warn(
      { event: 'presentation.handleReply.no_options', bookingId: b.bookingId },
      'reply arrived before options persisted — ignoring',
    );
    return {};
  }
  if (b.status !== 'Awaiting employee') {
    deps.logger.warn(
      { event: 'presentation.handleReply.status_drift', bookingId: b.bookingId, status: b.status },
      'reply ignored; status drifted',
    );
    return {};
  }
  return true;
};

export const buildHandleReply =
  (deps: PresentationDeps) =>
  async (
    state: BookingState,
    reply: PresentationReply,
  ): Promise<Partial<BookingState>> => {
    const b = requireBooking(state);
    const guard = guardOrPass(deps, state, b);
    if (guard !== true) return guard;
    const rawInputHash = hashReplyKey(reply.slackMessageTs);
    const dupe = deps.queries.findParseAttemptByHash(
      deps.db,
      b.bookingId,
      'presentation',
      rawInputHash,
    );
    if (dupe) return {};
    return tryParse(deps, state, b, reply, rawInputHash);
  };
