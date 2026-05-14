import { Annotation, messagesStateReducer } from '@langchain/langgraph';
import type { BaseMessage } from '@langchain/core/messages';

export type BookingStatus =
  | 'Pending'
  | 'PP approval pending'
  | 'Awaiting confirmation'
  | 'Searching'
  | '+1 — manual handling'
  | 'Price flag — awaiting coordinator'
  | 'Visa escalation'
  | 'Awaiting employee'
  | 'Self-purchase — awaiting receipt'
  | 'Self-purchased — awaiting reimbursement'
  | 'Awaiting purchase'
  | 'Declined by employee'
  | 'Purchased'
  | 'Cancelled'
  | 'Escalated';

export type BaggageType = 'carry-on' | 'checked' | 'none';

export type FlightDates = { from: string; to?: string; return?: string };

export type FlightOption = {
  id: string;
  carrier: string;
  priceUsd: number;
  durationMinutes: number;
  segments: number;
  summary: string;
};

export type VisaCheckResult = {
  required: boolean;
  source: 'sherpa' | 'static-mapping' | 'unknown';
  notes: string | null;
};

export type ReceiptData = {
  amountUsd: number;
  currency: string;
  vendor: string;
  capturedAt: string;
};

export type Booking = {
  bookingId: string;
  employeeId: string;
  status: BookingStatus;
  departureCity: string;
  returnCity: string | null;
  departureAirports: readonly string[];
  returnAirports: readonly string[];
  destination: string;
  dates: FlightDates;
  baggageOutbound: BaggageType;
  baggageReturn: BaggageType;
  passportCountry: string;
  travelingWithPlus1: boolean;
  ppApproved: 'yes' | 'no' | 'pending';
  selfPurchase: boolean;
};

const replaceScalar = <T>(current: T | null, next: T | null | undefined): T | null =>
  next === undefined ? current : next;

export const BookingStateAnnotation = Annotation.Root({
  booking: Annotation<Booking | null>({
    reducer: replaceScalar,
    default: () => null,
  }),
  flightOptions: Annotation<readonly FlightOption[]>({
    reducer: (_current, next) => next,
    default: () => [],
  }),
  selectedOption: Annotation<FlightOption | null>({
    reducer: replaceScalar,
    default: () => null,
  }),
  visaStatus: Annotation<VisaCheckResult | null>({
    reducer: replaceScalar,
    default: () => null,
  }),
  escalationReason: Annotation<string | null>({
    reducer: replaceScalar,
    default: () => null,
  }),
  receiptData: Annotation<ReceiptData | null>({
    reducer: replaceScalar,
    default: () => null,
  }),
  messages: Annotation<BaseMessage[]>({
    reducer: messagesStateReducer,
    default: () => [],
  }),
  currentAgent: Annotation<string>({
    reducer: (_current, next) => next,
    default: () => 'orchestrator',
  }),
  retryCount: Annotation<number>({
    reducer: (_current, next) => next,
    default: () => 0,
  }),
  lastUpdated: Annotation<string>({
    reducer: (_current, next) => next,
    default: () => new Date(0).toISOString(),
  }),
});

export type BookingState = typeof BookingStateAnnotation.State;
export type BookingStateUpdate = typeof BookingStateAnnotation.Update;
