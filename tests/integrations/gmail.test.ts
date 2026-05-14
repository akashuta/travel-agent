import { describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import { buildGmailClientWithApi, type GmailApi } from '../../src/integrations/gmail.js';
import {
  buildMime,
  encodeRaw,
  renderConfirmationHtml,
  type BookingEmailDetails,
} from '../../src/integrations/gmail-template.js';

const silent = (): pino.Logger =>
  pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

const baseDetails: BookingEmailDetails = {
  employeeName: 'Alice',
  bookingReference: 'PNR-ABC123',
  carrier: 'British Airways',
  route: 'KBP → AYT',
  outboundDeparture: '2026-09-21 06:00',
  outboundArrival: '2026-09-21 09:30',
  returnDeparture: '2026-09-30 18:00',
  returnArrival: '2026-09-30 22:10',
  baggageOutbound: 'carry-on',
  baggageReturn: 'checked',
  priceLabel: '$420.00',
};

describe('gmail template', () => {
  it('renderConfirmationHtml strips script content and escapes user fields', () => {
    const html = renderConfirmationHtml({
      ...baseDetails,
      employeeName: '<script>alert(1)</script>',
      bookingReference: 'PNR & "quoted"',
    });
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('alert(1)');
    expect(html).toContain('PNR &amp; &quot;quoted&quot;');
  });

  it('renderConfirmationHtml omits return row when one-way', () => {
    const html = renderConfirmationHtml({
      ...baseDetails,
      returnDeparture: null,
      returnArrival: null,
    });
    expect(html).not.toContain('Return');
  });

  it('buildMime flattens CRLF in headers to defeat injection', () => {
    const mime = buildMime(
      'sender@x.com',
      'a@b.com\r\nBcc: evil@x.com',
      'Subject',
      '<p>hi</p>',
    );
    expect(mime).not.toMatch(/\r\nBcc:/);
    expect(mime).toContain('To: a@b.com Bcc: evil@x.com');
  });

  it('encodeRaw produces base64url (no +/=)', () => {
    const raw = encodeRaw('hello world??');
    expect(raw).not.toMatch(/[+/=]/);
  });
});

describe('gmail client', () => {
  it('sendConfirmation builds raw body and forwards messageId', async () => {
    const send = vi.fn(
      async (params: { userId: string; requestBody: { raw: string } }) => {
        expect(params.userId).toBe('me');
        const decoded = Buffer.from(
          params.requestBody.raw.replace(/-/g, '+').replace(/_/g, '/'),
          'base64',
        ).toString('utf8');
        expect(decoded).toContain('From: travel@example.com');
        expect(decoded).toContain('Subject: Flight confirmation — KBP → AYT');
        expect(decoded).toContain('Content-Type: text/html');
        return { data: { id: 'msg_42' } };
      },
    );
    const api = {
      users: { messages: { send } },
    } as unknown as GmailApi;
    const client = buildGmailClientWithApi(api, 'travel@example.com', silent());
    const res = await client.sendConfirmation('alice@x.com', baseDetails);
    expect(res.messageId).toBe('msg_42');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('sendConfirmation rethrows on API failure', async () => {
    const send = vi.fn(async () => {
      throw new Error('quota');
    });
    const api = {
      users: { messages: { send } },
    } as unknown as GmailApi;
    const client = buildGmailClientWithApi(api, 'travel@example.com', silent());
    await expect(client.sendConfirmation('a@x.com', baseDetails)).rejects.toThrow(/quota/);
  });
});
