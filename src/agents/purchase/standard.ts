import type {
  BookingState,
  Booking as StateBooking,
  FlightOption,
} from '../../graph/state.js';
import type { FlightSummaryRow } from '../../db/flight-search.js';
import type { RefreshResult, SelectedRef } from '../search/refresh.js';
import {
  receiptJobPrefix,
  requireBooking,
  type PurchaseDeps,
} from './index.js';
import { NODE } from './node-names.js';
import {
  buildCoordinatorPurchaseBlocks,
  buildEmployeeNotPurchasedBlocks,
  buildEmployeePriceChangedBlocks,
  buildEmployeePurchasedBlocks,
  buildOptionGoneBlocks,
} from './blocks.js';
import { fetchPersonLabel } from '../../integrations/person-label.js';
import {
  buildPurchasedEmailDetails,
  sendConfirmationEmailSafe,
} from './email.js';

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
  deps: PurchaseDeps,
  bookingId: string,
  optionId: string,
): FlightSummaryRow | null => {
  const latest = deps.queries.getLatestSearch(deps.db, bookingId);
  if (!latest) return null;
  const rows = deps.queries.getSummariesForSearch(deps.db, latest.id);
  return rows.find((r) => r.id === optionId) ?? null;
};

const buildSelectedRef = (
  deps: PurchaseDeps,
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

const handleOptionGone = async (
  deps: PurchaseDeps,
  b: StateBooking,
): Promise<Partial<BookingState>> => {
  await deps.stateMachine.transition(
    b.bookingId,
    b.status,
    'Escalated',
    'option no longer available',
  );
  const label = await fetchPersonLabel(deps.slack, b.employeeId);
  await deps.slack.sendCoordinatorDm(
    buildOptionGoneBlocks(b, label),
    `Booking ${b.bookingId}: selected option vanished at purchase time`,
  );
  return { currentAgent: NODE.escalated };
};

const handlePriceChanged = async (
  deps: PurchaseDeps,
  state: BookingState,
  b: StateBooking,
  fresh: FlightOption,
  result: RefreshResult,
): Promise<Partial<BookingState>> => {
  await deps.stateMachine.transition(
    b.bookingId,
    b.status,
    'Awaiting employee',
    'price changed at purchase time',
  );
  const oldUsd = result.oldPriceUsd ?? state.selectedOption?.priceUsd ?? fresh.priceUsd;
  const newUsd = result.newPriceUsd ?? fresh.priceUsd;
  await deps.slack.sendEmployeeDm(
    b.employeeId,
    buildEmployeePriceChangedBlocks(b, oldUsd, newUsd),
    `Price changed for booking ${b.bookingId} — re-confirm flight`,
  );
  return {
    selectedOption: fresh,
    currentAgent: NODE.toPresentation,
  };
};

const handleStable = async (
  deps: PurchaseDeps,
  state: BookingState,
  b: StateBooking,
  fresh: FlightOption,
): Promise<Partial<BookingState>> => {
  const label = await fetchPersonLabel(deps.slack, b.employeeId);
  const visa = state.visaStatus ?? deps.queries.getBookingById(deps.db, b.bookingId)?.visaStatus ?? null;
  await deps.slack.sendCoordinatorDm(
    buildCoordinatorPurchaseBlocks(b, fresh, label, visa),
    `Booking ${b.bookingId}: ready for coordinator purchase`,
  );
  return {
    selectedOption: fresh,
    currentAgent: NODE.terminal,
  };
};

export const buildNotifyCoordinator =
  (deps: PurchaseDeps) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    const b = requireBooking(state);
    const selected =
      state.selectedOption ??
      deps.queries.getBookingById(deps.db, b.bookingId)?.selectedOption ??
      null;
    if (!selected) {
      deps.logger.error(
        { event: 'purchase.notify.no_selection', bookingId: b.bookingId },
        'notifyCoordinator called with null selectedOption',
      );
      return { currentAgent: NODE.terminal };
    }
    const ref = buildSelectedRef(deps, b.bookingId, selected);
    if (!ref) {
      deps.logger.warn(
        { event: 'purchase.notify.no_summary', bookingId: b.bookingId, optionId: selected.id },
        'no summary row for selected option — escalating',
      );
      return handleOptionGone(deps, b);
    }
    const result = await deps.search.refresh(state, ref);
    if (result.freshOption === null || result.freshOption === undefined) {
      return handleOptionGone(deps, b);
    }
    if (result.priceChanged === true) {
      return handlePriceChanged(deps, state, b, result.freshOption, result);
    }
    return handleStable(deps, state, b, result.freshOption);
  };

export const buildDetectPurchased =
  (deps: PurchaseDeps) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    const b = requireBooking(state);
    if (b.status === 'Purchased') return {};
    await deps.stateMachine.transition(
      b.bookingId,
      b.status,
      'Purchased',
      'coordinator marked purchased',
    );
    await deps.jobs.cancelByPrefix(receiptJobPrefix(b.bookingId));
    const selected =
      state.selectedOption ??
      deps.queries.getBookingById(deps.db, b.bookingId)?.selectedOption ??
      null;
    if (selected) {
      await sendConfirmationEmailSafe(
        deps,
        b.bookingId,
        b.employeeId,
        buildPurchasedEmailDetails(b, selected),
        'purchase',
      );
    } else {
      deps.logger.warn(
        { event: 'purchase.detect.no_selection', bookingId: b.bookingId },
        'detectPurchased: no selectedOption — skipping email',
      );
    }
    await deps.slack.sendEmployeeDm(
      b.employeeId,
      buildEmployeePurchasedBlocks(b, selected),
      `Booking ${b.bookingId}: flight purchased`,
    );
    return { currentAgent: NODE.terminal };
  };

export const buildDetectCannotPurchase =
  (deps: PurchaseDeps) =>
  async (state: BookingState, reason: string): Promise<Partial<BookingState>> => {
    const b = requireBooking(state);
    if (b.status !== 'Awaiting purchase') {
      deps.logger.info(
        { event: 'purchase.cannot.drift', bookingId: b.bookingId, status: b.status },
        'cannot-purchase ignored: status drifted',
      );
      return {};
    }
    await deps.stateMachine.transition(b.bookingId, b.status, 'Escalated', reason);
    deps.appendAudit({
      bookingId: b.bookingId,
      employeeId: b.employeeId,
      employeeName: b.employeeId,
      step: 'coordinator',
      action: 'cannot-purchase',
      details: { reason },
      actor: 'coordinator',
    });
    await deps.slack.sendEmployeeDm(
      b.employeeId,
      buildEmployeeNotPurchasedBlocks(b, reason),
      `Booking ${b.bookingId}: flight could not be purchased`,
    );
    return { currentAgent: NODE.terminal };
  };
