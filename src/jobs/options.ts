import type { JobsOptions } from 'bullmq';
import type { Env } from '../config/env.js';

const ONE_DAY_SECONDS = 86_400;
const ONE_WEEK_SECONDS = 604_800;
const SHEET_SYNC_BACKOFF_MS = 30_000;

export const defaultJobOptions = (env: Env): JobsOptions => ({
  attempts: env.JOB_MAX_ATTEMPTS,
  backoff: { type: 'exponential', delay: env.JOB_BACKOFF_BASE_MS },
  removeOnComplete: { age: ONE_DAY_SECONDS },
  removeOnFail: { age: ONE_WEEK_SECONDS },
});

export const sheetSyncJobOptions = (env: Env): JobsOptions => ({
  ...defaultJobOptions(env),
  backoff: { type: 'exponential', delay: SHEET_SYNC_BACKOFF_MS },
});

export const visaRefreshJobOptions = (env: Env): JobsOptions => ({
  ...defaultJobOptions(env),
  attempts: 1,
});
