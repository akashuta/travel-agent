import type { Queue } from 'bullmq';
import type pino from 'pino';
import type { Env } from '../config/env.js';
import type { AgentNodes } from '../agents/index.js';
import type { BookingStatus } from '../services/state-machine.js';
import type { SqliteDatabase } from '../db/connection.js';
import type { AuditEntry, AuditLogRow, Booking } from '../db/schema.js';
import type { SheetsPort } from '../integrations/ports.js';
import type { QueueName } from './queue-names.js';

export type JobData = Readonly<{
  bookingId: string;
  enqueuedAt: number;
  cause?: string;
}>;

export type Queues = Readonly<Record<QueueName, Queue<JobData>>>;

export type DbHandle = SqliteDatabase;

export type { AuditEntry };

export type QueriesShim = Readonly<{
  getBookingById: (db: DbHandle, bookingId: string) => Booking | null;
  appendAuditEntry: (db: DbHandle, entry: AuditEntry) => AuditLogRow;
  healthCheck: (db: DbHandle) => true;
}>;

export type StateMachineShim = Readonly<{
  transition: (
    bookingId: string,
    from: BookingStatus,
    to: BookingStatus,
    reason?: string,
  ) => Promise<void>;
  canTransition: (from: BookingStatus, to: BookingStatus) => boolean;
}>;

export type HandlerDeps = Readonly<{
  env: Env;
  db: DbHandle;
  queries: QueriesShim;
  queues: Queues;
  stateMachine: StateMachineShim;
  agents: AgentNodes;
  sheets: SheetsPort;
  startBooking: (booking: Booking) => Promise<void>;
  logger: pino.Logger;
  slackPost?: (
    channel: string,
    blocks: readonly Readonly<Record<string, unknown>>[],
    fallbackText: string,
  ) => Promise<unknown>;
}>;

