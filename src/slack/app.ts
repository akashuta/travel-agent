import bolt from '@slack/bolt';
import type { Env } from '../config/env.js';
import type { Logger } from '../utils/logger.js';

const { App } = bolt;

export type SlackApp = InstanceType<typeof App>;

export const buildSlackApp = (env: Env, logger: Logger): SlackApp => {
  const app = new App({
    token: env.SLACK_BOT_TOKEN,
    appToken: env.SLACK_APP_TOKEN,
    signingSecret: env.SLACK_SIGNING_SECRET,
    socketMode: true,
    logLevel: bolt.LogLevel.WARN,
  });
  logger.info({ event: 'slack-built' }, 'slack bolt app constructed');
  return app;
};
