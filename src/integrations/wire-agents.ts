import { randomUUID } from 'node:crypto';
import type { Logger } from '../utils/logger.js';
import type { SqliteDatabase } from '../db/connection.js';
import type { Ports } from './ports.js';
import type { BookingStatus } from '../services/state-machine.js';
import type { BuildAgentsDeps } from '../agents/index.js';
import type { SearchResolver } from '../agents/search/shared.js';
import { buildSearchAgent, runSearchCore } from '../agents/search/index.js';
import { appendAuditEntry, getBookingById, getConfig, updateBookingFields } from '../db/queries.js';
import { TRIP_PROMPT_CONFIG_KEY } from '../config/constants.js';
import {
  insertSearch,
  insertSummaries,
  getLatestSearch,
  getSummariesForSearch,
} from '../db/flight-search.js';
import {
  recordParseAttempt,
  countParseAttempts,
  findParseAttemptByHash,
} from '../db/parse-attempts.js';

export type AgentTransition = (
  bookingId: string,
  from: BookingStatus,
  to: BookingStatus,
  reason?: string,
) => Promise<void>;

export type AssembleInput = Readonly<{
  db: SqliteDatabase;
  ports: Ports;
  transition: AgentTransition;
  resolver: SearchResolver;
  ids: Readonly<{ newId: () => string }>;
  clock: Readonly<{ nowIso: () => string }>;
  logger: Logger;
  emitSheetSync?: (bookingId: string) => Promise<void>;
}>;

export const buildIds = (): Readonly<{ newId: () => string }> =>
  Object.freeze({ newId: () => randomUUID() });

export const buildClock = (): Readonly<{ nowIso: () => string }> =>
  Object.freeze({ nowIso: () => new Date().toISOString() });

const parseAttemptQueries = Object.freeze({
  recordParseAttempt,
  countParseAttempts,
  findParseAttemptByHash,
});

const searchReadQueries = Object.freeze({ getLatestSearch, getSummariesForSearch });

export const assembleAgentDeps = (input: AssembleInput): BuildAgentsDeps => {
  const { db, ports, transition, resolver, ids, clock, logger, emitSheetSync } = input;
  const stateMachine = Object.freeze({ transition });
  const appendAudit = (entry: Parameters<typeof appendAuditEntry>[1]): void => {
    appendAuditEntry(db, entry);
  };

  const searchDeps = Object.freeze({
    db,
    queries: { insertSearch, insertSummaries, getLatestSearch, getSummariesForSearch },
    duffel: ports.duffel,
    resolver,
    llm: { generateRecommendation: ports.llm.generateRecommendation },
    stateMachine,
    ids,
    clock,
    logger,
    appendAudit,
    tripPrompt: () => {
      const value = getConfig(db, TRIP_PROMPT_CONFIG_KEY);
      return typeof value === 'string' ? value : null;
    },
  });
  const search = Object.freeze({
    refresh: buildSearchAgent(searchDeps).refresh,
    runCore: (booking: Parameters<typeof runSearchCore>[1], source: Parameters<typeof runSearchCore>[2]) =>
      runSearchCore(searchDeps, booking, source),
  });

  return Object.freeze({
    orchestrator: {
      db,
      queries: { getBookingById },
      sheets: ports.sheets,
      slack: ports.slack,
      stateMachine,
      logger,
    },
    confirmation: {
      db,
      queries: { getBookingById, ...parseAttemptQueries },
      slack: ports.slack,
      jobs: ports.jobs,
      llm: { parseConfirmationIntent: ports.llm.parseConfirmationIntent },
      stateMachine,
      ids,
      clock,
      logger,
    },
    search: searchDeps,
    compliance: {
      db,
      queries: { getBookingById, updateBookingFields, ...searchReadQueries },
      sherpa: ports.sherpa,
      slack: ports.slack,
      jobs: ports.jobs,
      stateMachine,
      clock,
      logger,
    },
    presentation: {
      db,
      queries: { getBookingById, updateBookingFields, ...parseAttemptQueries, ...searchReadQueries },
      slack: ports.slack,
      jobs: ports.jobs,
      llm: { parseOptionChoice: ports.llm.parseOptionChoice },
      search,
      stateMachine,
      emitSheetSync,
      appendAudit,
      ids,
      clock,
      logger,
    },
    purchase: {
      db,
      queries: { getBookingById, ...parseAttemptQueries, ...searchReadQueries },
      slack: ports.slack,
      gmail: ports.gmail,
      jobs: ports.jobs,
      llm: { extractReceipt: ports.llm.extractReceipt },
      search,
      stateMachine,
      appendAudit,
      ids,
      clock,
      logger,
    },
    escalation: {
      slack: ports.slack,
      db,
      queries: { getBookingById },
      logger,
    },
  });
};
