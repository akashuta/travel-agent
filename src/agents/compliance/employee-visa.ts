import type { Booking as StateBooking } from '../../graph/state.js';
import type { VisaCheckOutcome } from '../../integrations/sherpa.js';
import { disclaimerLine, needsDisclaimer } from '../../config/visa-disclaimer.js';
import { visaDetailLines } from '../../services/visa-label.js';
import { sanitizeText } from '../../utils/sanitize.js';

type SlackBlock = Readonly<Record<string, unknown>>;

const section = (text: string): SlackBlock =>
  Object.freeze({
    type: 'section',
    text: { type: 'mrkdwn', text },
  });

const bodyLines = (b: StateBooking, outcome: VisaCheckOutcome): string => {
  const base = [
    `*Visa info* — booking \`${b.bookingId}\` to *${b.destination}*`,
    `• Requirement: *${outcome.requirement}*`,
  ];
  const details = visaDetailLines(outcome);
  const notes = outcome.notes ? [`• Notes: ${sanitizeText(outcome.notes)}`] : [];
  const source = outcome.sourceUrl ? [`• Source: ${sanitizeText(outcome.sourceUrl)}`] : [];
  return [...base, ...details, ...notes, ...source].join('\n');
};

export const buildEmployeeVisaBlocks = (
  b: StateBooking,
  outcome: VisaCheckOutcome,
): readonly SlackBlock[] => {
  const body = section(bodyLines(b, outcome));
  const footer = needsDisclaimer(outcome) ? [section(`_${disclaimerLine()}_`)] : [];
  return [body, ...footer];
};
