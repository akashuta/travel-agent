import type { Logger } from '../utils/logger.js';
import type { BookingState } from '../graph/state.js';
import * as employeeOutreach from './employee-outreach.js';
import * as escalation from './escalation.js';
import * as receipt from './receipt.js';
import * as search from './search.js';
import * as visa from './visa.js';
import * as purchase from './purchase.js';
import * as plus1Handler from './plus1-handler.js';
import { orchestrator, type OrchestratorDeps } from './orchestrator.js';

export type AgentStep<S> = (state: S) => Promise<Partial<S>>;

export type AgentNodes = {
  readonly orchestrator: { handle: AgentStep<BookingState> };
  readonly employeeOutreach: {
    initialDM: AgentStep<BookingState>;
    reminder: AgentStep<BookingState>;
    escalateAfterTimeout: AgentStep<BookingState>;
  };
  readonly escalation: {
    toCoordinator: AgentStep<BookingState>;
    nudgeCoordinator: AgentStep<BookingState>;
  };
  readonly receipt: {
    reminder: AgentStep<BookingState>;
    escalation: AgentStep<BookingState>;
    parseReceipt: AgentStep<BookingState>;
  };
  readonly search: {
    searchFlights: AgentStep<BookingState>;
    priceFlagCheck: AgentStep<BookingState>;
  };
  readonly visa: {
    check: AgentStep<BookingState>;
    escalateIfRequired: AgentStep<BookingState>;
  };
  readonly purchase: {
    confirm: AgentStep<BookingState>;
    markPurchased: AgentStep<BookingState>;
  };
  readonly plus1Handler: { manualHandoff: AgentStep<BookingState> };
};

type LoggerStep = (logger: Logger) => (state: BookingState) => Promise<Partial<BookingState>>;
const bind = (logger: Logger, factory: LoggerStep): AgentStep<BookingState> => factory(logger);

const noopOrchestrator: AgentStep<BookingState> = async () => ({});

export const buildAgentNodes = (
  logger: Logger,
  orchestratorDeps?: OrchestratorDeps,
): AgentNodes => ({
  orchestrator: {
    handle: orchestratorDeps ? orchestrator(orchestratorDeps) : noopOrchestrator,
  },
  employeeOutreach: {
    initialDM: bind(logger, employeeOutreach.initialDM),
    reminder: bind(logger, employeeOutreach.reminder),
    escalateAfterTimeout: bind(logger, employeeOutreach.escalateAfterTimeout),
  },
  escalation: {
    toCoordinator: bind(logger, escalation.toCoordinator),
    nudgeCoordinator: bind(logger, escalation.nudgeCoordinator),
  },
  receipt: {
    reminder: bind(logger, receipt.reminder),
    escalation: bind(logger, receipt.escalation),
    parseReceipt: bind(logger, receipt.parseReceipt),
  },
  search: {
    searchFlights: bind(logger, search.searchFlights),
    priceFlagCheck: bind(logger, search.priceFlagCheck),
  },
  visa: {
    check: bind(logger, visa.check),
    escalateIfRequired: bind(logger, visa.escalateIfRequired),
  },
  purchase: {
    confirm: bind(logger, purchase.confirm),
    markPurchased: bind(logger, purchase.markPurchased),
  },
  plus1Handler: { manualHandoff: bind(logger, plus1Handler.manualHandoff) },
});
