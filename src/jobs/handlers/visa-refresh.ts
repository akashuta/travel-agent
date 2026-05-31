import type Anthropic from '@anthropic-ai/sdk';
import type { Job, Processor } from 'bullmq';
import type { HandlerDeps, JobData } from '../types.js';
import { buildTracedAnthropic } from '../../integrations/llm.js';
import { runRefresh, type RunRefreshDeps } from '../../cli/visa-refresh.js';
import { resolvePassports } from '../../cli/visa-refresh/passports.js';
import type { RefreshReport } from '../../cli/visa-refresh/format.js';
import { expandGroupRules } from '../../services/visa-ingest/expand-group-rules.js';
import { loadVisaGroups } from '../../config/visa-groups.js';

const QUARANTINE_ALERT_THRESHOLD = 25;

const noopPost: NonNullable<HandlerDeps['slackPost']> = async () => undefined;

export type RunCtx = Readonly<{
  runId: string;
  now: () => Date;
  fetchImpl: typeof fetch;
  llmClient: Anthropic;
}>;

export const visaRefreshRunDeps = (deps: HandlerDeps, ctx: RunCtx): RunRefreshDeps => {
  const channel = deps.env.VISA_REFRESH_NOTIFY_CHANNEL;
  const post = deps.slackPost ?? noopPost;
  return {
    live: deps.db,
    apply: true,
    notify: Boolean(deps.slackPost && channel),
    passports: resolvePassports(undefined),
    runId: ctx.runId,
    ingestion: {
      logger: deps.logger,
      now: ctx.now,
      fetchImpl: ctx.fetchImpl,
      llmClient: ctx.llmClient as never,
      userAgent: 'travel-agent/visa-refresh',
      sleepMs: 1_000,
      quarantineDir: 'data/quarantine',
      llmModel: deps.env.VISA_INGEST_MODEL,
    },
    stdout: () => undefined,
    notifyChannel: channel,
    slackPost: post,
    logger: deps.logger,
  };
};

export const shouldAlert = (report: RefreshReport): boolean =>
  report.totals.zeroRowPassports.length > 0 ||
  report.totals.failedPassports.length > 0 ||
  report.totals.rowsQuarantined >= QUARANTINE_ALERT_THRESHOLD;

export const alertBlocks = (report: RefreshReport): readonly Readonly<Record<string, unknown>>[] => {
  const t = report.totals;
  const text =
    `:warning: *visa:refresh needs attention* — runId=\`${report.runId}\`\n` +
    `• failed passports: ${t.failedPassports.length ? t.failedPassports.join(', ') : '—'}\n` +
    `• zero-row passports: ${t.zeroRowPassports.length ? t.zeroRowPassports.join(', ') : '—'}\n` +
    `• quarantined rows: ${t.rowsQuarantined}`;
  return [{ type: 'section', text: { type: 'mrkdwn', text } }];
};

export const failureBlocks = (runId: string): readonly Readonly<Record<string, unknown>>[] => [
  {
    type: 'section',
    text: {
      type: 'mrkdwn',
      text: `:rotating_light: *visa:refresh run FAILED* — runId=\`${runId}\` (see logs). The visa table was not refreshed.`,
    },
  },
];

export const makeVisaRefreshHandler = (deps: HandlerDeps): Processor<JobData> => {
  const traced = buildTracedAnthropic(deps.env);
  return async (_job: Job<JobData>): Promise<void> => {
    deps.queries.healthCheck(deps.db);
    const runId = `visa-daily-${new Date().toISOString()}`;
    const report = await runRefresh(
      visaRefreshRunDeps(deps, { runId, now: () => new Date(), fetchImpl: fetch, llmClient: traced.client }),
    ).catch((err: unknown) => {
      deps.logger.error(
        { event: 'visa_refresh.run_failed', error: err instanceof Error ? err.message : String(err) },
        'visa-refresh job failed',
      );
      return null;
    });
    const groups = expandGroupRules({ db: deps.db, loadGroups: () => loadVisaGroups(), now: () => new Date() });
    deps.logger.info({ event: 'visa_refresh.group_expand', ...groups }, 'visa-refresh group expansion');
    await traced.flush();
    const channel = deps.env.VISA_REFRESH_NOTIFY_CHANNEL;
    if (deps.slackPost && channel) {
      if (report === null) {
        await deps
          .slackPost(channel, failureBlocks(runId), `visa:refresh FAILED runId=${runId}`)
          .catch(() => undefined);
      } else if (shouldAlert(report)) {
        await deps
          .slackPost(channel, alertBlocks(report), `visa:refresh warning runId=${report.runId}`)
          .catch(() => undefined);
      }
    }
  };
};
