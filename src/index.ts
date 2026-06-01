import 'dotenv/config';
import { loadEnv, type Env } from './config/env.js';
import { createLogger } from './utils/logger.js';
import { applyLangSmithEnv, buildLlmClients } from './integrations/llm.js';
import { buildAgentNodes, type AgentNodes } from './agents/index.js';
import { buildGraph } from './graph/builder.js';
import { buildResumeBooking } from './graph/resume.js';
import { initialBookingState } from './graph/state.js';
import { buildActionHandlers, buildEscalationEditSubmit, buildCannotPurchaseSubmit } from './integrations/slack-inbound.js';
import { registerActionHandlers, wireGlobalErrorHandler, registerMessageHandler, registerViewSubmitHandler } from './integrations/slack-events.js';
import { ESCALATION_EDIT_CALLBACK, CANNOT_PURCHASE_CALLBACK } from './integrations/slack-modal.js';
import { buildMessageHandler } from './integrations/slack-inbound-messages.js';
import { buildSlackFiles } from './integrations/slack-files.js';
import { buildServer } from './server.js';
import { buildAuth } from './integrations/auth.js';
import { registerWebStatic } from './server/web-static.js';
import { buildSlackApp, noopSlackHandle, type SlackApp, type SlackHandle } from './slack/app.js';
import { buildWiredAgents } from './integrations/wire-boot.js';
import { buildJobsPort, buildSheetsPort, buildSlackPort } from './integrations/wire.js';
import { sendBlocks } from './integrations/slack.js';
import { buildSheetsApi, buildSheetsClient } from './integrations/sheets.js';
import { stubSheetsPort } from './integrations/stub-ports.js';
import { buildSheetSync } from './services/sheet-sync.js';
import { makeEnsureBookingsHeader } from './integrations/sheets-header.js';
import type { SheetsPort } from './integrations/ports.js';
import type { RunBooking } from './server/dev-bookings.js';
import { DEFAULT_PORT, TRIP_PROMPT_CONFIG_KEY } from './config/constants.js';
import { setConfig } from './db/queries.js';
import type { BootHandles } from './lifecycle/boot-handles.js';
import { startScheduler } from './jobs/scheduler.js';
import { createRedisConnection, closeRedisConnection, type RedisConnection } from './jobs/redis.js';
import { createQueues } from './jobs/queues.js';
import { type QueriesShim, type StateMachineShim } from './jobs/types.js';
import { getDatabase, type SqliteDatabase } from './db/connection.js';
import { runMigrations, setupCheckpointer } from './db/migrate.js';
import { seedCountryMeta } from './db/country-meta.js';
import * as realQueries from './db/queries.js';
import * as realStateMachine from './services/state-machine.js';
import { registerShutdown, type ShutdownStep } from './lifecycle/shutdown.js';

const SHUTDOWN_HARD_KILL_MS = 25_000;

const buildShutdownSteps = (handles: BootHandles): readonly ShutdownStep[] => [
  { name: 'fastify', run: async () => { await handles.fastify.close(); } },
  { name: 'slack', run: async () => { await handles.slack.stop(); } },
  {
    name: 'scheduler',
    run: async () => {
      if (handles.scheduler) await handles.scheduler.close();
    },
  },
  {
    name: 'jobs-redis',
    run: async () => {
      if (handles.jobsConnection) await closeRedisConnection(handles.jobsConnection);
    },
  },
  {
    name: 'db',
    run: async () => {
      if (handles.db) handles.db.close();
    },
  },
];

const PACKAGE_VERSION = '0.0.0';

const requireCoordinatorChannel = (env: Env): string => {
  const id = env.SLACK_COORDINATOR_CHANNEL_ID;
  if (!id) throw new Error('SLACK_COORDINATOR_CHANNEL_ID is required to wire agents');
  return id;
};

const queriesAdapter: QueriesShim = Object.freeze({
  getBookingById: realQueries.getBookingById,
  appendAuditEntry: realQueries.appendAuditEntry,
  healthCheck: realQueries.healthCheck,
});

const sheetSyncNoop = async (_bookingId: string): Promise<void> => undefined;

const buildStateMachineAdapter = (
  db: SqliteDatabase,
  logger: Pick<import('pino').Logger, 'error'>,
  emitSheetSync: (bookingId: string) => Promise<void>,
): StateMachineShim =>
  Object.freeze({
    transition: async (bookingId, _from, to, reason) => {
      await realStateMachine.transition(
        {
          db,
          appendAudit: realQueries.appendAuditEntry,
          emitSheetSync,
          now: () => new Date(),
          logger,
        },
        bookingId,
        to,
        reason,
      );
    },
    canTransition: realStateMachine.canTransition,
  });

export const boot = async (): Promise<BootHandles> => {
  const env = loadEnv();
  applyLangSmithEnv(env);
  const logger = createLogger(env);
  logger.info({ event: 'boot-start', node_env: env.NODE_ENV }, 'travel-agent booting');

  const db = getDatabase(env.DB_PATH);
  runMigrations(db);
  const seededCountries = seedCountryMeta(db);
  await setupCheckpointer(db);
  logger.info({ event: 'db-ready', path: env.DB_PATH, seededCountries }, 'sqlite migrations applied');

  const sheetId = env.GOOGLE_SHEET_ID;
  const saJson = env.GOOGLE_SERVICE_ACCOUNT_JSON;
  const sheetsReady = Boolean(sheetId && saJson);
  const sheetsApi = sheetsReady ? buildSheetsApi(env) : null;
  const sheetsClient = sheetsApi && sheetId ? buildSheetsClient(sheetsApi, sheetId) : null;
  const sheetsPort: SheetsPort = sheetsClient
    ? buildSheetsPort(sheetsClient)
    : stubSheetsPort(logger);
  const emitSheetSync = sheetsReady ? buildSheetSync({ db, sheets: sheetsPort, logger }) : sheetSyncNoop;
  logger.info({ event: 'sheets-wired', real: sheetsReady }, 'sheets port resolved');
  if (sheetsApi && sheetId) {
    await makeEnsureBookingsHeader(sheetsApi, sheetId)().catch((err: unknown) =>
      logger.warn(
        { event: 'bookings-header.failed', err: err instanceof Error ? err.message : String(err) },
        'could not ensure Bookings header row',
      ),
    );
    await buildSheetsClient(sheetsApi, sheetId)
      .readConfig()
      .then((cfg) => setConfig(db, TRIP_PROMPT_CONFIG_KEY, cfg.coordinatorPrompt))
      .catch((err: unknown) =>
        logger.warn(
          { event: 'trip-prompt.load_failed', err: err instanceof Error ? err.message : String(err) },
          'could not load coordinator trip prompt from sheet config',
        ),
      );
  }

  const llm = buildLlmClients(env);
  logger.info({ event: 'llm-ready', model: llm.chatAnthropic.model }, 'llm clients constructed');

  const slackApp: SlackApp | null = env.SKIP_SLACK ? null : buildSlackApp(env, logger);
  const slackPort = slackApp
    ? buildSlackPort({ app: slackApp, logger, coordinatorChannelId: requireCoordinatorChannel(env) })
    : undefined;
  const jobsConnection: RedisConnection | null = slackApp ? createRedisConnection(env.REDIS_URL) : null;
  const agents: AgentNodes =
    slackApp && jobsConnection
      ? buildWiredAgents({
          env,
          db,
          logger,
          slackApp,
          coordinatorChannelId: requireCoordinatorChannel(env),
          llm,
          jobs: buildJobsPort(createQueues(jobsConnection, env)),
          sheets: sheetsPort,
          emitSheetSync,
        })
      : buildAgentNodes(logger);
  const graph = buildGraph({ agents });
  logger.info(
    { event: 'graph-ready', wired: slackApp !== null, nodes: graph.nodes ? Object.keys(graph.nodes).length : 0 },
    'graph built',
  );

  if (slackApp) {
    const resumeBooking = buildResumeBooking({ db, graph });
    const openView = async (triggerId: string, view: unknown): Promise<void> => {
      await slackApp.client.views.open({ trigger_id: triggerId, view: view as never });
    };
    registerActionHandlers(
      slackApp,
      buildActionHandlers({ db, agents, resumeBooking, openView, slack: slackPort, logger }),
      logger,
    );
    registerViewSubmitHandler(
      slackApp,
      ESCALATION_EDIT_CALLBACK,
      buildEscalationEditSubmit({ db, agents, resumeBooking, logger }),
      logger,
    );
    registerViewSubmitHandler(
      slackApp,
      CANNOT_PURCHASE_CALLBACK,
      buildCannotPurchaseSubmit({ db, agents, resumeBooking, slack: slackPort, logger }),
      logger,
    );
    wireGlobalErrorHandler(slackApp, logger);
    const slackFiles = buildSlackFiles(env.SLACK_BOT_TOKEN);
    registerMessageHandler(
      slackApp,
      buildMessageHandler({ db, agents, resumeBooking, slackFiles, logger }),
      logger,
    );
    logger.info({ event: 'slack-handlers-registered' }, 'inbound slack action handlers registered');
  }

  const runBooking: RunBooking = async (booking) => {
    await graph.invoke(initialBookingState(booking));
  };

  const auth = env.BETTER_AUTH_SECRET ? buildAuth(db, env) : undefined;
  const fastify = buildServer({
    logger,
    nodeEnv: env.NODE_ENV,
    version: PACKAGE_VERSION,
    db,
    runBooking,
    auth,
    webOrigin: env.WEB_ORIGIN,
    sheetsClient: sheetsClient ?? undefined,
    slackPort,
  });
  if (env.NODE_ENV === 'production' && auth) {
    await registerWebStatic(fastify, env.WEB_DIST_PATH);
  }
  await fastify.listen({ port: env.PORT ?? DEFAULT_PORT, host: '0.0.0.0' });
  logger.info({ event: 'http-listening', port: env.PORT }, 'fastify listening');

  const slack: SlackHandle = slackApp ?? noopSlackHandle();
  if (slackApp) {
    await slackApp.start();
    logger.info({ event: 'slack-started' }, 'slack socket-mode connected');
  } else {
    logger.warn({ event: 'slack-skipped' }, 'SKIP_SLACK=true — slack not constructed');
  }

  const visaSlackPost = slackApp
    ? (channel: string, blocks: readonly Readonly<Record<string, unknown>>[], fallback: string) =>
        sendBlocks({ app: slackApp, logger }, channel, blocks, fallback)
    : undefined;

  const scheduler = env.WORKERS_ENABLED
    ? await startScheduler({
        env,
        db,
        queries: queriesAdapter,
        stateMachine: buildStateMachineAdapter(db, logger, emitSheetSync),
        agents,
        sheets: sheetsPort,
        startBooking: runBooking,
        logger,
        slackPost: visaSlackPost,
      })
    : null;

  return Object.freeze({ fastify, slack, scheduler, db, jobsConnection });
};

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const env = loadEnv();
  const mainLogger = createLogger(env);
  boot()
    .then((handles) => {
      registerShutdown({
        steps: buildShutdownSteps(handles),
        hardKillMs: SHUTDOWN_HARD_KILL_MS,
        logger: mainLogger,
      });
    })
    .catch((err: unknown) => {
      process.stderr.write(`boot failed: ${err instanceof Error ? err.message : String(err)}\n`);
      process.exitCode = 1;
    });
}
