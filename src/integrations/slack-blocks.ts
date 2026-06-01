import { sanitizeText } from '../utils/sanitize.js';
import { SLACK_ACTIONS } from './slack-action-ids.js';

export { SLACK_ACTIONS } from './slack-action-ids.js';

export type ConfirmationContext = Readonly<{
  bookingId: string;
  destination: string;
  departureCity: string;
  departureAirportPref: string | null;
  returnCity: string | null;
  dates: Readonly<{ from: string; to?: string; return?: string }>;
  baggageOutbound: string;
  baggageReturn: string;
  travelingWithPlus1: boolean;
}>;

export type FlightOptionBlock = Readonly<{
  index: number;
  carrier: string;
  flightNumber?: string | null;
  airportLine: string;
  durationLabel: string;
  priceLabel: string;
  stopsLabel: string;
  baggageLabel: string;
  timeLabel?: string | null;
  visaNote: string | null;
  operatingCarrierNote: string | null;
}>;

type SlackBlock = Readonly<Record<string, unknown>>;

const section = (text: string): SlackBlock => ({
  type: 'section',
  text: {
    type: 'mrkdwn',
    text: text
      .split('\n')
      .map((line) => sanitizeText(line, 1000))
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .slice(0, 3000),
  },
});

const divider = (): SlackBlock => ({ type: 'divider' });

const actionsRow = (
  buttons: ReadonlyArray<{ text: string; actionId: string; value?: string; style?: 'primary' | 'danger' }>,
): SlackBlock => ({
  type: 'actions',
  elements: buttons.map((b) => ({
    type: 'button',
    text: { type: 'plain_text', text: sanitizeText(b.text, 75) },
    action_id: b.actionId,
    ...(b.value === undefined ? {} : { value: sanitizeText(b.value, 2000) }),
    ...(b.style === undefined ? {} : { style: b.style }),
  })),
});

const datesLine = (dates: ConfirmationContext['dates']): string => {
  const from = dates.from;
  const to = dates.to ? `–${dates.to}` : '';
  const ret = dates.return ? `\n• Return: ${dates.return}` : '';
  return `• Outbound: ${from}${to}${ret}`;
};

export const buildConfirmationBlocks = (
  ctx: ConfirmationContext,
): readonly SlackBlock[] => {
  const airport = ctx.departureAirportPref ? ` (${ctx.departureAirportPref})` : '';
  const ret = ctx.returnCity ? `\n• Return to: *${ctx.returnCity}*` : '';
  const plus1 = ctx.travelingWithPlus1 ? '\n• +1: *Yes*' : '';
  return [
    section(`*Trip confirmation* for booking \`${ctx.bookingId}\``),
    section(
      `• From: *${ctx.departureCity}*${airport}\n• To: *${ctx.destination}*${ret}\n${datesLine(ctx.dates)}\n• Baggage outbound: ${ctx.baggageOutbound}\n• Baggage return: ${ctx.baggageReturn}${plus1}`,
    ),
    section('_If your preferred airport differs from the default, let us know._'),
    actionsRow([
      { text: '✅ Confirm', actionId: SLACK_ACTIONS.confirmBooking, value: ctx.bookingId, style: 'primary' },
      { text: '✏️ Change details', actionId: SLACK_ACTIONS.changeDetails, value: ctx.bookingId },
      { text: '❌ Not attending', actionId: SLACK_ACTIONS.notAttending, value: ctx.bookingId, style: 'danger' },
    ]),
  ];
};

const timeRow = (opt: FlightOptionBlock): string => {
  const lead = opt.timeLabel ? `${opt.timeLabel} · ` : '';
  return `🕑 ${lead}${opt.durationLabel} · ${opt.stopsLabel}`;
};

const optionSection = (opt: FlightOptionBlock): readonly SlackBlock[] => {
  const fn = opt.flightNumber ? ` · ✈️ ${opt.flightNumber}` : '';
  const visa = opt.visaNote ? `\n🛂 Visa: ${opt.visaNote}` : '';
  const op = opt.operatingCarrierNote ? `\n• Operated by: ${opt.operatingCarrierNote}` : '';
  const body = `*Option ${opt.index + 1} — ${opt.carrier}${fn}*\n✈ ${opt.airportLine}\n${timeRow(opt)}\n💵 ${opt.priceLabel} · 🧳 ${opt.baggageLabel}${visa}${op}`;
  return [section(body)];
};

export const buildOptionsBlocks = (
  bookingId: string,
  recommendation: string,
  options: readonly FlightOptionBlock[],
): readonly SlackBlock[] => {
  const intro = section(`*Flight options* for booking \`${bookingId}\`\n\n${recommendation}`);
  const optionBlocks = options.flatMap((opt) => [divider(), ...optionSection(opt)]);
  const buttons = options.map((opt) => ({
    text: `Option ${opt.index + 1}`,
    actionId: SLACK_ACTIONS.pickOption(opt.index),
    value: bookingId,
  }));
  const trailingButtons = [
    ...buttons,
    { text: "I'll book myself", actionId: SLACK_ACTIONS.selfPurchase, value: bookingId },
    { text: 'None of these', actionId: SLACK_ACTIONS.noneOfThese, value: bookingId, style: 'danger' as const },
  ];
  return [intro, ...optionBlocks, divider(), actionsRow(trailingButtons)];
};

export const buildLuggageToggle = (
  bookingId: string,
  withLuggageActive: boolean,
): SlackBlock =>
  actionsRow([
    {
      text: 'With luggage',
      actionId: SLACK_ACTIONS.bagWith,
      value: bookingId,
      ...(withLuggageActive ? { style: 'primary' as const } : {}),
    },
    {
      text: 'Without luggage',
      actionId: SLACK_ACTIONS.bagWithout,
      value: bookingId,
      ...(withLuggageActive ? {} : { style: 'primary' as const }),
    },
  ]);

export const buildEscalationBlocks = (
  bookingId: string,
  reason: string,
  context: string,
): readonly SlackBlock[] => [
  section(`*Coordinator action needed* — booking \`${bookingId}\`\n*Reason:* ${reason}\n\n${context}`),
];

export type CoordinatorActionKind = 'price' | 'visa' | 'purchase' | 'reimbursement' | 'escalation';

export const buildCoordinatorActions = (
  kind: CoordinatorActionKind,
  bookingId: string,
): SlackBlock => {
  if (kind === 'escalation') {
    return actionsRow([
      { text: '▶️ Proceed', actionId: SLACK_ACTIONS.escalationProceed, value: bookingId, style: 'primary' },
      { text: '✏️ Edit & proceed', actionId: SLACK_ACTIONS.escalationEdit, value: bookingId },
      { text: '✖️ Cancel', actionId: SLACK_ACTIONS.escalationCancel, value: bookingId, style: 'danger' },
    ]);
  }
  if (kind === 'price') {
    return actionsRow([
      { text: '✅ Approve', actionId: SLACK_ACTIONS.priceApprove, value: bookingId, style: 'primary' },
      { text: '❌ Decline', actionId: SLACK_ACTIONS.priceDecline, value: bookingId, style: 'danger' },
    ]);
  }
  if (kind === 'visa') {
    return actionsRow([
      { text: '✅ Approve', actionId: SLACK_ACTIONS.visaApprove, value: bookingId, style: 'primary' },
      { text: '❌ Decline', actionId: SLACK_ACTIONS.visaDecline, value: bookingId, style: 'danger' },
    ]);
  }
  if (kind === 'purchase') {
    return actionsRow([
      { text: '🎫 Mark purchased', actionId: SLACK_ACTIONS.markPurchased, value: bookingId, style: 'primary' },
      { text: '⚠️ Cannot purchase', actionId: SLACK_ACTIONS.cannotPurchase, value: bookingId, style: 'danger' },
    ]);
  }
  return actionsRow([
    { text: '💸 Mark reimbursed', actionId: SLACK_ACTIONS.markReimbursed, value: bookingId, style: 'primary' },
  ]);
};

export type { SlackBlock };
