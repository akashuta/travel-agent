import type { Booking as DbBooking } from '../db/schema.js';
import { sanitizeText, sanitizeReason } from '../utils/sanitize.js';

export const ESCALATION_EDIT_CALLBACK = 'escalation_edit_modal';
const ACTION = 'val';
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const BAGGAGE = ['none', 'carry-on', 'checked'] as const;

type View = Readonly<Record<string, unknown>>;

const plainText = (text: string) => ({ type: 'plain_text', text: sanitizeText(text, 150) || ' ' });

const textInput = (blockId: string, label: string, initial: string): View => ({
  type: 'input',
  block_id: blockId,
  optional: true,
  label: plainText(label),
  element: {
    type: 'plain_text_input',
    action_id: ACTION,
    ...(initial ? { initial_value: sanitizeText(initial, 150) } : {}),
  },
});

const dateInput = (blockId: string, label: string, initial: string | null): View => ({
  type: 'input',
  block_id: blockId,
  optional: true,
  label: plainText(label),
  element: {
    type: 'datepicker',
    action_id: ACTION,
    ...(initial && ISO_DATE.test(initial) ? { initial_date: initial } : {}),
  },
});

const baggageSelect = (initial: string): View => {
  const current = (BAGGAGE as readonly string[]).includes(initial) ? initial : 'none';
  const option = (v: string) => ({ text: plainText(v), value: v });
  return {
    type: 'input',
    block_id: 'baggageOutbound',
    optional: true,
    label: plainText('Baggage outbound'),
    element: {
      type: 'static_select',
      action_id: ACTION,
      initial_option: option(current),
      options: BAGGAGE.map(option),
    },
  };
};

export const buildEscalationEditView = (booking: DbBooking): View => ({
  type: 'modal',
  callback_id: ESCALATION_EDIT_CALLBACK,
  private_metadata: booking.bookingId,
  title: plainText('Edit & resume'),
  submit: plainText('Proceed'),
  close: plainText('Cancel'),
  blocks: [
    textInput('departureCity', 'Departure city', booking.departureCity),
    textInput('destination', 'Destination', booking.destination),
    dateInput('dateFrom', 'Departure date', booking.dates.from),
    dateInput('returnDate', 'Return date', booking.dates.return ?? null),
    baggageSelect(booking.baggageOutbound),
  ],
});

export type EscalationEditFields = Readonly<{
  departureCity?: string;
  destination?: string;
  dateFrom?: string;
  returnDate?: string;
  baggageOutbound?: string;
}>;

export type EscalationEdit = Readonly<{ bookingId: string; fields: EscalationEditFields }>;

type ViewState = Readonly<{
  private_metadata?: string;
  state?: { values?: Record<string, Record<string, { value?: string; selected_date?: string; selected_option?: { value?: string } }>> };
}>;

const cell = (view: ViewState, block: string) => view.state?.values?.[block]?.[ACTION];

const text = (view: ViewState, block: string): string | undefined => {
  const v = cell(view, block)?.value?.trim();
  return v && v.length > 0 ? v : undefined;
};

const date = (view: ViewState, block: string): string | undefined => {
  const v = cell(view, block)?.selected_date;
  return v && ISO_DATE.test(v) ? v : undefined;
};

export const parseEscalationEditView = (view: ViewState): EscalationEdit => {
  const baggage = cell(view, 'baggageOutbound')?.selected_option?.value;
  return {
    bookingId: view.private_metadata ?? '',
    fields: {
      ...(text(view, 'departureCity') ? { departureCity: text(view, 'departureCity') } : {}),
      ...(text(view, 'destination') ? { destination: text(view, 'destination') } : {}),
      ...(date(view, 'dateFrom') ? { dateFrom: date(view, 'dateFrom') } : {}),
      ...(date(view, 'returnDate') ? { returnDate: date(view, 'returnDate') } : {}),
      ...(baggage && (BAGGAGE as readonly string[]).includes(baggage) ? { baggageOutbound: baggage } : {}),
    },
  };
};

export const CANNOT_PURCHASE_CALLBACK = 'cannot_purchase_modal';
const DEFAULT_CANNOT_PURCHASE_REASON = 'coordinator could not complete purchase';

export const buildCannotPurchaseView = (bookingId: string): View => ({
  type: 'modal',
  callback_id: CANNOT_PURCHASE_CALLBACK,
  private_metadata: bookingId,
  title: plainText('Cannot purchase'),
  submit: plainText('Record'),
  close: plainText('Cancel'),
  blocks: [textInput('reason', 'Reason (optional)', '')],
});

export type CannotPurchase = Readonly<{ bookingId: string; reason: string }>;

export const parseCannotPurchaseView = (view: ViewState): CannotPurchase => {
  const typed = text(view, 'reason');
  return {
    bookingId: view.private_metadata ?? '',
    reason: typed ? sanitizeReason(typed) : DEFAULT_CANNOT_PURCHASE_REASON,
  };
};
