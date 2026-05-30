import { describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import { registerMessageHandler } from '../../src/integrations/slack-events.js';
import type { SlackApp } from '../../src/slack/app.js';

const logger = pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

const capture = () => {
  const calls: unknown[] = [];
  const app = { message: (fn: (a: { event: unknown }) => Promise<void>) => calls.push(fn) } as unknown as SlackApp & {
    message: (fn: (a: { event: unknown }) => Promise<void>) => void;
  };
  const handler = vi.fn(async () => undefined);
  registerMessageHandler(app, handler, logger);
  const fire = (event: unknown) => (calls[0] as (a: { event: unknown }) => Promise<void>)({ event });
  return { handler, fire };
};

describe('parseMessageEvent — file_share + files', () => {
  it('parses an im file_share with files and (optional) empty text', async () => {
    const { handler, fire } = capture();
    await fire({
      user: 'U1', channel: 'D1', ts: '1.1', channel_type: 'im', subtype: 'file_share', text: '',
      files: [{ url_private: 'https://files.slack.com/r.jpg', mimetype: 'image/jpeg', size: 1234 }],
    });
    expect(handler).toHaveBeenCalledTimes(1);
    const ctx = handler.mock.calls[0][0] as { files: readonly { urlPrivate: string; mimeType: string; bytes: number }[]; text: string };
    expect(ctx.files).toEqual([{ urlPrivate: 'https://files.slack.com/r.jpg', mimeType: 'image/jpeg', bytes: 1234 }]);
  });

  it('parses a plain text im with no files', async () => {
    const { handler, fire } = capture();
    await fire({ user: 'U1', channel: 'D1', ts: '2.1', channel_type: 'im', text: 'option 2' });
    expect(handler).toHaveBeenCalledTimes(1);
    const ctx = handler.mock.calls[0][0] as { files: readonly unknown[]; text: string };
    expect(ctx.text).toBe('option 2');
    expect(ctx.files).toEqual([]);
  });

  it('drops bot messages, non-file_share subtypes, empty (no text + no files), and non-im channels', async () => {
    const { handler, fire } = capture();
    await fire({ user: 'U1', channel: 'D1', ts: '3.1', channel_type: 'im', bot_id: 'B1', text: 'x' });
    await fire({ user: 'U1', channel: 'D1', ts: '3.2', channel_type: 'im', subtype: 'message_changed', text: 'x' });
    await fire({ user: 'U1', channel: 'D1', ts: '3.3', channel_type: 'im', text: '' });
    await fire({ user: 'U1', channel: 'C1', ts: '3.4', channel_type: 'channel', text: 'x' });
    expect(handler).not.toHaveBeenCalled();
  });
});
