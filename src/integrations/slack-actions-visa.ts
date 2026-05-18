import type { SqliteDatabase } from '../db/connection.js';
import { markVisaRuleVerified } from '../db/visa-rules-verify.js';
import { sanitizeText } from '../utils/sanitize.js';
import type { Logger } from '../utils/logger.js';
import type { SlackApp } from '../slack/app.js';
import type { Candidate } from '../cli/visa-verify/candidates.js';

export const VISA_ACTIONS = Object.freeze({
  verify: 'visa:verify',
  wrong: 'visa:wrong',
});

const VISA_ACTION_PATTERN = /^visa:(verify|wrong)$/;

type SlackBlock = Readonly<Record<string, unknown>>;

type Button = Readonly<{
  text: string;
  actionId: string;
  value: string;
  style?: 'primary' | 'danger';
}>;

const section = (text: string): SlackBlock => ({
  type: 'section',
  text: { type: 'mrkdwn', text: sanitizeText(text, 3000) },
});

const actionsRow = (buttons: readonly Button[]): SlackBlock => ({
  type: 'actions',
  elements: buttons.map((b) => ({
    type: 'button',
    text: { type: 'plain_text', text: sanitizeText(b.text, 75) },
    action_id: b.actionId,
    value: sanitizeText(b.value, 2000),
    ...(b.style === undefined ? {} : { style: b.style }),
  })),
});

const cardSummary = (c: Candidate): string => {
  const route = `*Visa rule verification* — \`${c.passportCountry}\` → \`${c.destinationCountry}\``;
  if (!c.existingRow) {
    return `${route}\n• Existing row: *none*\n• Bookings on this route: ${c.bookingCount}`;
  }
  const r = c.existingRow;
  const stay = r.max_stay_days === null ? '' : ` (max ${r.max_stay_days} days)`;
  const verified = r.verified_by_human === 1 ? 'human-verified' : 'auto';
  return [
    route,
    `• Requirement: ${r.requirement}${stay}`,
    `• Source: ${r.source}`,
    `• Bookings on this route: ${c.bookingCount}`,
    `• Existing row: ${verified}, last seen ${r.last_verified_at}`,
  ].join('\n');
};

export const buildVerifyCardBlocks = (c: Candidate): readonly SlackBlock[] => {
  const value = JSON.stringify({ p: c.passportCountry, d: c.destinationCountry });
  const buttons: readonly Button[] = c.existingRow
    ? [
        { text: '✅ Verify', actionId: VISA_ACTIONS.verify, value, style: 'primary' },
        { text: '❌ Wrong', actionId: VISA_ACTIONS.wrong, value, style: 'danger' },
      ]
    : [{ text: '❌ Wrong', actionId: VISA_ACTIONS.wrong, value, style: 'danger' }];
  return [section(cardSummary(c)), actionsRow(buttons)];
};

export type VisaActionDeps = Readonly<{
  db: SqliteDatabase;
  logger: Logger;
  now: () => Date;
}>;

type ActionPayloadShape = {
  user?: { id?: string };
  channel?: { id?: string };
  message?: { ts?: string };
  actions?: ReadonlyArray<{ action_id?: string; value?: string }>;
};

type ParsedAction = Readonly<{
  userId: string;
  channel: string;
  ts: string;
  actionId: string;
  passport: string;
  destination: string;
}>;

const parsePayload = (body: ActionPayloadShape): ParsedAction | null => {
  const userId = body.user?.id ?? '';
  const channel = body.channel?.id ?? '';
  const ts = body.message?.ts ?? '';
  const actionId = body.actions?.[0]?.action_id ?? '';
  const rawValue = body.actions?.[0]?.value ?? '';
  if (!userId || !channel || !ts || !actionId || !rawValue) return null;
  const parsed = ((): { p?: string; d?: string } | null => {
    try { return JSON.parse(rawValue) as { p?: string; d?: string }; }
    catch { return null; }
  })();
  if (!parsed || !parsed.p || !parsed.d) return null;
  return { userId, channel, ts, actionId, passport: parsed.p, destination: parsed.d };
};

const stringify = (err: unknown): string => (err instanceof Error ? err.message : String(err));

const postReply = async (
  deps: VisaActionDeps,
  app: SlackApp,
  parsed: ParsedAction,
  text: string,
): Promise<void> => {
  type PostArgs = Parameters<typeof app.client.chat.postMessage>[0];
  const args = { channel: parsed.channel, thread_ts: parsed.ts, text } as unknown as PostArgs;
  try {
    await app.client.chat.postMessage(args);
  } catch (err) {
    deps.logger.error(
      { event: 'visa.verify.reply.error', err: stringify(err) },
      'slack reply failed',
    );
  }
};

const handleVerify = async (
  deps: VisaActionDeps,
  app: SlackApp,
  parsed: ParsedAction,
): Promise<void> => {
  try {
    markVisaRuleVerified(deps.db, parsed.passport, parsed.destination, parsed.userId, deps.now());
    await postReply(
      deps, app, parsed,
      `Verified ${parsed.passport}→${parsed.destination} by <@${parsed.userId}>`,
    );
  } catch (err) {
    deps.logger.error(
      { event: 'visa.verify.error', err: stringify(err) },
      'markVisaRuleVerified threw',
    );
    await postReply(deps, app, parsed, `Failed: ${stringify(err)}`);
  }
};

const handleWrong = async (
  deps: VisaActionDeps,
  app: SlackApp,
  parsed: ParsedAction,
): Promise<void> => {
  deps.logger.info(
    { event: 'visa.verify.wrong', userId: parsed.userId, p: parsed.passport, d: parsed.destination },
    'visa row marked wrong by coordinator',
  );
  await postReply(
    deps, app, parsed,
    `Marked for review by <@${parsed.userId}> — ${parsed.passport}→${parsed.destination}`,
  );
};

export const registerVisaActionHandlers = (
  app: SlackApp,
  deps: VisaActionDeps,
): void => {
  app.action(VISA_ACTION_PATTERN, async ({ ack, body }) => {
    await ack();
    const parsed = parsePayload(body as unknown as ActionPayloadShape);
    if (!parsed) {
      deps.logger.warn({ event: 'visa.verify.unparseable' }, 'unparseable visa action');
      return;
    }
    if (parsed.actionId === VISA_ACTIONS.verify) {
      await handleVerify(deps, app, parsed);
      return;
    }
    if (parsed.actionId === VISA_ACTIONS.wrong) {
      await handleWrong(deps, app, parsed);
    }
  });
};
