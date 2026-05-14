import { vi } from 'vitest';
import type { GmailPort } from '../../src/integrations/ports.js';

export type GmailFake = Readonly<{
  sendConfirmation: ReturnType<typeof vi.fn>;
}> &
  GmailPort;

export const createGmailFake = (): GmailFake => {
  const sendConfirmation = vi.fn(
    async (): Promise<{ messageId: string }> => ({ messageId: 'msg-test' }),
  );
  return Object.freeze({ sendConfirmation });
};
