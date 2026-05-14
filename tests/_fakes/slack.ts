import { vi } from 'vitest';
import type { SlackMessageRef } from '../../src/integrations/slack.js';
import type { SlackPort } from '../../src/integrations/ports.js';

const defaultRef: SlackMessageRef = Object.freeze({ channel: 'C-test', ts: '1234.5' });

export type SlackFake = Readonly<{
  sendEmployeeDm: ReturnType<typeof vi.fn>;
  sendCoordinatorDm: ReturnType<typeof vi.fn>;
  sendEscalation: ReturnType<typeof vi.fn>;
}> &
  SlackPort;

export const createSlackFake = (): SlackFake => {
  const sendEmployeeDm = vi.fn(async (): Promise<SlackMessageRef> => defaultRef);
  const sendCoordinatorDm = vi.fn(async (): Promise<SlackMessageRef> => defaultRef);
  const sendEscalation = vi.fn(async (): Promise<SlackMessageRef> => defaultRef);
  return Object.freeze({
    sendEmployeeDm,
    sendCoordinatorDm,
    sendEscalation,
  });
};
