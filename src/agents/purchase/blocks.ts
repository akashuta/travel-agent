import type {
  Booking as StateBooking,
  FlightOption,
  ReceiptData,
} from '../../graph/state.js';
import { buildCoordinatorActions } from '../../integrations/slack-blocks.js';
import { sanitizeText } from '../../utils/sanitize.js';
import { baggageLabel, timeLabel } from '../presentation/flight-detail.js';

type SlackBlock = Readonly<Record<string, unknown>>;

const section = (text: string): SlackBlock => ({
  type: 'section',
  text: { type: 'mrkdwn', text },
});

const priceLabel = (usd: number): string => `$${Math.round(usd)}`;

const sheetsLine = (b: StateBooking): string =>
  `<sheets://bookings/${b.bookingId}|Open booking row>`;

const timeLine = (fresh: FlightOption): string => {
  const label = timeLabel(fresh.departAt, fresh.arriveAt, fresh.departIata, fresh.arriveIata);
  return label ? `\n• Times: ${sanitizeText(label)}` : '';
};

export const buildCoordinatorPurchaseBlocks = (
  b: StateBooking,
  fresh: FlightOption,
): readonly SlackBlock[] => [
  section(
    `*Purchase required* — booking \`${b.bookingId}\` (employee \`${b.employeeId}\`)`,
  ),
  section(
    `• Route: ${sanitizeText(fresh.summary)}\n• Carrier: *${sanitizeText(fresh.carrier)}*${timeLine(fresh)}\n• Price: *${priceLabel(fresh.priceUsd)}*\n• Baggage: ${baggageLabel(fresh.carryOnIncluded, fresh.checkedBagsIncluded)}\n• Dates: ${b.dates.from}${b.dates.return ? ` / return ${b.dates.return}` : ''}\n• ${sheetsLine(b)}`,
  ),
  section(
    'Please enter card + passport off-system to complete the purchase. No card/passport fields are stored in our system.',
  ),
  buildCoordinatorActions('purchase', b.bookingId),
];

export const buildOptionGoneBlocks = (b: StateBooking): readonly SlackBlock[] => [
  section(
    `:warning: *Option no longer available* — booking \`${b.bookingId}\` (employee \`${b.employeeId}\`). Re-search required.`,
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
): readonly SlackBlock[] => [
  section(
    `*Receipt timeout* — booking \`${b.bookingId}\` (employee \`${b.employeeId}\`) did not send a receipt within 96h. Escalated.`,
  ),
];

export const buildReceiptParsedBlocks = (
  b: StateBooking,
  data: ReceiptData,
): readonly SlackBlock[] => [
  section(
    `*Receipt parsed* for booking \`${b.bookingId}\` (employee \`${b.employeeId}\`).\n• Vendor: *${sanitizeText(data.vendor)}*\n• Amount: *$${data.amountUsd.toFixed(2)} ${sanitizeText(data.currency)}*\n• Captured at: ${sanitizeText(data.capturedAt)}\n\nReady for reimbursement processing.`,
  ),
  buildCoordinatorActions('reimbursement', b.bookingId),
];

export const buildReceiptUnparseableBlocks = (
  b: StateBooking,
): readonly SlackBlock[] => [
  section(
    `*Receipt unparseable* — booking \`${b.bookingId}\` (employee \`${b.employeeId}\`). Two parse attempts failed; escalated for manual review.`,
  ),
];

export const buildReimbursedBlocks = (
  b: StateBooking,
): readonly SlackBlock[] => [
  section(
    `:white_check_mark: *Reimbursement processed* for booking \`${b.bookingId}\`. Confirmation email on its way.`,
  ),
];
