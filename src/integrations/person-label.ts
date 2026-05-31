import { sanitizeText } from '../utils/sanitize.js';
import type { UserProfile } from './ports.js';

export const personLabel = (slackId: string, profile: UserProfile | null): string => {
  const realName = profile?.realName ? sanitizeText(profile.realName, 200) : null;
  if (!realName) return `\`<@${slackId}>\``;
  const title = profile?.title ? sanitizeText(profile.title, 200) : null;
  return title ? `*${realName}* — ${title}` : `*${realName}*`;
};
