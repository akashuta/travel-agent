export const PRICE_FLAG_THRESHOLD_USD = 1500;

export const MAX_AGENT_RETRIES = 3;

export const LOG_REDACT_PATHS: readonly string[] = [
  '*.password',
  '*.token',
  '*.apiKey',
  '*.api_key',
  '*.authorization',
  '*.private_key',
  '*.service_account_json',
  '*.GOOGLE_SERVICE_ACCOUNT_JSON',
  '*.GMAIL_SERVICE_ACCOUNT_JSON',
  '*.ANTHROPIC_API_KEY',
  '*.LANGSMITH_API_KEY',
  '*.SLACK_BOT_TOKEN',
  '*.SLACK_APP_TOKEN',
  '*.SLACK_SIGNING_SECRET',
  '*.DUFFEL_API_KEY',
  '*.SHERPA_API_KEY',
  '*.REDIS_URL',
  'headers.authorization',
  'headers["set-cookie"]',
  'body.password',
];

export const HEALTH_ROUTE_PATH = '/health';

export const DEFAULT_PORT = 3000;
