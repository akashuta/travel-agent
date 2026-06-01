import type { Logger } from '../../utils/logger.js';
import type { BookingState, Booking as StateBooking } from '../../graph/state.js';
import type { Booking as DbBooking, BookingPatch } from '../../db/schema.js';
import type { SqliteDatabase } from '../../db/connection.js';
import type {
  JobsPort,
  SherpaPort,
  SlackPort,
} from '../../integrations/ports.js';
import type { BookingStatus } from '../../services/state-machine.js';
import type {
  getLatestSearch as GetLatestSearchFn,
  getSummariesForSearch as GetSummariesForSearchFn,
} from '../../db/flight-search.js';
import { buildCheck } from './check.js';
import {
  buildHandleCoordinatorPriceResponse,
  buildHandleCoordinatorVisaResponse,
  buildHandleCoordinatorEscalationResponse,
  buildPriceTimeoutTick,
  buildVisaTimeoutTick,
} from './coordinator.js';
import {
  buildApplyEscalationOverride,
  type EscalationOverride,
} from './escalation-override.js';

export type ComplianceTransition = (
  bookingId: string,
  from: BookingStatus,
  to: BookingStatus,
  reason?: string,
) => Promise<void>;

export type ComplianceQueries = Readonly<{
  getBookingById: (db: SqliteDatabase, bookingId: string) => DbBooking | null;
  getLatestSearch: typeof GetLatestSearchFn;
  getSummariesForSearch: typeof GetSummariesForSearchFn;
  updateBookingFields?: (db: SqliteDatabase, id: string, patch: BookingPatch) => DbBooking;
}>;

export type ComplianceDeps = Readonly<{
  db: SqliteDatabase;
  queries: ComplianceQueries;
  sherpa: SherpaPort;
  slack: SlackPort;
  jobs: JobsPort;
  stateMachine: Readonly<{ transition: ComplianceTransition }>;
  clock: Readonly<{ nowIso: () => string }>;
  logger: Logger;
}>;

export type CoordinatorDecision = 'approve' | 'decline';

export type ComplianceAgent = Readonly<{
  check: (state: BookingState) => Promise<Partial<BookingState>>;
  handleCoordinatorPriceResponse: (
    state: BookingState,
    decision: CoordinatorDecision,
  ) => Promise<Partial<BookingState>>;
  handleCoordinatorVisaResponse: (
    state: BookingState,
    decision: CoordinatorDecision,
  ) => Promise<Partial<BookingState>>;
  handleCoordinatorEscalationResponse: (
    state: BookingState,
    decision: CoordinatorDecision,
  ) => Promise<Partial<BookingState>>;
  applyEscalationOverride: (
    state: BookingState,
    override: EscalationOverride,
  ) => Promise<Partial<BookingState>>;
  priceTimeoutTick: (state: BookingState) => Promise<Partial<BookingState>>;
  visaTimeoutTick: (state: BookingState) => Promise<Partial<BookingState>>;
}>;

export const NODE = Object.freeze({
  awaitPpResolution: 'orchestrator',
  toPresentation: 'presentation.send',
  awaitCoordinator: 'escalation.nudgeCoordinator',
  escalated: 'escalation.toCoordinator',
  cancelled: 'terminal',
});

export const requireBooking = (state: BookingState): StateBooking => {
  if (!state.booking) {
    throw new Error('compliance: state.booking is null');
  }
  return state.booking;
};

export const buildComplianceAgent = (deps: ComplianceDeps): ComplianceAgent =>
  Object.freeze({
    check: buildCheck(deps),
    handleCoordinatorPriceResponse: buildHandleCoordinatorPriceResponse(deps),
    handleCoordinatorVisaResponse: buildHandleCoordinatorVisaResponse(deps),
    handleCoordinatorEscalationResponse: buildHandleCoordinatorEscalationResponse(deps),
    applyEscalationOverride: buildApplyEscalationOverride(deps),
    priceTimeoutTick: buildPriceTimeoutTick(deps),
    visaTimeoutTick: buildVisaTimeoutTick(deps),
  });

export { toVisaCheckResult } from './visa-status.js';
