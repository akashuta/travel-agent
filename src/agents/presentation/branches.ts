import type { BookingState, Booking as StateBooking } from '../../graph/state.js';
import type { OptionChoiceIntent } from '../../integrations/ports.js';
import {
  presentationJobId,
  type PresentationDeps,
} from './index.js';
import { NODE } from './node-names.js';
import {
  buildDeclineBlocks,
  buildNoneBlocks,
  buildSelfBookAckBlocks,
} from './blocks.js';
import { fetchPersonLabel } from '../../integrations/person-label.js';
import { handleOption } from './option-branch.js';

export const handleSelfBook = async (
  deps: PresentationDeps,
  b: StateBooking,
): Promise<Partial<BookingState>> => {
  await deps.stateMachine.transition(
    b.bookingId,
    b.status,
    'Self-purchase — awaiting receipt',
    'employee opted self-purchase',
  );
  await deps.jobs.cancelByPrefix(presentationJobId(b.bookingId));
  await deps.slack.sendEmployeeDm(
    b.employeeId,
    buildSelfBookAckBlocks(b),
    `Self-purchase acknowledged for ${b.destination}`,
  );
  return { currentAgent: NODE.toSelfPurchase };
};

const handleNone = async (
  deps: PresentationDeps,
  b: StateBooking,
  freeText: string,
): Promise<Partial<BookingState>> => {
  const trimmed = freeText.slice(0, 200);
  await deps.stateMachine.transition(
    b.bookingId,
    b.status,
    'Escalated',
    `employee rejected all options: ${trimmed}`,
  );
  await deps.jobs.cancelByPrefix(presentationJobId(b.bookingId));
  const label = await fetchPersonLabel(deps.slack, b.employeeId);
  await deps.slack.sendCoordinatorDm(
    buildNoneBlocks(b, freeText, label),
    `Booking ${b.bookingId}: employee rejected all options`,
  );
  return { currentAgent: NODE.escalated };
};

const handleDecline = async (
  deps: PresentationDeps,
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
    buildDeclineBlocks(b, quotedReply, label),
    `Booking ${b.bookingId}: employee declined`,
  );
  return { currentAgent: NODE.declined };
};

export const branchIntent = (
  deps: PresentationDeps,
  state: BookingState,
  b: StateBooking,
  intent: OptionChoiceIntent,
): Promise<Partial<BookingState>> => {
  if (intent.kind === 'option') return handleOption(deps, state, b, intent.optionId);
  if (intent.kind === 'self_book') return handleSelfBook(deps, b);
  if (intent.kind === 'none') return handleNone(deps, b, intent.freeText);
  return handleDecline(deps, b, intent.quotedReply);
};
