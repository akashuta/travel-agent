import Fastify from 'fastify';
import { createLogger } from '../../src/utils/logger.js';

export const newTestApp = () =>
  Fastify({ loggerInstance: createLogger({ NODE_ENV: 'test', LOG_LEVEL: 'error' } as never) });
