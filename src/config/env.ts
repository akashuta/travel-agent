import { z } from 'zod';

const decodeServiceAccount = (raw: string): ServiceAccountJson => {
  const decoded = Buffer.from(raw, 'base64').toString('utf8');
  const parsed = JSON.parse(decoded) as unknown;
  return ServiceAccountSchema.parse(parsed);
};

const ServiceAccountSchema = z.object({
  client_email: z.string().min(1),
  private_key: z.string().min(1),
});

export type ServiceAccountJson = z.infer<typeof ServiceAccountSchema>;

const boolFromString = (defaultValue: boolean) =>
  z
    .union([z.literal('true'), z.literal('false')])
    .default(defaultValue ? 'true' : 'false')
    .transform((v) => v === 'true');

const portFromString = z
  .string()
  .regex(/^\d+$/)
  .default('3000')
  .transform((v) => Number.parseInt(v, 10))
  .pipe(z.number().int().positive().max(65535));

const positiveIntFromString = (defaultValue: number) =>
  z
    .string()
    .regex(/^\d+$/)
    .default(String(defaultValue))
    .transform((v) => Number.parseInt(v, 10))
    .pipe(z.number().int().positive());

const HOUR_MS = 60 * 60 * 1000;

const base = z.object({
  ANTHROPIC_API_KEY: z.string().min(1),
  LANGSMITH_API_KEY: z.string().min(1),
  LANGSMITH_PROJECT: z.string().min(1),
  SLACK_BOT_TOKEN: z.string().min(1),
  SLACK_APP_TOKEN: z.string().min(1),
  SLACK_SIGNING_SECRET: z.string().min(1),
  SLACK_COORDINATOR_CHANNEL_ID: z.string().min(1).optional(),
  DUFFEL_API_KEY: z.string().min(1),
  GOOGLE_SERVICE_ACCOUNT_JSON: z.string().min(1).transform(decodeServiceAccount).optional(),
  GOOGLE_SHEET_ID: z.string().min(1).optional(),
  GMAIL_SERVICE_ACCOUNT_JSON: z.string().min(1).transform(decodeServiceAccount).optional(),
  GMAIL_SENDER: z.string().email().optional(),
  REDIS_URL: z.string().min(1),
  DB_PATH: z.string().min(1),
  PORT: portFromString,
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  WORKERS_ENABLED: boolFromString(true),
  SKIP_SLACK: boolFromString(false),
  SHEET_SYNC_INTERVAL_MS: positiveIntFromString(60_000),
  EMPLOYEE_REMINDER_DELAY_MS: positiveIntFromString(24 * HOUR_MS),
  EMPLOYEE_ESCALATION_DELAY_MS: positiveIntFromString(24 * HOUR_MS),
  COORDINATOR_TIMEOUT_DELAY_MS: positiveIntFromString(48 * HOUR_MS),
  RECEIPT_REMINDER_DELAY_MS: positiveIntFromString(48 * HOUR_MS),
  RECEIPT_ESCALATION_DELAY_MS: positiveIntFromString(48 * HOUR_MS),
  JOB_BACKOFF_BASE_MS: positiveIntFromString(60_000),
  JOB_MAX_ATTEMPTS: positiveIntFromString(3),
  VISA_VERIFY_NOTIFY_CHANNEL: z.string().min(1).optional(),
  VISA_REFRESH_NOTIFY_CHANNEL: z.string().min(1).optional(),
  VISA_INGEST_MODEL: z.string().min(1).default('claude-haiku-4-5'),
  VISA_REFRESH_CRON: z.string().min(1).default('0 4 * * *'),
  BETTER_AUTH_SECRET: z.string().min(1).optional(),
  WEB_ORIGIN: z.string().min(1).default('http://localhost:5173'),
  WEB_DIST_PATH: z.string().min(1).default('./web/dist'),
});

const envSchema = base.superRefine((value, ctx) => {
  if (!value.SKIP_SLACK && !value.SLACK_COORDINATOR_CHANNEL_ID) {
    ctx.addIssue({
      code: 'custom',
      message: 'SLACK_COORDINATOR_CHANNEL_ID is required when SKIP_SLACK=false',
      path: ['SLACK_COORDINATOR_CHANNEL_ID'],
    });
  }
});

export type Env = Readonly<z.infer<typeof envSchema>>;

const formatIssues = (issues: readonly z.core.$ZodIssue[]): string =>
  issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');

export const parseEnv = (raw: NodeJS.ProcessEnv | Record<string, unknown>): Env => {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    throw new Error(`Invalid environment configuration — ${formatIssues(result.error.issues)}`);
  }
  return Object.freeze(result.data);
};

export const loadEnv = (source: NodeJS.ProcessEnv = process.env): Env => parseEnv(source);
