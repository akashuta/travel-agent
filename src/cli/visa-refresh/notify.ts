import type { Logger } from '../../utils/logger.js';
import { buildSlackBlocks, type RefreshReport } from './format.js';

type SlackBlock = Readonly<Record<string, unknown>>;

export type SlackPost = (
  channel: string,
  blocks: readonly SlackBlock[],
  fallbackText: string,
) => Promise<unknown>;

export type NotifyDeps = Readonly<{
  post: SlackPost;
  channel: string | undefined;
  logger: Logger;
}>;

export const notifyDiff = async (
  deps: NotifyDeps,
  report: RefreshReport,
): Promise<void> => {
  if (!deps.channel) {
    deps.logger.warn(
      { event: 'visa_refresh.notify_skipped', reason: 'channel_unset' },
      'visa-refresh --notify: VISA_REFRESH_NOTIFY_CHANNEL is unset, skipping',
    );
    return;
  }
  try {
    const blocks = buildSlackBlocks(report);
    const fallback = `visa:refresh (${report.mode}) — runId=${report.runId}`;
    await deps.post(deps.channel, blocks, fallback);
  } catch (err) {
    deps.logger.warn(
      {
        event: 'visa_refresh.notify_failed',
        error: err instanceof Error ? err.message : String(err),
      },
      'visa-refresh --notify: slack post failed',
    );
  }
};
