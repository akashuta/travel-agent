import type {
  BookingState,
  Booking as StateBooking,
  BaggageType,
  FlightOption,
} from '../../graph/state.js';
import type { DuffelOptionSummary } from '../../integrations/duffel-mapper.js';
import { requireBooking, type PresentationDeps } from './index.js';
import { summaryToFlightOption } from '../search/shared.js';
import { NODE } from './node-names.js';
import { buildSendBlocks } from './blocks.js';
import { rescheduleReminderJobs } from './index.js';

const previousOptions = (
  deps: PresentationDeps,
  bookingId: string,
): readonly FlightOption[] => {
  const latest = deps.queries.getLatestSearch(deps.db, bookingId);
  if (!latest) return [];
  return deps.queries
    .getSummariesForSearch(deps.db, latest.id)
    .map((row) =>
      summaryToFlightOption(row.id, JSON.parse(row.rawSummaryJson) as DuffelOptionSummary),
    );
};

const sendOptions = async (
  deps: PresentationDeps,
  b: StateBooking,
  state: BookingState,
  options: readonly FlightOption[],
): Promise<Partial<BookingState>> => {
  const blocks = buildSendBlocks(b, { ...state, booking: b, flightOptions: options });
  await deps.slack.sendEmployeeDm(b.employeeId, blocks, `Flight options ready for ${b.destination}`);
  await rescheduleReminderJobs(deps, b.bookingId);
  return { presentationSentAt: deps.clock.nowIso(), currentAgent: NODE.awaitReply };
};

export const buildApplyLuggageChange =
  (deps: PresentationDeps) =>
  async (state: BookingState, choice: BaggageType): Promise<Partial<BookingState>> => {
    const b = requireBooking(state);
    if (b.status !== 'Awaiting employee') {
      deps.logger.info(
        { event: 'presentation.luggage.drift_guard', bookingId: b.bookingId, status: b.status },
        'luggage toggle ignored — booking no longer awaiting employee',
      );
      return {};
    }
    deps.queries.updateBookingFields(deps.db, b.bookingId, {
      baggageOutbound: choice,
      baggageReturn: choice,
    });
    await deps.emitSheetSync?.(b.bookingId);
    const updated: StateBooking = { ...b, baggageOutbound: choice, baggageReturn: choice };
    const core = await deps.search.runCore(updated, 'refresh');
    if (core.kind === 'ok' && core.options.length > 0) {
      return sendOptions(deps, updated, state, core.options);
    }
    deps.logger.warn(
      { event: 'presentation.luggage.no_results', bookingId: b.bookingId, kind: core.kind },
      'luggage re-search returned no usable options — keeping previous options',
    );
    await deps.slack.sendEmployeeDm(
      updated.employeeId,
      [
        {
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: 'No flights matched that baggage option — keeping your previous options.',
          },
        },
      ],
      'No flights matched that baggage option',
    );
    return sendOptions(deps, updated, state, previousOptions(deps, b.bookingId));
  };
