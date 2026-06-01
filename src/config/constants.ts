export const PRICE_THRESHOLD_USD = 1500;

export const MAX_AGENT_RETRIES = 3;

export const TRIP_PROMPT_CONFIG_KEY = 'coordinator_prompt';

export const LOG_REDACT_PATHS: readonly string[] = [
  '*.password',
  '*.token',
  '*.apiKey',
  '*.api_key',
  '*.authorization',
  '*.cookie',
  '*.private_key',
  '*.service_account_json',
  '*.secret',
  '*.signingSecret',
  '*.appToken',
  '*.botToken',
  '*.client_email',
  '*.connectionString',
  '*.redisUrl',
  '*.GOOGLE_SERVICE_ACCOUNT_JSON',
  '*.GMAIL_SERVICE_ACCOUNT_JSON',
  '*.ANTHROPIC_API_KEY',
  '*.LANGSMITH_API_KEY',
  '*.SLACK_BOT_TOKEN',
  '*.SLACK_APP_TOKEN',
  '*.SLACK_SIGNING_SECRET',
  '*.DUFFEL_API_KEY',
  '*.REDIS_URL',
  '*.BETTER_AUTH_SECRET',
  'headers.authorization',
  'headers.cookie',
  'headers["set-cookie"]',
  'req.headers.authorization',
  'req.headers.cookie',
  'request.headers.authorization',
  'request.headers.cookie',
  'body.password',
  '*.to',
  '*.recipient',
  '*.recipientEmail',
  '*.email',
];

export const HEALTH_ROUTE_PATH = '/health';

export const DEFAULT_PORT = 3000;
