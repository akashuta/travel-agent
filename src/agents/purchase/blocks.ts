import type {
  Booking as StateBooking,
  FlightOption,
  ReceiptData,
  VisaCheckResult,
} from '../../graph/state.js';
import { buildCoordinatorActions } from '../../integrations/slack-blocks.js';
import { sanitizeText } from '../../utils/sanitize.js';
import { airportLabel } from '../../services/airport-label.js';
import { visaLabel, visaDetailLines } from '../../services/visa-label.js';
import { baggageLabel, timesOnly } from '../presentation/flight-detail.js';

type SlackBlock = Readonly<Record<string, unknown>>;

const section = (text: string): SlackBlock => ({
  type: 'section',
  text: { type: 'mrkdwn', text },
});

const priceLabel = (usd: number): string => `$${Math.round(usd)}`;

const sheetsLine = (b: StateBooking): string =>
  `🔗 <sheets://bookings/${b.bookingId}|Open booking row>`;

const routeLine = (fresh: FlightOption): string => {
  const from = fresh.departIata ? airportLabel(fresh.departIata) : sanitizeText(fresh.summary);
  const to = fresh.arriveIata ? airportLabel(fresh.arriveIata) : '';
  return to ? `✈ ${from} → ${to}` : `✈ ${from}`;
};

const carrierLine = (fresh: FlightOption): string => {
  const times = timesOnly(fresh.departAt, fresh.arriveAt);
  const stops = fresh.segments <= 1 ? 'non-stop' : `${fresh.segments - 1} stop(s)`;
  const duration = `${Math.floor(fresh.durationMinutes / 60)}h${(fresh.durationMinutes % 60).toString().padStart(2, '0')}m`;
  const lead = times ? `${times} · ` : '';
  return `🛫 *${sanitizeText(fresh.carrier)}* · ${lead}${duration} · ${stops}`;
};

const datesLine = (b: StateBooking): string =>
  `📅 ${b.dates.from}${b.dates.return ? ` / return ${b.dates.return}` : ''}`;

const visaSegment = (visaStatus: VisaCheckResult | null): string =>
  [`🛂 Visa: ${visaLabel(visaStatus)}`, ...(visaStatus ? visaDetailLines(visaStatus) : [])].join(
    '\n',
  );

export const buildCoordinatorPurchaseBlocks = (
  b: StateBooking,
  fresh: FlightOption,
  personLabel: string,
  visaStatus: VisaCheckResult | null,
): readonly SlackBlock[] => [
  section(`*Purchase required* — booking \`${b.bookingId}\``),
  section(
    `👤 ${personLabel}\n${routeLine(fresh)}\n${carrierLine(fresh)}\n${datesLine(b)}\n💵 ${priceLabel(fresh.priceUsd)} · 🧳 ${baggageLabel(fresh.carryOnIncluded, fresh.checkedBagsIncluded)}\n${visaSegment(visaStatus)}\n${sheetsLine(b)}`,
  ),
  section('Please enter card + passport off-system to complete the purchase.'),
  buildCoordinatorActions('purchase', b.bookingId),
];

export const buildOptionGoneBlocks = (
  b: StateBooking,
  personLabel: string,
): readonly SlackBlock[] => [
  section(
    `:warning: *Option no longer available* — booking \`${b.bookingId}\` (👤 ${personLabel}). Re-search required.`,
  ),
];

export const buildEmployeePriceChangedBlocks = (
  b: StateBooking,
  oldUsd: number,
  newUsd: number,
): readonly SlackBlock[] => [
  section(
    `*Price changed at purchase time* for booking \`${b.bookingId}\`: was *${priceLabel(oldUsd)}*, now *${priceLabel(newUsd)}*. Please re-confirm.`,
  ),
];

export const buildEmployeePurchasedBlocks = (
  b: StateBooking,
  fresh: FlightOption | null,
): readonly SlackBlock[] => {
  const detail = fresh
    ? `\n• Route: ${fresh.summary}\n• Carrier: *${fresh.carrier}*\n• Price: *${priceLabel(fresh.priceUsd)}*`
    : '';
  return [
    section(
      `:white_check_mark: *Flight purchased* for booking \`${b.bookingId}\`. Confirmation email on its way.${detail}`,
    ),
  ];
};

export const buildRequestReceiptBlocks = (
  b: StateBooking,
): readonly SlackBlock[] => [
  section(
    `*Self-purchase confirmed* — booking \`${b.bookingId}\` (${b.destination}). Please purchase your ticket and send the receipt (image or text) here when done.`,
  ),
];

export const buildReceiptReminderBlocks = (
  b: StateBooking,
): readonly SlackBlock[] => [
  section(
    `*Reminder:* still waiting for the receipt for booking \`${b.bookingId}\` (${b.destination}).`,
  ),
];

export const buildReceiptTimeoutBlocks = (
  b: StateBooking,
  personLabel: string,
): readonly SlackBlock[] => [
  section(
    `*Receipt timeout* — booking \`${b.bookingId}\` (👤 ${personLabel}) did not send a receipt within 96h. Escalated.`,
  ),
];

export const buildReceiptParsedBlocks = (
  b: StateBooking,
  data: ReceiptData,
  personLabel: string,
): readonly SlackBlock[] => [
  section(
    `*Receipt parsed* for booking \`${b.bookingId}\` (👤 ${personLabel}).\n• Vendor: *${sanitizeText(data.vendor)}*\n• Amount: *$${data.amountUsd.toFixed(2)} ${sanitizeText(data.currency)}*\n• Captured at: ${sanitizeText(data.capturedAt)}\n\nReady for reimbursement processing.`,
  ),
  buildCoordinatorActions('reimbursement', b.bookingId),
];

export const buildReceiptUnparseableBlocks = (
  b: StateBooking,
  personLabel: string,
): readonly SlackBlock[] => [
  section(
    `*Receipt unparseable* — booking \`${b.bookingId}\` (👤 ${personLabel}). Two parse attempts failed; escalated for manual review.`,
  ),
];

export const buildReimbursedBlocks = (
  b: StateBooking,
): readonly SlackBlock[] => [
  section(
    `:white_check_mark: *Reimbursement processed* for booking \`${b.bookingId}\`. Confirmation email on its way.`,
  ),
];

export type PurchaseOutcome =
  | Readonly<{ kind: 'purchased' }>
  | Readonly<{ kind: 'cannot-purchase'; reason: string }>;

export const buildEmployeeNotPurchasedBlocks = (
  b: StateBooking,
  reason: string,
): readonly SlackBlock[] => [
  section(
    `:warning: *Your flight for ${sanitizeText(b.destination)} couldn't be purchased* (booking \`${b.bookingId}\`).\nReason: ${sanitizeText(reason)}. The travel coordinator will follow up — we may re-search options for you.`,
  ),
];

export const buildCoordinatorPurchaseOutcomeBlocks = (
  b: StateBooking,
  outcome: PurchaseOutcome,
): readonly SlackBlock[] => [
  section(
    outcome.kind === 'purchased'
      ? `:white_check_mark: *Marked purchased* — booking \`${b.bookingId}\`. Employee notified.`
      : `:warning: *Marked cannot-purchase* — booking \`${b.bookingId}\`. Reason: ${sanitizeText(outcome.reason)}. Employee notified; booking escalated.`,
  ),
];
