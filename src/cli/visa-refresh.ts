import 'dotenv/config';
import type { SqliteDatabase } from '../db/connection.js';
import { getDatabase } from '../db/connection.js';
import { runMigrations } from '../db/migrate.js';
import type { Logger } from '../utils/logger.js';
import { createLogger } from '../utils/logger.js';
import { loadEnv } from '../config/env.js';
import Anthropic from '@anthropic-ai/sdk';
import { applyLangSmithEnv, buildTracedAnthropic } from '../integrations/llm.js';
import { runIngestion } from '../services/visa-ingest/index.js';
import type { IngestCounts } from '../services/visa-ingest/types.js';
import {
  diffTransitRules,
  diffVisaRules,
} from './visa-refresh/diff.js';
import { formatStdout, type RefreshReport } from './visa-refresh/format.js';
import { notifyDiff, type SlackPost } from './visa-refresh/notify.js';
import {
  DEFAULT_PASSPORT_ISO2,
  resolvePassports,
  type Passport,
} from './visa-refresh/passports.js';
import {
  cloneToScratch,
  listLiveTransitRules,
  listLiveVisaRules,
} from './visa-refresh/snapshot.js';
import { buildSlackApp } from '../slack/app.js';
import { sendBlocks } from '../integrations/slack.js';

type IngestionDeps = Readonly<{
  db: SqliteDatabase;
  logger: Logger;
  now: () => Date;
  fetchImpl: typeof fetch;
  llmClient: ConstructorParameters<typeof Anthropic>[0] extends infer _ ? unknown : never;
  userAgent: string;
  sleepMs: number;
  quarantineDir: string;
  llmModel?: string;
}>;

export type RunRefreshDeps = Readonly<{
  live: SqliteDatabase;
  apply: boolean;
  notify: boolean;
  passports: readonly Passport[];
  runId: string;
  ingestion: Omit<IngestionDeps, 'db'>;
  stdout: (text: string) => void;
  notifyChannel: string | undefined;
  slackPost: SlackPost;
  logger: Logger;
}>;

const runOnDb = async (
  target: SqliteDatabase,
  deps: RunRefreshDeps,
): Promise<IngestCounts> =>
  runIngestion(
    { ...deps.ingestion, db: target, llmClient: deps.ingestion.llmClient as never },
    { runId: deps.runId, passports: deps.passports },
  );

export const runRefresh = async (deps: RunRefreshDeps): Promise<RefreshReport> => {
  const liveVisa = listLiveVisaRules(deps.live);
  const liveTransit = listLiveTransitRules(deps.live);
  const target = deps.apply ? deps.live : cloneToScratch(deps.live);
  const counts = await runOnDb(target, deps);
  const nextVisa = listLiveVisaRules(target);
  const nextTransit = listLiveTransitRules(target);
  if (!deps.apply) target.close();
  const report: RefreshReport = Object.freeze({
    runId: deps.runId,
    mode: deps.apply ? 'apply' : 'dry-run',
    visa: diffVisaRules(liveVisa, nextVisa),
    transit: diffTransitRules(liveTransit, nextTransit),
    totals: {
      rowsInserted: counts.rowsInserted,
      rowsChanged: counts.rowsChanged,
      rowsUnchanged: counts.rowsUnchanged,
      rowsSkippedHumanVerified: counts.rowsSkippedHumanVerified,
      rowsQuarantined: counts.rowsQuarantined,
      pagesSkipped: counts.pagesSkipped,
      zeroRowPassports: counts.zeroRowPassports,
      failedPassports: counts.failedPassports,
      durationMs: counts.durationMs,
    },
  });
  deps.stdout(formatStdout(report));
  if (deps.notify) {
    await notifyDiff(
      { post: deps.slackPost, channel: deps.notifyChannel, logger: deps.logger },
      report,
    );
  }
  return report;
};

type Argv = Readonly<{
  apply: boolean;
  notify: boolean;
  passportsOverride: string | undefined;
  runId: string | undefined;
  help: boolean;
}>;

const USAGE = `pnpm visa:refresh [--apply] [--notify] [--passports=US,UA,...] [--run-id=<id>]`;

const parseArg = (acc: Argv, arg: string): Argv => {
  if (arg === '--apply') return { ...acc, apply: true };
  if (arg === '--notify') return { ...acc, notify: true };
  if (arg === '--help' || arg === '-h') return { ...acc, help: true };
  if (arg.startsWith('--passports=')) return { ...acc, passportsOverride: arg.slice('--passports='.length) };
  if (arg.startsWith('--run-id=')) return { ...acc, runId: arg.slice('--run-id='.length) };
  throw new Error(`unknown argument '${arg}'. ${USAGE}`);
};

export const parseArgv = (argv: readonly string[]): Argv =>
  argv.reduce<Argv>(parseArg, {
    apply: false,
    notify: false,
    passportsOverride: undefined,
    runId: undefined,
    help: false,
  });

const defaultRunId = (): string => `refresh-${new Date().toISOString()}`;

export const main = async (): Promise<number> => {
  const args = parseArgv(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  const env = loadEnv();
  applyLangSmithEnv(env);
  const logger = createLogger(env);
  const passports = resolvePassports(args.passportsOverride);
  if (passports.length === 0) {
    throw new Error(`no passports resolved; default seed has ${DEFAULT_PASSPORT_ISO2.length}`);
  }
  const live = getDatabase(env.DB_PATH);
  runMigrations(live);
  const traced = buildTracedAnthropic(env);
  const llmClient = traced.client;
  const slackApp = args.notify ? buildSlackApp(env, logger) : null;
  const slackPost: SlackPost = async (channel, blocks, fallback) => {
    if (!slackApp) throw new Error('slack app not initialized');
    return sendBlocks({ app: slackApp, logger }, channel, blocks, fallback);
  };
  await runRefresh({
    live,
    apply: args.apply,
    notify: args.notify,
    passports,
    runId: args.runId ?? defaultRunId(),
    ingestion: {
      logger,
      now: () => new Date(),
      fetchImpl: fetch,
      llmClient,
      userAgent: 'travel-agent/visa-refresh',
      sleepMs: 1_000,
      quarantineDir: 'data/quarantine',
      llmModel: env.VISA_INGEST_MODEL,
    },
    stdout: (text) => process.stdout.write(`${text}\n`),
    notifyChannel: env.VISA_REFRESH_NOTIFY_CHANNEL,
    slackPost,
    logger,
  });
  await traced.flush();
  return 0;
};

const invokedDirectly =
  import.meta.url === `file://${process.argv[1]}` ||
  process.argv[1]?.endsWith('visa-refresh.ts') === true;

if (invokedDirectly) {
  main()
    .then((code) => process.exit(code))
    .catch((err: unknown) => {
      process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
      const code = err instanceof Error && err.message.startsWith('unknown argument') ? 2 : 1;
      process.exit(code);
    });
}
