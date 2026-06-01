import type {
  BookingState,
  Booking as StateBooking,
  VisaCheckResult,
} from '../../graph/state.js';
import type { VisaCheckOutcome } from '../../integrations/sherpa.js';
import { PRICE_THRESHOLD_USD } from '../../config/constants.js';
import { resolveCountry } from '../../services/airport-resolver.js';
import { buildCoordinatorActions } from '../../integrations/slack-blocks.js';
import { QUEUE } from '../../jobs/queue-names.js';
import { NODE, requireBooking, type ComplianceDeps } from './index.js';
import { transitCountries } from './transit.js';
import { toVisaCheckResult } from './visa-status.js';
import { buildEmployeeVisaBlocks } from './employee-visa.js';
import { buildCoordinatorVisaBlocks } from './coordinator-visa.js';
import { fetchPersonLabel } from '../../integrations/person-label.js';

const TIMEOUT_MS = 48 * 60 * 60 * 1000;

const coordinatorPriceBlocks = (
  b: StateBooking,
  priceUsd: number,
  personLabel: string,
): readonly Readonly<Record<string, unknown>>[] => [
  {
    type: 'section',
    text: {
      type: 'mrkdwn',
      text: `*Price flag* — booking \`${b.bookingId}\` (👤 ${personLabel})\n• Route: *${b.departureCity}* → *${b.destination}*\n• Dates: ${b.dates.from}${b.dates.return ? ` / ${b.dates.return}` : ''}\n• Cheapest: *$${priceUsd}* (over $${PRICE_THRESHOLD_USD})`,
    },
  },
  buildCoordinatorActions('price', b.bookingId),
];

const escalationDetailsBlocks = (
  b: StateBooking,
  text: string,
  personLabel: string,
): readonly Readonly<Record<string, unknown>>[] => [
  {
    type: 'section',
    text: {
      type: 'mrkdwn',
      text: `*${text}* — booking \`${b.bookingId}\` (👤 ${personLabel})`,
    },
  },
];

const findCheapestPriceUsd = (deps: ComplianceDeps, bookingId: string): number | null => {
  const search = deps.queries.getLatestSearch(deps.db, bookingId);
  if (!search) return null;
  const summaries = deps.queries.getSummariesForSearch(deps.db, search.id);
  const first = summaries[0];
  return first ? first.priceUsd : null;
};

const enqueueCoordinatorTimeout = async (
  deps: ComplianceDeps,
  bookingId: string,
  kind: 'price' | 'visa',
): Promise<void> => {
  await deps.jobs.schedule(QUEUE.coordinatorTimeout, `${kind}:${bookingId}`, TIMEOUT_MS, {
    bookingId,
    enqueuedAt: Date.now(),
    cause: `${kind}-timeout`,
  });
};

const requiresEscalation = (outcome: VisaCheckOutcome): boolean =>
  outcome.requirement === 'visa_required' || outcome.requirement === 'no_entry';

const notifyEmployeeOfVisa = async (
  deps: ComplianceDeps,
  b: StateBooking,
  outcome: VisaCheckOutcome,
): Promise<void> => {
  await deps.slack.sendEmployeeDm(
    b.employeeId,
    buildEmployeeVisaBlocks(b, outcome),
    `Visa info for booking ${b.bookingId}`,
  );
};

export const runVisaStep = async (
  deps: ComplianceDeps,
  b: StateBooking,
): Promise<Partial<BookingState>> => {
  const destinationCountry = resolveCountry(b.destination) ?? b.destination;
  const transit = transitCountries(deps, b.bookingId, [b.passportCountry, destinationCountry]);
  const outcome = await deps.sherpa.checkVisa(b.passportCountry, destinationCountry, transit);
  const visaStatus: VisaCheckResult = toVisaCheckResult(outcome);
  deps.queries.updateBookingFields?.(deps.db, b.bookingId, { visaStatus });
  if (outcome.confidence === 'unknown') {
    await deps.stateMachine.transition(
      b.bookingId,
      b.status,
      'Escalated',
      'visa requirement could not be verified — verify manually',
    );
    const unverifiedLabel = await fetchPersonLabel(deps.slack, b.employeeId);
    await deps.slack.sendCoordinatorDm(
      escalationDetailsBlocks(b, 'Visa requirement could not be verified — manual check needed', unverifiedLabel),
      `Visa unverified for booking ${b.bookingId}`,
    );
    return { visaStatus, currentAgent: NODE.escalated };
  }
  if (requiresEscalation(outcome)) {
    await deps.stateMachine.transition(
      b.bookingId,
      b.status,
      'Visa escalation',
      'full visa required',
    );
    const visaLabel = await fetchPersonLabel(deps.slack, b.employeeId);
    await deps.slack.sendCoordinatorDm(
      buildCoordinatorVisaBlocks(b, outcome, visaLabel),
      `Visa escalation for booking ${b.bookingId}`,
    );
    await enqueueCoordinatorTimeout(deps, b.bookingId, 'visa');
    return { visaStatus, currentAgent: NODE.awaitCoordinator };
  }
  await deps.stateMachine.transition(
    b.bookingId,
    b.status,
    'Awaiting employee',
    'compliance ok',
  );
  await notifyEmployeeOfVisa(deps, b, outcome);
  return { visaStatus, currentAgent: NODE.toPresentation };
};

const handlePpFail = async (
  deps: ComplianceDeps,
  b: StateBooking,
): Promise<Partial<BookingState>> => {
  await deps.stateMachine.transition(
    b.bookingId,
    b.status,
    'PP approval pending',
    're-check failed',
  );
  return { currentAgent: NODE.awaitPpResolution };
};

const handlePriceFlag = async (
  deps: ComplianceDeps,
  b: StateBooking,
  priceUsd: number,
): Promise<Partial<BookingState>> => {
  await deps.stateMachine.transition(
    b.bookingId,
    b.status,
    'Price flag — awaiting coordinator',
    `price $${priceUsd}`,
  );
  const label = await fetchPersonLabel(deps.slack, b.employeeId);
  await deps.slack.sendCoordinatorDm(
    coordinatorPriceBlocks(b, priceUsd, label),
    `Price flag for booking ${b.bookingId}`,
  );
  await enqueueCoordinatorTimeout(deps, b.bookingId, 'price');
  return { currentAgent: NODE.awaitCoordinator };
};

const handleMissingSearch = async (
  deps: ComplianceDeps,
  b: StateBooking,
): Promise<Partial<BookingState>> => {
  await deps.stateMachine.transition(
    b.bookingId,
    b.status,
    'Escalated',
    'no search results for compliance',
  );
  const label = await fetchPersonLabel(deps.slack, b.employeeId);
  await deps.slack.sendCoordinatorDm(
    escalationDetailsBlocks(b, 'Compliance has no flight summaries to check', label),
    `No flights available for compliance on booking ${b.bookingId}`,
  );
  return { currentAgent: NODE.escalated };
};

export const buildCheck =
  (deps: ComplianceDeps) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    const b = requireBooking(state);
    if (b.ppApproved !== 'yes') return handlePpFail(deps, b);
    const cheapest = findCheapestPriceUsd(deps, b.bookingId);
    if (cheapest === null) return handleMissingSearch(deps, b);
    if (cheapest > PRICE_THRESHOLD_USD) return handlePriceFlag(deps, b, cheapest);
    return runVisaStep(deps, b);
  };
