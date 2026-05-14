import type {
  Booking as StateBooking,
  FlightOption,
  ReceiptData,
} from '../../graph/state.js';
import type { BookingEmailDetails } from '../../integrations/gmail-template.js';
import type { PurchaseDeps } from './index.js';

export const buildPurchasedEmailDetails = (
  b: StateBooking,
  selected: FlightOption,
): BookingEmailDetails => ({
  employeeName: b.employeeId,
  bookingReference: b.bookingId,
  carrier: selected.carrier,
  route: selected.summary,
  outboundDeparture: b.dates.from,
  outboundArrival: b.dates.to ?? b.dates.from,
  returnDeparture: b.dates.return ?? null,
  returnArrival: b.dates.return ?? null,
  baggageOutbound: b.baggageOutbound,
  baggageReturn: b.baggageReturn,
  priceLabel: `$${Math.round(selected.priceUsd)}`,
});

export const buildReimbursementEmailDetails = (
  b: StateBooking,
  selected: FlightOption | null,
  receipt: ReceiptData | null,
): BookingEmailDetails => ({
  employeeName: b.employeeId,
  bookingReference: b.bookingId,
  carrier: selected?.carrier ?? receipt?.vendor ?? 'self-purchased',
  route: selected?.summary ?? `${b.departureCity} → ${b.destination}`,
  outboundDeparture: b.dates.from,
  outboundArrival: b.dates.to ?? b.dates.from,
  returnDeparture: b.dates.return ?? null,
  returnArrival: b.dates.return ?? null,
  baggageOutbound: b.baggageOutbound,
  baggageReturn: b.baggageReturn,
  priceLabel: receipt
    ? `$${receipt.amountUsd.toFixed(2)} ${receipt.currency}`
    : selected
      ? `$${Math.round(selected.priceUsd)}`
      : 'see receipt',
});

const gmailFailedBlocks = (
  bookingId: string,
  variant: 'purchase' | 'reimbursement',
): readonly Readonly<Record<string, unknown>>[] => [
  {
    type: 'section',
    text: {
      type: 'mrkdwn',
      text: `:warning: Gmail confirmation failed for booking \`${bookingId}\`${variant === 'reimbursement' ? ' (reimbursement)' : ''}. Booking is *Purchased* — please email the employee manually.`,
    },
  },
];

export const sendConfirmationEmailSafe = async (
  deps: PurchaseDeps,
  bookingId: string,
  to: string,
  details: BookingEmailDetails,
  variant: 'purchase' | 'reimbursement',
): Promise<void> => {
  try {
    await deps.gmail.sendConfirmation(to, details);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    deps.logger.error(
      { event: 'purchase.gmail.failed', bookingId, variant, err: msg },
      'gmail confirmation send failed; Purchased remains',
    );
    await deps.slack.sendCoordinatorDm(
      gmailFailedBlocks(bookingId, variant),
      `Gmail failed for booking ${bookingId}`,
    );
  }
};
