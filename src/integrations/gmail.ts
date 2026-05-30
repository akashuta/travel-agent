import { google, type gmail_v1 } from 'googleapis';
import type { Env, ServiceAccountJson } from '../config/env.js';
import type { Logger } from '../utils/logger.js';
import {
  buildMime,
  encodeRaw,
  renderConfirmationHtml,
  type BookingEmailDetails,
} from './gmail-template.js';

export type GmailApi = gmail_v1.Gmail;

export type GmailClient = Readonly<{
  sendConfirmation: (to: string, details: BookingEmailDetails) => Promise<{ messageId: string }>;
}>;

const GMAIL_SCOPES = ['https://www.googleapis.com/auth/gmail.send'] as const;

const buildAuth = (creds: ServiceAccountJson, sender: string): InstanceType<typeof google.auth.JWT> =>
  new google.auth.JWT({
    email: creds.client_email,
    key: creds.private_key,
    scopes: [...GMAIL_SCOPES],
    subject: sender,
  });

const requireGmailCreds = (
  env: Pick<Env, 'GMAIL_SERVICE_ACCOUNT_JSON' | 'GMAIL_SENDER'>,
): Readonly<{ creds: ServiceAccountJson; sender: string }> => {
  if (!env.GMAIL_SERVICE_ACCOUNT_JSON || !env.GMAIL_SENDER) {
    throw new Error('GMAIL_SERVICE_ACCOUNT_JSON and GMAIL_SENDER are required to build the Gmail client');
  }
  return { creds: env.GMAIL_SERVICE_ACCOUNT_JSON, sender: env.GMAIL_SENDER };
};

export const buildGmailApi = (
  env: Pick<Env, 'GMAIL_SERVICE_ACCOUNT_JSON' | 'GMAIL_SENDER'>,
): GmailApi => {
  const { creds, sender } = requireGmailCreds(env);
  return google.gmail({ version: 'v1', auth: buildAuth(creds, sender) });
};

type SendDeps = Readonly<{
  api: GmailApi;
  sender: string;
  logger: Logger;
}>;

const subjectFor = (details: BookingEmailDetails): string =>
  `Flight confirmation — ${details.route}`;

const sendConfirmation =
  (deps: SendDeps) =>
  async (to: string, details: BookingEmailDetails): Promise<{ messageId: string }> => {
    const html = renderConfirmationHtml(details);
    const mime = buildMime(deps.sender, to, subjectFor(details), html);
    const raw = encodeRaw(mime);
    try {
      const res = await deps.api.users.messages.send({
        userId: 'me',
        requestBody: { raw },
      });
      const id = res.data.id ?? '';
      deps.logger.info(
        { event: 'gmail.sent', messageId: id, recipient: to },
        'gmail confirmation sent',
      );
      return { messageId: id };
    } catch (err) {
      deps.logger.error(
        { event: 'gmail.error', recipient: to, err: err instanceof Error ? err.message : String(err) },
        'gmail send failed',
      );
      throw err;
    }
  };

export const buildGmailClient = (
  env: Pick<Env, 'GMAIL_SERVICE_ACCOUNT_JSON' | 'GMAIL_SENDER'>,
  logger: Logger,
): GmailClient => {
  const { sender } = requireGmailCreds(env);
  return buildGmailClientWithApi(buildGmailApi(env), sender, logger);
};

export const buildGmailClientWithApi = (
  api: GmailApi,
  sender: string,
  logger: Logger,
): GmailClient => {
  const deps: SendDeps = Object.freeze({ api, sender, logger });
  return Object.freeze({
    sendConfirmation: sendConfirmation(deps),
  });
};

export type { BookingEmailDetails };
