import { END, START, StateGraph } from '@langchain/langgraph';
import type { BaseCheckpointSaver } from '@langchain/langgraph';
import { BookingStateAnnotation } from './state.js';
import type { BookingState } from './state.js';
import { route, routeAfterAgent } from './routing.js';
import type { AgentNodes } from '../agents/index.js';

export type GraphDeps = Readonly<{
  agents: AgentNodes;
  checkpointer?: BaseCheckpointSaver;
}>;

const passthrough = async (_state: BookingState): Promise<Partial<BookingState>> => ({});

export const buildGraph = (deps: GraphDeps) => {
  const { agents, checkpointer } = deps;
  const builder = new StateGraph(BookingStateAnnotation)
    .addNode('orchestrator', agents.orchestrator.handle)
    .addNode('confirmation.sendInitialDM', agents.confirmation.sendInitialDM)
    .addNode('confirmation.awaitReply', passthrough)
    .addNode('employeeOutreach.initialDM', agents.employeeOutreach.initialDM)
    .addNode('employeeOutreach.reminder', agents.employeeOutreach.reminder)
    .addNode('search.search', agents.search.search)
    .addNode('compliance.check', agents.compliance.check)
    .addNode('presentation.send', agents.presentation.send)
    .addNode('presentation.awaitReply', passthrough)
    .addNode('purchase.notifyCoordinator', agents.purchase.notifyCoordinator)
    .addNode('purchase.requestReceipt', agents.purchase.requestReceipt)
    .addNode('purchase.awaitReceipt', passthrough)
    .addNode('purchase.awaitReimbursement', passthrough)
    .addNode('plus1Handler.manualHandoff', agents.plus1Handler.manualHandoff)
    .addNode('escalation.toCoordinator', agents.escalation.toCoordinator)
    .addNode('escalation.nudgeCoordinator', agents.escalation.nudgeCoordinator)
    .addNode('visa.escalateIfRequired', agents.visa.escalateIfRequired)
    .addNode('receipt.reminder', agents.receipt.reminder)
    .addNode('terminal', passthrough)
    .addEdge(START, 'orchestrator')
    .addConditionalEdges('orchestrator', route)
    .addConditionalEdges('search.search', routeAfterAgent)
    .addConditionalEdges('compliance.check', routeAfterAgent)
    .addConditionalEdges('presentation.send', routeAfterAgent)
    .addConditionalEdges('purchase.notifyCoordinator', routeAfterAgent)
    .addConditionalEdges('purchase.requestReceipt', routeAfterAgent)
    .addEdge('terminal', END);

  return checkpointer ? builder.compile({ checkpointer }) : builder.compile();
};
