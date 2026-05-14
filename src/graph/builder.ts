import { END, START, StateGraph } from '@langchain/langgraph';
import type { BaseCheckpointSaver } from '@langchain/langgraph';
import { BookingStateAnnotation } from './state.js';
import type { BookingState } from './state.js';
import { route } from './routing.js';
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
    .addNode('plus1Handler.manualHandoff', agents.plus1Handler.manualHandoff)
    .addNode('escalation.toCoordinator', agents.escalation.toCoordinator)
    .addNode('escalation.nudgeCoordinator', agents.escalation.nudgeCoordinator)
    .addNode('visa.escalateIfRequired', agents.visa.escalateIfRequired)
    .addNode('purchase.confirm', agents.purchase.confirm)
    .addNode('purchase.markPurchased', agents.purchase.markPurchased)
    .addNode('receipt.reminder', agents.receipt.reminder)
    .addNode('terminal', passthrough)
    .addEdge(START, 'orchestrator')
    .addConditionalEdges('orchestrator', route)
    .addEdge('terminal', END);

  return checkpointer ? builder.compile({ checkpointer }) : builder.compile();
};
