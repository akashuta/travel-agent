import type {
  BookingState,
  Booking as StateBooking,
  FlightOption,
} from '../../graph/state.js';
import {
  buildLuggageToggle,
  buildOptionsBlocks,
  type FlightOptionBlock,
  type SlackBlock,
} from '../../integrations/slack-blocks.js';
import { sanitizeText } from '../../utils/sanitize.js';
import { airportLabel } from '../../services/airport-label.js';
import { baggageLabel, timesOnly } from './flight-detail.js';

const formatPrice = (usd: number): string => `$${Math.round(usd)}`;

const mrkdwnSection = (text: string): SlackBlock => ({
  type: 'section',
  text: { type: 'mrkdwn', text },
});

const airportLine = (option: FlightOption): string => {
  const from = option.departIata ? airportLabel(option.departIata) : sanitizeText(option.summary);
  const to = option.arriveIata ? airportLabel(option.arriveIata) : '';
  return to ? `${from} → ${to}` : from;
};

const visaNote = (state: BookingState): string | null => {
  const v = state.visaStatus;
  if (!v?.status) return null;
  if (v.status === 'e_visa') return `e-visa required${v.notes ? ` — ${v.notes}` : ''}`;
  if (v.status === 'visa_on_arrival') {
    return `visa on arrival${v.notes ? ` — ${v.notes}` : ''}`;
  }
  return null;
};

const toOptionBlock = (
  option: FlightOption,
  index: number,
  visa: string | null,
): FlightOptionBlock => ({
  index,
  carrier: sanitizeText(option.carrier),
  flightNumber: option.flightNumber ? sanitizeText(option.flightNumber, 16) : null,
  airportLine: airportLine(option),
  durationLabel: `${Math.floor(option.durationMinutes / 60)}h${(option.durationMinutes % 60).toString().padStart(2, '0')}m`,
  priceLabel: formatPrice(option.priceUsd),
  stopsLabel: option.segments <= 1 ? 'non-stop' : `${option.segments - 1} stop(s)`,
  baggageLabel: baggageLabel(option.carryOnIncluded, option.checkedBagsIncluded),
  timeLabel: timesOnly(option.departAt, option.arriveAt),
  visaNote: visa,
  operatingCarrierNote: null,
});

const warningBlock = (text: string): SlackBlock => ({
  type: 'section',
  text: { type: 'mrkdwn', text: `:warning: ${text}` },
});

export const buildSendBlocks = (
  b: StateBooking,
  state: BookingState,
): readonly SlackBlock[] => {
  const visa = visaNote(state);
  const recommendation = state.recommendation ?? '';
  const optionBlocks = state.flightOptions.map((o, i) => toOptionBlock(o, i, visa));
  const base = buildOptionsBlocks(b.bookingId, recommendation, optionBlocks);
  const toggle = buildLuggageToggle(b.bookingId, b.baggageOutbound === 'checked');
  const differentReturn =
    b.returnCity !== null && b.returnCity !== b.departureCity
      ? [warningBlock(`Return city differs from origin: *${b.returnCity}*`)]
      : [];
  return [...differentReturn, ...base, toggle];
};

export const buildReminderBlocks = (b: StateBooking): readonly SlackBlock[] => [
  mrkdwnSection(
    `*Reminder:* please pick a flight option for booking \`${b.bookingId}\` (${b.destination}).`,
  ),
];

export const buildCoordinatorTimeoutBlocks = (
  b: StateBooking,
  personLabel: string,
): readonly SlackBlock[] => [
  {
    type: 'section',
    text: {
      type: 'mrkdwn',
      text: `*Presentation timeout* — booking \`${b.bookingId}\` (👤 ${personLabel}) did not pick a flight within 48h. Escalated.`,
    },
  },
];

export const buildDeclineBlocks = (
  b: StateBooking,
  quotedReply: string,
  personLabel: string,
): readonly SlackBlock[] => [
  {
    type: 'section',
    text: {
      type: 'mrkdwn',
      text: `*Employee declined trip* — booking \`${b.bookingId}\` (👤 ${personLabel}).\n> ${quotedReply}`,
    },
  },
];

export const buildNoneBlocks = (
  b: StateBooking,
  freeText: string,
  personLabel: string,
): readonly SlackBlock[] => [
  {
    type: 'section',
    text: {
      type: 'mrkdwn',
      text: `*Employee rejected all options* — booking \`${b.bookingId}\` (👤 ${personLabel}).\n> ${freeText}`,
    },
  },
];

export const buildParseFailBlocks = (
  b: StateBooking,
  personLabel: string,
): readonly SlackBlock[] => [
  {
    type: 'section',
    text: {
      type: 'mrkdwn',
      text: `*Option choice unparseable* — booking \`${b.bookingId}\` (👤 ${personLabel}). Two parse attempts failed; escalated.`,
    },
  },
];

export const buildPriceUnstableBlocks = (
  b: StateBooking,
  personLabel: string,
): readonly SlackBlock[] => [
  {
    type: 'section',
    text: {
      type: 'mrkdwn',
      text: `*Price unstable* — booking \`${b.bookingId}\` (👤 ${personLabel}). Escalated after 2 re-confirmations.`,
    },
  },
];

export const buildPriceDeltaBlocks = (
  b: StateBooking,
  oldUsd: number,
  newUsd: number,
): readonly SlackBlock[] => [
  {
    type: 'section',
    text: {
      type: 'mrkdwn',
      text: `*Price changed* for booking \`${b.bookingId}\`: was *$${Math.round(oldUsd)}*, now *$${Math.round(newUsd)}*. Still OK? Reply to confirm.`,
    },
  },
];

export const buildOptionUnavailableBlocks = (
  b: StateBooking,
  state: BookingState,
): readonly SlackBlock[] => [
  {
    type: 'section',
    text: {
      type: 'mrkdwn',
      text: `:warning: Your selected option is no longer available for booking \`${b.bookingId}\`. Please pick another from the list.`,
    },
  },
  ...buildSendBlocks(b, state),
];

export const buildSelfBookAckBlocks = (b: StateBooking): readonly SlackBlock[] => [
  mrkdwnSection(`OK, please send the receipt when done for booking \`${b.bookingId}\`.`),
];

export const buildOptionPickedAckBlocks = (
  b: StateBooking,
  chosen: FlightOption,
): readonly SlackBlock[] => [
  mrkdwnSection(
    `:white_check_mark: *Selected:* ${sanitizeText(chosen.carrier)} — ${sanitizeText(chosen.summary)} · *${formatPrice(chosen.priceUsd)}* (booking \`${b.bookingId}\`).\nSent to the travel coordinator for approval — we'll let you know once it's purchased, or if it can't be.`,
  ),
];

export const buildEmployeeCancelledBlocks = (
  b: StateBooking,
  reason: string,
): readonly SlackBlock[] => [
  mrkdwnSection(
    `*Booking cancelled* — \`${b.bookingId}\` (${sanitizeText(b.destination)}).\nReason: ${sanitizeText(reason)}. The travel coordinator will follow up if anything changes.`,
  ),
];
