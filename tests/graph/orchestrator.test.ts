import { describe, expect, it } from 'vitest';
import { route, ORCHESTRATOR_ROUTING } from '../../src/graph/orchestrator.js';
import type { Booking, BookingState, BookingStatus } from '../../src/graph/state.js';

const stubBooking = (status: BookingStatus): Booking => ({
  bookingId: 'b1',
  employeeId: 'e1',
  status,
  departureCity: 'Kyiv',
  returnCity: null,
  departureAirports: [],
  returnAirports: [],
  destination: 'Lisbon',
  dates: { from: '2026-06-01' },
  baggageOutbound: 'carry-on',
  baggageReturn: 'carry-on',
  passportCountry: 'UA',
  travelingWithPlus1: false,
  ppApproved: 'yes',
  selfPurchase: false,
});

const stubState = (status: BookingStatus): BookingState => ({
  booking: stubBooking(status),
  flightOptions: [],
  selectedOption: null,
  visaStatus: null,
  escalationReason: null,
  receiptData: null,
  messages: [],
  currentAgent: 'orchestrator',
  retryCount: 0,
  lastUpdated: '1970-01-01T00:00:00.000Z',
});

describe('orchestrator route()', () => {
  it.each(Object.entries(ORCHESTRATOR_ROUTING))(
    'routes %s to %s',
    (status, expectedNode) => {
      expect(route(stubState(status as BookingStatus))).toBe(expectedNode);
    },
  );

  it('throws when booking is missing', () => {
    expect(() => route({ ...stubState('Pending'), booking: null })).toThrow(
      /no booking/i,
    );
  });

  it('throws on unknown status', () => {
    const state = stubState('Pending');
    const bad: BookingState = {
      ...state,
      booking: state.booking ? { ...state.booking, status: 'Bogus' as BookingStatus } : null,
    };
    expect(() => route(bad)).toThrow(/unknown status/i);
  });
});
