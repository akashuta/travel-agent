import type {
  BookingState,
  Booking as StateBooking,
  FlightOption,
} from '../../graph/state.js';
import type { RefreshResult, SelectedRef } from '../search/refresh.js';
import type { FlightSummaryRow } from '../../db/flight-search.js';
import {
  presentationJobId,
  rescheduleReminderJobs,
  type PresentationDeps,
} from './index.js';
import { NODE } from './node-names.js';
import {
  buildOptionUnavailableBlocks,
  buildPriceDeltaBlocks,
  buildPriceUnstableBlocks,
} from './blocks.js';
import { fetchPersonLabel } from '../../integrations/person-label.js';

const decodeRoute = (routeJson: string): readonly string[] => {
  try {
    const parsed = JSON.parse(routeJson);
    return Array.isArray(parsed)
      ? parsed.filter((s): s is string => typeof s === 'string')
      : [];
  } catch {
    return [];
  }
};

const summaryRowFor = (
  deps: PresentationDeps,
  bookingId: string,
  optionId: string,
): FlightSummaryRow | null => {
  const latest = deps.queries.getLatestSearch(deps.db, bookingId);
  if (!latest) return null;
  const rows = deps.queries.getSummariesForSearch(deps.db, latest.id);
  return rows.find((r) => r.id === optionId) ?? null;
};

const buildSelectedRef = (
  deps: PresentationDeps,
  bookingId: string,
  option: FlightOption,
): SelectedRef | null => {
  const row = summaryRowFor(deps, bookingId, option.id);
  if (!row) return null;
  return {
    carrier: row.flightNumber,
    departAt: row.departAt,
    route: decodeRoute(row.routeJson),
  };
};

const handleOptionUnavailable = async (
  deps: PresentationDeps,
  state: BookingState,
  b: StateBooking,
): Promise<Partial<BookingState>> => {
  await deps.slack.sendEmployeeDm(
    b.employeeId,
    buildOptionUnavailableBlocks(b, state),
    `Selected option no longer available for ${b.destination}`,
  );
  await deps.jobs.cancelByPrefix(presentationJobId(b.bookingId));
  await rescheduleReminderJobs(deps, b.bookingId);
  return { currentAgent: NODE.awaitReply };
};

const handlePriceChanged = async (
  deps: PresentationDeps,
  state: BookingState,
  b: StateBooking,
  fresh: FlightOption,
  result: RefreshResult,
): Promise<Partial<BookingState>> => {
  const oldUsd = result.oldPriceUsd ?? state.selectedOption?.priceUsd ?? fresh.priceUsd;
  const newUsd = result.newPriceUsd ?? fresh.priceUsd;
  await deps.slack.sendEmployeeDm(
    b.employeeId,
    buildPriceDeltaBlocks(b, oldUsd, newUsd),
    `Price changed for booking ${b.bookingId}`,
  );
  await deps.jobs.cancelByPrefix(presentationJobId(b.bookingId));
  await rescheduleReminderJobs(deps, b.bookingId);
  return {
    reConfirmCycleCount: state.reConfirmCycleCount + 1,
    selectedOption: fresh,
    currentAgent: NODE.awaitReply,
  };
};

const handlePriceUnstable = async (
  deps: PresentationDeps,
  b: StateBooking,
): Promise<Partial<BookingState>> => {
  await deps.stateMachine.transition(
    b.bookingId,
    b.status,
    'Escalated',
    'price unstable',
  );
  await deps.jobs.cancelByPrefix(presentationJobId(b.bookingId));
  const label = await fetchPersonLabel(deps.slack, b.employeeId);
  await deps.slack.sendCoordinatorDm(
    buildPriceUnstableBlocks(b, label),
    `Price unstable for booking ${b.bookingId}`,
  );
  return { currentAgent: NODE.escalated };
};

const handleStablePrice = async (
  deps: PresentationDeps,
  b: StateBooking,
  fresh: FlightOption,
  optionId: string,
): Promise<Partial<BookingState>> => {
  await deps.stateMachine.transition(
    b.bookingId,
    b.status,
    'Awaiting purchase',
    `employee picked option ${optionId}`,
  );
  deps.queries.updateBookingFields(deps.db, b.bookingId, { selectedOption: fresh });
  await deps.jobs.cancelByPrefix(presentationJobId(b.bookingId));
  return { selectedOption: fresh, currentAgent: NODE.toPurchase };
};

const branchRefresh = (
  deps: PresentationDeps,
  state: BookingState,
  b: StateBooking,
  selectedOption: FlightOption,
  result: RefreshResult,
): Promise<Partial<BookingState>> => {
  if (result.freshOption === null || result.freshOption === undefined) {
    return handleOptionUnavailable(deps, state, b);
  }
  const fresh = result.freshOption;
  if (result.priceChanged === true) {
    if (state.reConfirmCycleCount >= 2) return handlePriceUnstable(deps, b);
    return handlePriceChanged(deps, state, b, fresh, result);
  }
  return handleStablePrice(deps, b, fresh, selectedOption.id);
};

export const handleOption = async (
  deps: PresentationDeps,
  state: BookingState,
  b: StateBooking,
  optionId: string,
): Promise<Partial<BookingState>> => {
  const selectedOption = state.flightOptions.find((o) => o.id === optionId);
  if (!selectedOption) {
    deps.logger.warn(
      { event: 'presentation.option.unknown', bookingId: b.bookingId, optionId },
      'unknown optionId from intent — ignoring',
    );
    return {};
  }
  const selected = buildSelectedRef(deps, b.bookingId, selectedOption);
  if (!selected) {
    deps.logger.warn(
      { event: 'presentation.option.no_summary', bookingId: b.bookingId, optionId },
      'no summary row for option — ignoring',
    );
    return {};
  }
  const result = await deps.search.refresh(state, selected);
  return branchRefresh(deps, state, b, selectedOption, result);
};
