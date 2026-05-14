import { sanitizeText } from '../utils/sanitize.js';

export type BookingEmailDetails = Readonly<{
  employeeName: string;
  bookingReference: string;
  carrier: string;
  route: string;
  outboundDeparture: string;
  outboundArrival: string;
  returnDeparture: string | null;
  returnArrival: string | null;
  baggageOutbound: string;
  baggageReturn: string;
  priceLabel: string;
}>;

const escapeHtml = (raw: string): string =>
  raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const safe = (raw: string, maxLen = 200): string => escapeHtml(sanitizeText(raw, maxLen));

const row = (label: string, value: string): string =>
  `<tr><td style="padding:8px 12px;font-weight:600;color:#3b3b3b;width:40%;">${escapeHtml(label)}</td><td style="padding:8px 12px;color:#1a1a1a;">${value}</td></tr>`;

export const renderConfirmationHtml = (d: BookingEmailDetails): string => {
  const name = safe(d.employeeName, 80);
  const reference = safe(d.bookingReference, 64);
  const carrier = safe(d.carrier, 64);
  const route = safe(d.route, 200);
  const outbound = `${safe(d.outboundDeparture, 32)} → ${safe(d.outboundArrival, 32)}`;
  const returnLeg =
    d.returnDeparture && d.returnArrival
      ? `${safe(d.returnDeparture, 32)} → ${safe(d.returnArrival, 32)}`
      : null;
  const baggageOut = safe(d.baggageOutbound, 32);
  const baggageRet = safe(d.baggageReturn, 32);
  const price = safe(d.priceLabel, 32);
  const returnRow = returnLeg ? row('Return', returnLeg) : '';
  return `<!doctype html>
<html><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/></head>
<body style="margin:0;padding:0;background:#f6f7fb;font-family:Helvetica,Arial,sans-serif;color:#1a1a1a;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#f6f7fb;">
<tr><td align="center" style="padding:32px 12px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:560px;background:#ffffff;border-radius:12px;border:1px solid #e5e7eb;">
<tr><td style="padding:24px 24px 8px;">
<h1 style="margin:0 0 4px;font-size:20px;line-height:28px;color:#0f172a;">Your flight is booked</h1>
<p style="margin:0;color:#475569;font-size:14px;">Hi ${name}, here are your trip details.</p>
</td></tr>
<tr><td style="padding:8px 12px 24px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="font-size:14px;border-collapse:collapse;">
${row('Booking reference', `<code style="font-family:monospace;">${reference}</code>`)}
${row('Carrier', carrier)}
${row('Route', route)}
${row('Outbound', outbound)}
${returnRow}
${row('Baggage outbound', baggageOut)}
${row('Baggage return', baggageRet)}
${row('Price', price)}
</table>
</td></tr>
<tr><td style="padding:0 24px 24px;color:#64748b;font-size:12px;line-height:18px;">If anything looks off, reply to this email or reach out to the travel coordinator on Slack.</td></tr>
</table>
</td></tr></table></body></html>`;
};

const CRLF = '\r\n';

const base64url = (raw: string): string =>
  Buffer.from(raw, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

const sanitizeHeader = (raw: string): string => raw.replace(/[\r\n]+/g, ' ').trim();

export const buildMime = (
  fromHeader: string,
  to: string,
  subject: string,
  html: string,
): string => {
  const lines = [
    `From: ${sanitizeHeader(fromHeader)}`,
    `To: ${sanitizeHeader(to)}`,
    `Subject: ${sanitizeHeader(subject)}`,
    'MIME-Version: 1.0',
    'Content-Type: text/html; charset=UTF-8',
    '',
    html,
  ];
  return lines.join(CRLF);
};

export const encodeRaw = (mime: string): string => base64url(mime);
