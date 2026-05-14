import pino from 'pino';
import type { Env } from '../config/env.js';
import { LOG_REDACT_PATHS } from '../config/constants.js';

export type Logger = pino.Logger;

const prettyTransport = {
  target: 'pino-pretty',
  options: { colorize: true, translateTime: 'SYS:HH:MM:ss.l', singleLine: false },
};

export const createLogger = (env: Pick<Env, 'NODE_ENV' | 'LOG_LEVEL'>): Logger =>
  pino({
    level: env.LOG_LEVEL,
    redact: { paths: [...LOG_REDACT_PATHS], censor: '[REDACTED]' },
    base: { service: 'travel-agent' },
    timestamp: pino.stdTimeFunctions.isoTime,
    ...(env.NODE_ENV === 'development' ? { transport: prettyTransport } : {}),
  });
