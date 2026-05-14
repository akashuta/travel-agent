import type { BookingState, BookingStatus } from './state.js';

export type OrchestratorNode =
  | 'confirmation.sendInitialDM'
  | 'confirmation.awaitReply'
  | 'employeeOutreach.initialDM'
  | 'employeeOutreach.reminder'
  | 'search.search'
  | 'compliance.check'
  | 'presentation.send'
  | 'presentation.awaitReply'
  | 'plus1Handler.manualHandoff'
  | 'escalation.toCoordinator'
  | 'escalation.nudgeCoordinator'
  | 'visa.escalateIfRequired'
  | 'purchase.notifyCoordinator'
  | 'purchase.requestReceipt'
  | 'purchase.awaitReceipt'
  | 'purchase.awaitReimbursement'
  | 'receipt.reminder'
  | 'terminal';

export const ORCHESTRATOR_ROUTING: Readonly<Record<BookingStatus, OrchestratorNode>> = {
  Pending: 'employeeOutreach.initialDM',
  'PP approval pending': 'escalation.toCoordinator',
  'Awaiting confirmation': 'confirmation.sendInitialDM',
  Searching: 'search.search',
  '+1 — manual handling': 'plus1Handler.manualHandoff',
  'Price flag — awaiting coordinator': 'escalation.nudgeCoordinator',
  'Visa escalation': 'visa.escalateIfRequired',
  'Awaiting employee': 'presentation.awaitReply',
  'Self-purchase — awaiting receipt': 'purchase.requestReceipt',
  'Self-purchased — awaiting reimbursement': 'purchase.awaitReimbursement',
  'Awaiting purchase': 'purchase.notifyCoordinator',
  'Declined by employee': 'terminal',
  Purchased: 'terminal',
  Cancelled: 'terminal',
  Escalated: 'escalation.toCoordinator',
};

export const orchestratorError = (message: string): Error => {
  const err = new Error(`Orchestrator: ${message}`);
  err.name = 'OrchestratorError';
  return err;
};

export const route = (state: BookingState): OrchestratorNode => {
  if (!state.booking) {
    throw orchestratorError('no booking in state');
  }
  const next = ORCHESTRATOR_ROUTING[state.booking.status];
  if (!next) {
    throw orchestratorError(`unknown status: ${state.booking.status}`);
  }
  return next;
};

export const AGENT_TARGETS: ReadonlySet<OrchestratorNode> = new Set<OrchestratorNode>([
  'confirmation.sendInitialDM',
  'confirmation.awaitReply',
  'employeeOutreach.initialDM',
  'employeeOutreach.reminder',
  'search.search',
  'compliance.check',
  'presentation.send',
  'presentation.awaitReply',
  'plus1Handler.manualHandoff',
  'escalation.toCoordinator',
  'escalation.nudgeCoordinator',
  'visa.escalateIfRequired',
  'purchase.notifyCoordinator',
  'purchase.requestReceipt',
  'purchase.awaitReceipt',
  'purchase.awaitReimbursement',
  'receipt.reminder',
  'terminal',
]);

export const routeAfterAgent = (state: BookingState): OrchestratorNode =>
  AGENT_TARGETS.has(state.currentAgent as OrchestratorNode)
    ? (state.currentAgent as OrchestratorNode)
    : 'terminal';
