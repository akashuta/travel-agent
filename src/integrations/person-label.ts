import { sanitizeText } from '../utils/sanitize.js';
import type { SlackPort, UserProfile } from './ports.js';

export const personLabel = (slackId: string, profile: UserProfile | null): string => {
  const realName = profile?.realName ? sanitizeText(profile.realName, 200) : null;
  if (!realName) return `\`<@${slackId}>\``;
  const title = profile?.title ? sanitizeText(profile.title, 200) : null;
  return title ? `*${realName}* — ${title}` : `*${realName}*`;
};

export const fetchPersonLabel = async (
  slack: Pick<SlackPort, 'getUserProfile'>,
  slackId: string,
): Promise<string> => {
  const profile = await slack.getUserProfile(slackId).catch(() => null);
  return personLabel(slackId, profile);
};
