import type { Job, Queue } from 'bullmq';
import type { Logger } from '../utils/logger.js';
import type {
  DuffelPort,
  GmailPort,
  JobsPort,
  LlmPort,
  Ports,
  SheetsPort,
  SherpaPort,
  SlackPort,
} from './ports.js';
import type { SlackApp } from '../slack/app.js';
import { openDm, sendBlocks, sendEscalation } from './slack.js';
import type { DuffelClient } from './duffel.js';
import type { SheetsClient } from './sheets.js';
import type { GmailClient } from './gmail.js';
import type { VisaChecker } from './sherpa.js';
import type { LlmClients } from './llm.js';
import { buildReceiptLlmClient } from './llm.js';
import type { Env } from '../config/env.js';
import type { Queues } from '../jobs/types.js';
import { ALL_MAIN_QUEUES, type MainQueueName } from '../jobs/queue-names.js';
import { toBullJobId } from '../jobs/idempotency.js';
import {
  buildExtractReceipt,
  buildParseConfirmationIntent,
  buildGenerateRecommendation,
  buildParseOptionChoice,
} from './llm/intents.js';

export type SlackWireDeps = Readonly<{
  app: SlackApp;
  logger: Logger;
  coordinatorChannelId: string;
}>;

export type BuildPortsDeps = Readonly<{
  slack: SlackWireDeps;
  duffel: DuffelClient;
  sheets: SheetsClient;
  gmail: GmailClient;
  sherpa: VisaChecker;
  queues: Queues;
  llm: LlmClients;
  env: Env;
  logger: Logger;
}>;

export const buildSlackPort = (deps: SlackWireDeps): SlackPort => {
  const slackDeps = Object.freeze({ app: deps.app, logger: deps.logger });
  const port: SlackPort = {
    getUserProfile: async (slackId) => {
      try {
        const res = await deps.app.client.users.info({ user: slackId });
        const user = res.user;
        return {
          realName: user?.real_name ?? null,
          displayName: user?.profile?.display_name ?? null,
          title: user?.profile?.title ?? null,
        };
      } catch (err: unknown) {
        deps.logger.warn(
          { event: 'slack.getUserProfile.failed', slackId, err: err instanceof Error ? err.message : String(err) },
          'users.info failed — returning empty profile',
        );
        return { realName: null, displayName: null, title: null };
      }
    },
    sendEmployeeDm: async (employeeSlackId, blocks, fallbackText) => {
      const channel = await openDm(slackDeps, employeeSlackId);
      return sendBlocks(slackDeps, channel, blocks, fallbackText);
    },
    sendCoordinatorDm: async (blocks, fallbackText) =>
      sendBlocks(slackDeps, deps.coordinatorChannelId, blocks, fallbackText),
    sendEscalation: async (target, bookingId, reason, context) =>
      sendEscalation(slackDeps, target, bookingId, reason, context),
    listUsers: async () => {
      const fetchPage = async (
        cursor?: string,
      ): Promise<readonly { id: string; name: string }[]> => {
        const res = await deps.app.client.users.list({ cursor, limit: 200 });
        const page = (res.members ?? [])
          .filter((m) => m.id && m.id !== 'USLACKBOT' && !m.is_bot && !m.deleted)
          .map((m) => ({
            id: m.id as string,
            name: m.profile?.display_name || m.real_name || m.name || '',
          }));
        const next = res.response_metadata?.next_cursor;
        return next && next.length > 0 ? [...page, ...(await fetchPage(next))] : page;
      };
      try {
        return await fetchPage();
      } catch (err: unknown) {
        deps.logger.warn(
          { event: 'slack.list-users.failed', err: err instanceof Error ? err.message : String(err) },
          'users.list failed — returning empty list',
        );
        return [];
      }
    },
  };
  return Object.freeze(port);
};

export const buildDuffelPort = (client: DuffelClient): DuffelPort => {
  const port: DuffelPort = {
    searchFlights: (params) => client.searchFlights(params),
  };
  return Object.freeze(port);
};

export const buildSheetsPort = (client: SheetsClient): SheetsPort => {
  const port: SheetsPort = {
    readAllRows: () => client.readAllRows(),
    updateRow: (rowNumber, fields) => client.updateRow(rowNumber, fields),
    clearTrigger: (rowNumber) => client.clearTrigger(rowNumber),
    appendAuditLog: (entry) => client.appendAuditLog(entry),
    findRowByEmployeeId: (employeeId) => client.findRowByEmployeeId(employeeId),
    findRowByBookingId: (bookingId) => client.findRowByBookingId(bookingId),
    appendRow: (fields) => client.appendRow(fields),
  };
  return Object.freeze(port);
};

export const buildGmailPort = (client: GmailClient): GmailPort => {
  const port: GmailPort = {
    sendConfirmation: (to, details) => client.sendConfirmation(to, details),
  };
  return Object.freeze(port);
};

export const buildSherpaPort = (checker: VisaChecker): SherpaPort => {
  const port: SherpaPort = {
    checkVisa: (passport, destination, transits) =>
      checker.checkVisa(passport, destination, transits),
  };
  return Object.freeze(port);
};

const queueOf = (queues: Queues, name: MainQueueName): Queue =>
  queues[name] as unknown as Queue;

const removeMatching = async (queue: Queue, prefix: string): Promise<void> => {
  const jobs = (await queue.getJobs(['delayed', 'waiting', 'active'])) as readonly Job[];
  const matching = jobs.filter((job) => (job.id ?? '').startsWith(prefix));
  await Promise.all(matching.map((job) => job.remove()));
};

export const buildJobsPort = (queues: Queues): JobsPort => {
  const port: JobsPort = {
    schedule: async (queue, jobId, delayMs, data) => {
      await queueOf(queues, queue).add(queue, data, { jobId: toBullJobId(jobId), delay: delayMs });
    },
    cancelByPrefix: async (prefix) => {
      const safePrefix = toBullJobId(prefix);
      await Promise.all(
        ALL_MAIN_QUEUES.map((name) => removeMatching(queueOf(queues, name), safePrefix)),
      );
    },
  };
  return Object.freeze(port);
};

export const buildLlmPort = (clients: LlmClients, env: Env): LlmPort => {
  const receiptClient = buildReceiptLlmClient(env);
  const port: LlmPort = {
    parseConfirmationIntent: buildParseConfirmationIntent(clients.anthropic),
    parseOptionChoice: buildParseOptionChoice(clients.anthropic),
    extractReceipt: buildExtractReceipt(receiptClient),
    generateRecommendation: buildGenerateRecommendation(clients.anthropic),
  };
  return Object.freeze(port);
};

export const buildPorts = (deps: BuildPortsDeps): Ports => {
  const ports: Ports = {
    slack: buildSlackPort(deps.slack),
    duffel: buildDuffelPort(deps.duffel),
    sheets: buildSheetsPort(deps.sheets),
    gmail: buildGmailPort(deps.gmail),
    sherpa: buildSherpaPort(deps.sherpa),
    jobs: buildJobsPort(deps.queues),
    llm: buildLlmPort(deps.llm, deps.env),
  };
  return Object.freeze(ports);
};
