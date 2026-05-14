import type { Queue } from 'bullmq';
import type pino from 'pino';
import type { Env } from '../config/env.js';
import type { AgentNodes } from '../agents/index.js';
import type { Booking, BookingStatus } from '../graph/state.js';
import type { QueueName } from './queue-names.js';

export type JobData = Readonly<{
  bookingId: string;
  enqueuedAt: number;
  cause?: string;
}>;

export type Queues = Readonly<Record<QueueName, Queue<JobData>>>;

export type DbHandle = Readonly<{ readonly close: () => void }>;

export type AuditEntry = Readonly<{
  bookingId: string;
  event: string;
  details: string;
}>;

export type QueriesShim = Readonly<{
  getBookingById: (db: DbHandle, bookingId: string) => Booking | null;
  appendAuditEntry: (db: DbHandle, entry: AuditEntry) => void;
  healthCheck: (db: DbHandle) => Readonly<{ ok: boolean }>;
}>;

export type StateMachineShim = Readonly<{
  transition: (bookingId: string, from: BookingStatus, to: BookingStatus) => Promise<void>;
  canTransition: (from: BookingStatus, to: BookingStatus) => boolean;
}>;

export type HandlerDeps = Readonly<{
  env: Env;
  db: DbHandle;
  queries: QueriesShim;
  queues: Queues;
  stateMachine: StateMachineShim;
  agents: AgentNodes;
  logger: pino.Logger;
}>;

export const noopStateMachine: StateMachineShim = Object.freeze({
  transition: async (): Promise<void> => undefined,
  canTransition: (): boolean => true,
});
