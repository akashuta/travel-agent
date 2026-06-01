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
import { fetchPersonLabel } from '../../integrations/person-label.js';
import { buildEmployeeCancelledBlocks } from '../presentation/blocks.js';

const cancelledBlocks = (
  b: StateBooking,
  reason: string,
  personLabel: string,
): readonly Readonly<Record<string, unknown>>[] => [
  {
    type: 'section',
    text: {
      type: 'mrkdwn',
      text: `*Booking cancelled* — \`${b.bookingId}\` (👤 ${personLabel})\n${reason}`,
    },
  },
];

const timeoutBlocks = (
  b: StateBooking,
  kind: 'price' | 'visa',
  personLabel: string,
): readonly Readonly<Record<string, unknown>>[] => [
  {
    type: 'section',
    text: {
      type: 'mrkdwn',
      text: `*Coordinator timeout (${kind})* — booking \`${b.bookingId}\` (👤 ${personLabel}) escalated after 48h.`,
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
    const label = await fetchPersonLabel(deps.slack, b.employeeId);
    await deps.slack.sendCoordinatorDm(
      cancelledBlocks(b, 'coordinator declined price', label),
      `Booking ${b.bookingId} cancelled (price)`,
    );
    await deps.slack.sendEmployeeDm(
      b.employeeId,
      buildEmployeeCancelledBlocks(b, 'coordinator declined price'),
      `Booking ${b.bookingId} cancelled`,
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
    const label = await fetchPersonLabel(deps.slack, b.employeeId);
    await deps.slack.sendCoordinatorDm(
      cancelledBlocks(b, 'coordinator declined visa', label),
      `Booking ${b.bookingId} cancelled (visa)`,
    );
    await deps.slack.sendEmployeeDm(
      b.employeeId,
      buildEmployeeCancelledBlocks(b, 'coordinator declined visa'),
      `Booking ${b.bookingId} cancelled`,
    );
    return { currentAgent: NODE.cancelled };
  };

export const buildHandleCoordinatorEscalationResponse =
  (deps: ComplianceDeps) =>
  async (
    state: BookingState,
    decision: CoordinatorDecision,
  ): Promise<Partial<BookingState>> => {
    const b = requireBooking(state);
    if (b.status !== 'Escalated') {
      deps.logger.info(
        { event: 'compliance.escalation-response.drift', bookingId: b.bookingId, status: b.status },
        'escalation response ignored: status drifted',
      );
      return {};
    }
    if (decision === 'approve') {
      await deps.stateMachine.transition(
        b.bookingId,
        b.status,
        'Searching',
        'coordinator resumed escalated booking',
      );
      deps.queries.updateBookingFields?.(deps.db, b.bookingId, { escalationReason: null });
      return {};
    }
    await deps.stateMachine.transition(
      b.bookingId,
      b.status,
      'Cancelled',
      'coordinator cancelled escalated booking',
    );
    const label = await fetchPersonLabel(deps.slack, b.employeeId);
    await deps.slack.sendCoordinatorDm(
      cancelledBlocks(b, 'coordinator cancelled escalated booking', label),
      `Booking ${b.bookingId} cancelled`,
    );
    await deps.slack.sendEmployeeDm(
      b.employeeId,
      buildEmployeeCancelledBlocks(b, 'coordinator cancelled escalated booking'),
      `Booking ${b.bookingId} cancelled`,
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
    const label = await fetchPersonLabel(deps.slack, b.employeeId);
    await deps.slack.sendCoordinatorDm(
      timeoutBlocks(b, 'price', label),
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
    const label = await fetchPersonLabel(deps.slack, b.employeeId);
    await deps.slack.sendCoordinatorDm(
      timeoutBlocks(b, 'visa', label),
      `Coordinator timeout (visa) on booking ${b.bookingId}`,
    );
    return { currentAgent: NODE.escalated };
  };
