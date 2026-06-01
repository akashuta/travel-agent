import type { Logger } from '../utils/logger.js';
import type { BookingState } from '../graph/state.js';
import * as employeeOutreach from './employee-outreach.js';
import * as escalation from './escalation.js';
import { buildEscalationAgent, type EscalationDeps } from './escalation.js';
import * as receipt from './receipt.js';
import * as visa from './visa.js';
import * as plus1Handler from './plus1-handler.js';
import { orchestrator, type OrchestratorDeps } from './orchestrator.js';
import {
  buildConfirmationAgent,
  type ConfirmationAgent,
  type ConfirmationDeps,
  type ConfirmationReply,
} from './confirmation/index.js';
import {
  buildSearchAgent,
  type SearchAgent,
  type SearchDeps,
} from './search/index.js';
import {
  buildComplianceAgent,
  type ComplianceAgent,
  type ComplianceDeps,
} from './compliance/index.js';
import {
  buildPresentationAgent,
  type PresentationAgent,
  type PresentationDeps,
  type PresentationReply,
} from './presentation/index.js';
import {
  buildPurchaseAgent,
  type PurchaseAgent,
  type PurchaseDeps,
  type ParseReceiptInput,
} from './purchase/index.js';

export type AgentStep<S> = (state: S) => Promise<Partial<S>>;

export type AgentNodes = {
  readonly orchestrator: { handle: AgentStep<BookingState> };
  readonly confirmation: ConfirmationAgent;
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
  readonly search: SearchAgent;
  readonly compliance: ComplianceAgent;
  readonly presentation: PresentationAgent;
  readonly visa: {
    check: AgentStep<BookingState>;
    escalateIfRequired: AgentStep<BookingState>;
  };
  readonly purchase: PurchaseAgent;
  readonly plus1Handler: { manualHandoff: AgentStep<BookingState> };
};

type LoggerStep = (logger: Logger) => (state: BookingState) => Promise<Partial<BookingState>>;
const bind = (logger: Logger, factory: LoggerStep): AgentStep<BookingState> => factory(logger);

const noopOrchestrator: AgentStep<BookingState> = async () => ({});

const noopConfirmation: ConfirmationAgent = Object.freeze({
  sendInitialDM: async () => ({}),
  handleReply: async (_state: BookingState, _reply: ConfirmationReply) => ({}),
  applyConfirm: async () => ({}),
  applyDecline: async () => ({}),
  reminderTick: async () => ({}),
  escalateOnTimeout: async () => ({}),
});

const noopSearch: SearchAgent = Object.freeze({
  search: async () => ({}),
  refresh: async () => ({ freshOption: null, priceChanged: false }),
});

const noopCompliance: ComplianceAgent = Object.freeze({
  check: async () => ({}),
  handleCoordinatorPriceResponse: async () => ({}),
  handleCoordinatorVisaResponse: async () => ({}),
  handleCoordinatorEscalationResponse: async () => ({}),
  applyEscalationOverride: async () => ({}),
  priceTimeoutTick: async () => ({}),
  visaTimeoutTick: async () => ({}),
});

const noopPresentation: PresentationAgent = Object.freeze({
  send: async () => ({}),
  handleReply: async (_state: BookingState, _reply: PresentationReply) => ({}),
  applyOption: async () => ({}),
  applySelfBook: async () => ({}),
  applyLuggageChange: async () => ({}),
  reminderTick: async () => ({}),
  escalateOnTimeout: async () => ({}),
});

const noopPurchase: PurchaseAgent = Object.freeze({
  notifyCoordinator: async () => ({}),
  detectPurchased: async () => ({}),
  detectCannotPurchase: async () => ({}),
  requestReceipt: async () => ({}),
  parseReceipt: async (_state: BookingState, _input: ParseReceiptInput) => ({}),
  markReimbursed: async () => ({}),
  receiptReminderTick: async () => ({}),
  escalateOnReceiptTimeout: async () => ({}),
});

export type BuildAgentsDeps = Readonly<{
  orchestrator?: OrchestratorDeps;
  confirmation?: ConfirmationDeps;
  search?: SearchDeps;
  compliance?: ComplianceDeps;
  presentation?: PresentationDeps;
  purchase?: PurchaseDeps;
  escalation?: EscalationDeps;
}>;

export const buildAgentNodes = (
  logger: Logger,
  deps?: BuildAgentsDeps,
): AgentNodes => ({
  orchestrator: {
    handle: deps?.orchestrator ? orchestrator(deps.orchestrator) : noopOrchestrator,
  },
  confirmation: deps?.confirmation ? buildConfirmationAgent(deps.confirmation) : noopConfirmation,
  employeeOutreach: {
    initialDM: bind(logger, employeeOutreach.initialDM),
    reminder: bind(logger, employeeOutreach.reminder),
    escalateAfterTimeout: bind(logger, employeeOutreach.escalateAfterTimeout),
  },
  escalation: deps?.escalation
    ? buildEscalationAgent(deps.escalation)
    : {
        toCoordinator: bind(logger, escalation.toCoordinator),
        nudgeCoordinator: bind(logger, escalation.nudgeCoordinator),
      },
  receipt: {
    reminder: bind(logger, receipt.reminder),
    escalation: bind(logger, receipt.escalation),
    parseReceipt: bind(logger, receipt.parseReceipt),
  },
  search: deps?.search ? buildSearchAgent(deps.search) : noopSearch,
  compliance: deps?.compliance ? buildComplianceAgent(deps.compliance) : noopCompliance,
  presentation: deps?.presentation ? buildPresentationAgent(deps.presentation) : noopPresentation,
  visa: {
    check: bind(logger, visa.check),
    escalateIfRequired: bind(logger, visa.escalateIfRequired),
  },
  purchase: deps?.purchase ? buildPurchaseAgent(deps.purchase) : noopPurchase,
  plus1Handler: { manualHandoff: bind(logger, plus1Handler.manualHandoff) },
});
