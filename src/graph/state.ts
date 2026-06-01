import { Annotation, messagesStateReducer } from '@langchain/langgraph';
import type { BaseMessage } from '@langchain/core/messages';
import type { BookingStatus } from '../services/state-machine.js';

export type { BookingStatus };

export type BaggageType = 'carry-on' | 'checked' | 'none';

export type FlightDates = { from: string; to?: string; return?: string };

export type FlightOption = {
  id: string;
  carrier: string;
  flightNumber?: string;
  priceUsd: number;
  durationMinutes: number;
  segments: number;
  summary: string;
  departAt: string | null;
  arriveAt: string | null;
  departIata: string | null;
  arriveIata: string | null;
  carryOnIncluded: boolean;
  checkedBagsIncluded: boolean;
};

export type VisaStatus = 'no_visa' | 'e_visa' | 'visa_on_arrival' | 'full_visa' | 'unknown';

export type VisaCheckResult = {
  required: boolean;
  source: 'sqlite' | 'unknown';
  notes: string | null;
  status?: VisaStatus;
  maxStayDays?: number | null;
  passportValidityMonths?: number | null;
  returnTicketRequired?: boolean;
  onwardTravelRequired?: boolean;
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

export const replaceScalar = <T>(current: T | null, next: T | null | undefined): T | null =>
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
  recommendation: Annotation<string | null>({
    reducer: replaceScalar,
    default: () => null,
  }),
  presentationSentAt: Annotation<string | null>({
    reducer: replaceScalar,
    default: () => null,
  }),
  reConfirmCycleCount: Annotation<number>({
    reducer: (_c, n) => n,
    default: () => 0,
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

export const initialBookingState = (booking: Booking | null): BookingState => ({
  booking,
  flightOptions: [],
  selectedOption: null,
  visaStatus: null,
  escalationReason: null,
  receiptData: null,
  recommendation: null,
  presentationSentAt: null,
  reConfirmCycleCount: 0,
  messages: [],
  currentAgent: 'orchestrator',
  retryCount: 0,
  lastUpdated: new Date(0).toISOString(),
});
