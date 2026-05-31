import { vi } from 'vitest';
import type { SlackMessageRef } from '../../src/integrations/slack.js';
import type { SlackPort, UserProfile } from '../../src/integrations/ports.js';

const defaultRef: SlackMessageRef = Object.freeze({ channel: 'C-test', ts: '1234.5' });

const emptyProfile: UserProfile = Object.freeze({
  realName: null,
  displayName: null,
  title: null,
});

export type SlackFake = Readonly<{
  getUserProfile: ReturnType<typeof vi.fn>;
  sendEmployeeDm: ReturnType<typeof vi.fn>;
  sendCoordinatorDm: ReturnType<typeof vi.fn>;
  sendEscalation: ReturnType<typeof vi.fn>;
}> &
  SlackPort;

export const createSlackFake = (): SlackFake => {
  const getUserProfile = vi.fn(async (): Promise<UserProfile> => emptyProfile);
  const sendEmployeeDm = vi.fn(async (): Promise<SlackMessageRef> => defaultRef);
  const sendCoordinatorDm = vi.fn(async (): Promise<SlackMessageRef> => defaultRef);
  const sendEscalation = vi.fn(async (): Promise<SlackMessageRef> => defaultRef);
  return Object.freeze({
    getUserProfile,
    sendEmployeeDm,
    sendCoordinatorDm,
    sendEscalation,
  });
};
