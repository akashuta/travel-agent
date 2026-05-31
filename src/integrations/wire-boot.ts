import type { Env } from '../config/env.js';
import type { SqliteDatabase } from '../db/connection.js';
import type { Logger } from '../utils/logger.js';
import type { AgentNodes } from '../agents/index.js';
import { buildAgentNodes } from '../agents/index.js';
import type { SlackApp } from '../slack/app.js';
import type { LlmClients } from './llm.js';
import type { JobsPort, Ports, SheetsPort } from './ports.js';
import { buildDuffelClient } from './duffel.js';
import { buildVisaChecker } from './sherpa.js';
import { resolve } from '../services/airport-resolver.js';
import { transition as runTransition } from '../services/state-machine.js';
import { appendAuditEntry } from '../db/queries.js';
import { buildSlackPort, buildDuffelPort, buildSherpaPort, buildLlmPort } from './wire.js';
import { stubSheetsPort, stubGmailPort } from './stub-ports.js';
import { assembleAgentDeps, buildIds, buildClock, type AgentTransition } from './wire-agents.js';

export type WireBootInput = Readonly<{
  env: Env;
  db: SqliteDatabase;
  logger: Logger;
  slackApp: SlackApp;
  coordinatorChannelId: string;
  llm: LlmClients;
  jobs: JobsPort;
  sheets?: SheetsPort;
  emitSheetSync?: (bookingId: string) => Promise<void>;
}>;

const buildTransition =
  (
    db: SqliteDatabase,
    logger: Logger,
    emitSheetSync: (bookingId: string) => Promise<void>,
  ): AgentTransition =>
  async (bookingId, _from, to, reason) => {
    await runTransition(
      { db, appendAudit: appendAuditEntry, emitSheetSync, now: () => new Date(), logger },
      bookingId,
      to,
      reason,
    );
  };

export const buildWiredAgents = (input: WireBootInput): AgentNodes => {
  const { env, db, logger, slackApp, coordinatorChannelId, llm, jobs } = input;
  const sheets = input.sheets ?? stubSheetsPort(logger);
  const emitSheetSync = input.emitSheetSync ?? (async () => undefined);
  const ports: Ports = {
    slack: buildSlackPort({ app: slackApp, logger, coordinatorChannelId }),
    duffel: buildDuffelPort(buildDuffelClient(env, logger)),
    sheets,
    gmail: stubGmailPort(logger),
    sherpa: buildSherpaPort(buildVisaChecker({ db })),
    jobs,
    llm: buildLlmPort(llm, env),
  };
  const deps = assembleAgentDeps({
    db,
    ports,
    transition: buildTransition(db, logger, emitSheetSync),
    resolver: { resolve },
    ids: buildIds(),
    clock: buildClock(),
    logger,
    emitSheetSync,
  });
  return buildAgentNodes(logger, deps);
};
