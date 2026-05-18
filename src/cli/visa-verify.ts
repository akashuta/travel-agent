import { loadEnv } from '../config/env.js';
import { createLogger, type Logger } from '../utils/logger.js';
import { getDatabase, type SqliteDatabase } from '../db/connection.js';
import { buildSlackApp } from '../slack/app.js';
import { sendBlocks } from '../integrations/slack.js';
import { buildCandidates, FALLBACK_PASSPORTS, type Candidate } from './visa-verify/candidates.js';
import { formatCandidates } from './visa-verify/format.js';
import { buildVerifyCardBlocks } from '../integrations/slack-actions-visa.js';

export type RunOpts = Readonly<{
  topN: number;
  dryRun: boolean;
  passports: readonly string[] | null;
  channel: string | null;
}>;

export type ParseResult =
  | Readonly<{ kind: 'ok'; opts: Readonly<{ topN: number; dryRun: boolean; passports: readonly string[] | null }> }>
  | Readonly<{ kind: 'help' }>
  | Readonly<{ kind: 'error'; message: string }>;

const USAGE = [
  'Usage: pnpm visa:verify [--top-n=N] [--passports=US,UA,DE] [--dry-run] [-h|--help]',
  '',
  'Lists unverified visa rows for the top-N booked routes, optionally posts row cards to Slack.',
  'Default top-N=50. Without VISA_VERIFY_NOTIFY_CHANNEL set, runs in dry-run mode regardless of --dry-run.',
].join('\n');

const parseTopN = (raw: string): number | null => {
  if (!/^\d+$/.test(raw)) return null;
  const n = Number.parseInt(raw, 10);
  return n > 0 ? n : null;
};

const parsePassports = (raw: string): readonly string[] =>
  raw.split(',').map((s) => s.trim().toUpperCase()).filter((s) => s.length === 2);

export const parseArgs = (argv: readonly string[]): ParseResult => {
  const initial = { topN: 50, dryRun: true, passports: null as readonly string[] | null };
  const step = (acc: ParseResult, arg: string): ParseResult => {
    if (acc.kind !== 'ok') return acc;
    if (arg === '-h' || arg === '--help') return { kind: 'help' };
    if (arg === '--dry-run') {
      return { kind: 'ok', opts: { ...acc.opts, dryRun: true } };
    }
    if (arg.startsWith('--top-n=')) {
      const n = parseTopN(arg.slice('--top-n='.length));
      if (n === null) return { kind: 'error', message: `invalid --top-n: ${arg}` };
      return { kind: 'ok', opts: { ...acc.opts, topN: n } };
    }
    if (arg.startsWith('--passports=')) {
      const list = parsePassports(arg.slice('--passports='.length));
      return { kind: 'ok', opts: { ...acc.opts, passports: list } };
    }
    return { kind: 'error', message: `unknown flag: ${arg}` };
  };
  return argv.reduce<ParseResult>(step, { kind: 'ok', opts: initial });
};

export type RunDeps = Readonly<{
  db: SqliteDatabase;
  logger: Logger;
  writeLine: (line: string) => void;
  postBlocks: (channel: string, blocks: readonly Readonly<Record<string, unknown>>[], fallback: string) => Promise<void>;
  sleep: (ms: number) => Promise<void>;
}>;

const SLACK_RATE_DELAY_MS = 1000;

const postOne = async (
  deps: RunDeps,
  channel: string,
  c: Candidate,
): Promise<void> => {
  const blocks = buildVerifyCardBlocks(c);
  const fallback = `Visa rule verification — ${c.passportCountry}→${c.destinationCountry}`;
  try {
    await deps.postBlocks(channel, blocks, fallback);
  } catch (err) {
    deps.logger.error(
      { event: 'visa.verify.post.error', err: err instanceof Error ? err.message : String(err) },
      'failed to post verify card',
    );
  }
};

const postAll = async (
  deps: RunDeps,
  channel: string,
  candidates: readonly Candidate[],
): Promise<void> => {
  await candidates.reduce<Promise<void>>(async (prev, c, idx) => {
    await prev;
    if (idx > 0) await deps.sleep(SLACK_RATE_DELAY_MS);
    await postOne(deps, channel, c);
  }, Promise.resolve());
};

export const runVerify = async (deps: RunDeps, opts: RunOpts): Promise<number> => {
  const fallbackPassports = opts.passports ?? FALLBACK_PASSPORTS;
  const candidates = buildCandidates({ db: deps.db, topN: opts.topN, fallbackPassports });
  const listing = formatCandidates(candidates, { topN: opts.topN });
  deps.writeLine(listing);
  if (opts.dryRun || opts.channel === null || candidates.length === 0) {
    if (!opts.dryRun && opts.channel === null) {
      deps.writeLine('VISA_VERIFY_NOTIFY_CHANNEL not set — dry-run only');
    }
    return 0;
  }
  await postAll(deps, opts.channel, candidates);
  return 0;
};

type EnvLike = Readonly<{ DB_PATH: string; NODE_ENV: 'development' | 'test' | 'production'; LOG_LEVEL: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace'; VISA_VERIFY_NOTIFY_CHANNEL?: string }>;

const buildPostBlocks = (
  env: EnvLike,
  logger: Logger,
): RunDeps['postBlocks'] => async (channel, blocks, fallback) => {
  const app = buildSlackApp(loadEnv() as Parameters<typeof buildSlackApp>[0], logger);
  await sendBlocks({ app, logger }, channel, blocks, fallback);
};

const writeStdout = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

const sleepMs = (ms: number): Promise<void> =>
  new Promise((res) => setTimeout(res, ms));

const main = async (argv: readonly string[]): Promise<number> => {
  const parsed = parseArgs(argv);
  if (parsed.kind === 'help') {
    writeStdout(USAGE);
    return 0;
  }
  if (parsed.kind === 'error') {
    writeStdout(parsed.message);
    writeStdout(USAGE);
    return 2;
  }
  const env = loadEnv() as EnvLike;
  const logger = createLogger(env);
  const db = getDatabase(env.DB_PATH);
  const deps: RunDeps = {
    db,
    logger,
    writeLine: writeStdout,
    postBlocks: buildPostBlocks(env, logger),
    sleep: sleepMs,
  };
  const channel = env.VISA_VERIFY_NOTIFY_CHANNEL ?? null;
  return runVerify(deps, { ...parsed.opts, channel });
};

const invoked = process.argv[1]?.endsWith('visa-verify.ts') ||
  process.argv[1]?.endsWith('visa-verify.js');
if (invoked) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
      process.exit(1);
    },
  );
}
