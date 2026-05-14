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
  DUFFEL_API_KEY: z.string().min(1),
  SHERPA_API_KEY: z.string().min(1).optional(),
  SHERPA_ENABLED: boolFromString(false),
  GOOGLE_SERVICE_ACCOUNT_JSON: z.string().min(1).transform(decodeServiceAccount),
  GOOGLE_SHEET_ID: z.string().min(1),
  GMAIL_SERVICE_ACCOUNT_JSON: z.string().min(1).transform(decodeServiceAccount),
  GMAIL_SENDER: z.string().email(),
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
});

const envSchema = base.superRefine((value, ctx) => {
  if (value.SHERPA_ENABLED && !value.SHERPA_API_KEY) {
    ctx.addIssue({
      code: 'custom',
      message: 'SHERPA_API_KEY is required when SHERPA_ENABLED=true',
      path: ['SHERPA_API_KEY'],
    });
  }
});

export type Env = Readonly<z.infer<typeof envSchema>>;

const formatIssues = (issues: readonly z.core.$ZodIssue[]): string =>
  issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');

export const loadEnv = (source: NodeJS.ProcessEnv = process.env): Env => {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid environment configuration — ${formatIssues(result.error.issues)}`);
  }
  return Object.freeze(result.data);
};
