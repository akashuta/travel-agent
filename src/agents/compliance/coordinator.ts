import type {
  BookingState,
  Booking as StateBooking,
} from '../../graph/state.js';
import {
  NODE,
  requireBooking,
  type ComplianceDeps,
  type CoordinatorDecision,
} from './index.js';
import { runVisaStep } from './check.js';

const cancelledBlocks = (
  b: StateBooking,
  reason: string,
): readonly Readonly<Record<string, unknown>>[] => [
  {
    type: 'section',
    text: {
      type: 'mrkdwn',
      text: `*Booking cancelled* — \`${b.bookingId}\` (employee \`${b.employeeId}\`)\n${reason}`,
    },
  },
];

const timeoutBlocks = (
  b: StateBooking,
  kind: 'price' | 'visa',
): readonly Readonly<Record<string, unknown>>[] => [
  {
    type: 'section',
    text: {
      type: 'mrkdwn',
      text: `*Coordinator timeout (${kind})* — booking \`${b.bookingId}\` (employee \`${b.employeeId}\`) escalated after 48h.`,
    },
  },
];

export const buildHandleCoordinatorPriceResponse =
  (deps: ComplianceDeps) =>
  async (
    state: BookingState,
    decision: CoordinatorDecision,
  ): Promise<Partial<BookingState>> => {
    const b = requireBooking(state);
    if (b.status !== 'Price flag — awaiting coordinator') {
      deps.logger.info(
        { event: 'compliance.price-response.drift', bookingId: b.bookingId, status: b.status },
        'price response ignored: status drifted',
      );
      return {};
    }
    if (decision === 'approve') {
      await deps.jobs.cancelByPrefix(`price:${b.bookingId}`);
      return runVisaStep(deps, b);
    }
    await deps.stateMachine.transition(
      b.bookingId,
      b.status,
      'Cancelled',
      'coordinator declined price',
    );
    await deps.jobs.cancelByPrefix(`price:${b.bookingId}`);
    await deps.slack.sendCoordinatorDm(
      cancelledBlocks(b, 'coordinator declined price'),
      `Booking ${b.bookingId} cancelled (price)`,
    );
    return { currentAgent: NODE.cancelled };
  };

export const buildHandleCoordinatorVisaResponse =
  (deps: ComplianceDeps) =>
  async (
    state: BookingState,
    decision: CoordinatorDecision,
  ): Promise<Partial<BookingState>> => {
    const b = requireBooking(state);
    if (b.status !== 'Visa escalation') {
      deps.logger.info(
        { event: 'compliance.visa-response.drift', bookingId: b.bookingId, status: b.status },
        'visa response ignored: status drifted',
      );
      return {};
    }
    if (decision === 'approve') {
      await deps.jobs.cancelByPrefix(`visa:${b.bookingId}`);
      await deps.stateMachine.transition(
        b.bookingId,
        b.status,
        'Awaiting employee',
        'coordinator overrode visa',
      );
      return { currentAgent: NODE.toPresentation };
    }
    await deps.stateMachine.transition(
      b.bookingId,
      b.status,
      'Cancelled',
      'coordinator declined visa',
    );
    await deps.jobs.cancelByPrefix(`visa:${b.bookingId}`);
    await deps.slack.sendCoordinatorDm(
      cancelledBlocks(b, 'coordinator declined visa'),
      `Booking ${b.bookingId} cancelled (visa)`,
    );
    return { currentAgent: NODE.cancelled };
  };

export const buildPriceTimeoutTick =
  (deps: ComplianceDeps) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    const b = requireBooking(state);
    if (b.status !== 'Price flag — awaiting coordinator') {
      deps.logger.info(
        { event: 'compliance.price-timeout.drift', bookingId: b.bookingId, status: b.status },
        'price timeout ignored: status drifted',
      );
      return {};
    }
    await deps.stateMachine.transition(
      b.bookingId,
      b.status,
      'Escalated',
      '48h coordinator timeout — price',
    );
    await deps.slack.sendCoordinatorDm(
      timeoutBlocks(b, 'price'),
      `Coordinator timeout (price) on booking ${b.bookingId}`,
    );
    return { currentAgent: NODE.escalated };
  };

export const buildVisaTimeoutTick =
  (deps: ComplianceDeps) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    const b = requireBooking(state);
    if (b.status !== 'Visa escalation') {
      deps.logger.info(
        { event: 'compliance.visa-timeout.drift', bookingId: b.bookingId, status: b.status },
        'visa timeout ignored: status drifted',
      );
      return {};
    }
    await deps.stateMachine.transition(
      b.bookingId,
      b.status,
      'Escalated',
      '48h coordinator timeout — visa',
    );
    await deps.slack.sendCoordinatorDm(
      timeoutBlocks(b, 'visa'),
      `Coordinator timeout (visa) on booking ${b.bookingId}`,
    );
    return { currentAgent: NODE.escalated };
  };
