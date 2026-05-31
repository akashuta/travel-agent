import type { Booking as StateBooking } from '../../graph/state.js';
import type { VisaCheckOutcome } from '../../integrations/sherpa.js';
import { tierOf } from '../../config/visa-disclaimer.js';
import { buildCoordinatorActions } from '../../integrations/slack-blocks.js';
import { sanitizeText } from '../../utils/sanitize.js';
import { visaDetailLines } from '../../services/visa-label.js';

type SlackBlock = Readonly<Record<string, unknown>>;

const section = (text: string): SlackBlock =>
  Object.freeze({
    type: 'section',
    text: { type: 'mrkdwn', text },
  });

const composeText = (
  b: StateBooking,
  outcome: VisaCheckOutcome,
  personLabel: string,
): string => {
  const tier = tierOf(outcome);
  const head = `*Visa required* — booking \`${b.bookingId}\` (👤 ${personLabel})`;
  const tierLine = `• Tier: *${tier}*`;
  const route = `• Passport: *${b.passportCountry}* → *${b.destination}*`;
  const req = `• Requirement: *${sanitizeText(outcome.requirement)}*`;
  const details = visaDetailLines(outcome);
  const confidence = `• Data confidence: ${sanitizeText(outcome.confidence)}`;
  const notes = outcome.notes ? [`• Notes: ${sanitizeText(outcome.notes)}`] : [];
  const source = outcome.sourceUrl ? [`• Source: ${sanitizeText(outcome.sourceUrl)}`] : [];
  return [head, tierLine, route, req, ...details, confidence, ...notes, ...source].join('\n');
};

export const buildCoordinatorVisaBlocks = (
  b: StateBooking,
  outcome: VisaCheckOutcome,
  personLabel: string,
): readonly SlackBlock[] => [
  section(composeText(b, outcome, personLabel)),
  buildCoordinatorActions('visa', b.bookingId),
];
