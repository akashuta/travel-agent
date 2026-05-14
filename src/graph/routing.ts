import type { BookingState, BookingStatus } from './state.js';

export type OrchestratorNode =
  | 'confirmation.sendInitialDM'
  | 'confirmation.awaitReply'
  | 'employeeOutreach.initialDM'
  | 'employeeOutreach.reminder'
  | 'search.searchFlights'
  | 'search.search'
  | 'plus1Handler.manualHandoff'
  | 'escalation.toCoordinator'
  | 'escalation.nudgeCoordinator'
  | 'visa.escalateIfRequired'
  | 'purchase.confirm'
  | 'purchase.markPurchased'
  | 'receipt.reminder'
  | 'terminal';

export const ORCHESTRATOR_ROUTING: Readonly<Record<BookingStatus, OrchestratorNode>> = {
  Pending: 'employeeOutreach.initialDM',
  'PP approval pending': 'escalation.toCoordinator',
  'Awaiting confirmation': 'confirmation.sendInitialDM',
  Searching: 'search.searchFlights',
  '+1 — manual handling': 'plus1Handler.manualHandoff',
  'Price flag — awaiting coordinator': 'escalation.nudgeCoordinator',
  'Visa escalation': 'visa.escalateIfRequired',
  'Awaiting employee': 'employeeOutreach.reminder',
  'Self-purchase — awaiting receipt': 'receipt.reminder',
  'Self-purchased — awaiting reimbursement': 'escalation.toCoordinator',
  'Awaiting purchase': 'purchase.confirm',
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
