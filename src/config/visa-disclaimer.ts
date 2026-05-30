import type { VisaCheckOutcome } from '../integrations/sherpa.js';

/**
 * Bilingual visa-info disclaimer footer.
 *
 * PENDING HR/legal sign-off. Treat as placeholder copy until then;
 * the supervised pilot must not ship without an approved revision.
 */
export const VISA_DISCLAIMER_EN =
  'Visa info is preliminary — the travel coordinator has the final word before you book.';
export const VISA_DISCLAIMER_RU =
  'Визовая информация ориентировочная — окончательное подтверждение у координатора.';

export type VisaTier = 'T1' | 'T2' | 'T3';

type TierInput = Pick<VisaCheckOutcome, 'requirement' | 'confidence'>;

export const tierOf = (outcome: TierInput): VisaTier => {
  if (outcome.confidence === 'unknown') return 'T3';
  if (outcome.requirement === 'visa_required' || outcome.requirement === 'no_entry') return 'T3';
  if (outcome.confidence === 'human-verified') return 'T1';
  return 'T2';
};

export const needsDisclaimer = (
  outcome: Pick<VisaCheckOutcome, 'confidence'>,
): boolean => outcome.confidence !== 'human-verified';

export const disclaimerLine = (): string =>
  `${VISA_DISCLAIMER_EN}\n${VISA_DISCLAIMER_RU}`;
