import { describe, expect, it } from 'vitest';
import { buildSendBlocks } from '../../../src/agents/presentation/blocks.js';
import type {
  BookingState,
  Booking as StateBooking,
  FlightOption,
} from '../../../src/graph/state.js';

const buildOption = (overrides: Partial<FlightOption> = {}): FlightOption => ({
  id: 'opt_1',
  carrier: 'LOT',
  priceUsd: 500,
  durationMinutes: 200,
  segments: 1,
  summary: 'LOT, KBP→LIS, 3h20m, non-stop, $500',
  departAt: '2026-06-10T09:05:00Z',
  arriveAt: '2026-06-10T12:25:00Z',
  departIata: 'KBP',
  arriveIata: 'LIS',
  carryOnIncluded: true,
  checkedBagsIncluded: true,
  ...overrides,
});

const buildBooking = (overrides: Partial<StateBooking> = {}): StateBooking => ({
  bookingId: 'bk_1',
  employeeId: 'U_emp_1',
  status: 'Awaiting employee',
  departureCity: 'Kyiv',
  returnCity: null,
  departureAirports: ['KBP'],
  returnAirports: [],
  destination: 'Lisbon',
  dates: { from: '2026-06-10' },
  baggageOutbound: 'checked',
  baggageReturn: 'checked',
  passportCountry: 'UA',
  travelingWithPlus1: false,
  ppApproved: 'yes',
  selfPurchase: false,
  ...overrides,
});

const buildState = (
  booking: StateBooking,
  options: readonly FlightOption[],
): BookingState => ({
  booking,
  flightOptions: options,
  selectedOption: null,
  visaStatus: null,
  escalationReason: null,
  receiptData: null,
  recommendation: 'Pick option 1.',
  presentationSentAt: null,
  reConfirmCycleCount: 0,
  messages: [],
  currentAgent: 'presentation.send',
  retryCount: 0,
  lastUpdated: '1970-01-01T00:00:00.000Z',
});

const renderedText = (blocks: readonly Record<string, unknown>[]): string =>
  blocks
    .map((b) => {
      const t = (b as { text?: { text?: string } }).text;
      return t?.text ?? '';
    })
    .join('\n');

describe('employee options card — times + baggage', () => {
  it('renders a HH:MM → HH:MM time line with IATA codes', () => {
    const b = buildBooking();
    const blocks = buildSendBlocks(b, buildState(b, [buildOption()]));
    const text = renderedText(blocks);
    expect(text).toContain('09:05');
    expect(text).toContain('12:25');
    expect(text).toContain('KBP');
    expect(text).toContain('LIS');
    expect(text).toContain('→');
  });

  it('renders "Checked bag" when checked bags are included (not "see itinerary")', () => {
    const b = buildBooking();
    const blocks = buildSendBlocks(
      b,
      buildState(b, [buildOption({ checkedBagsIncluded: true, carryOnIncluded: true })]),
    );
    const text = renderedText(blocks);
    expect(text).toContain('Checked bag');
    expect(text).not.toContain('see itinerary');
  });

  it('renders "Carry-on" when only carry-on is included', () => {
    const b = buildBooking();
    const blocks = buildSendBlocks(
      b,
      buildState(b, [buildOption({ checkedBagsIncluded: false, carryOnIncluded: true })]),
    );
    expect(renderedText(blocks)).toContain('Carry-on');
  });

  it('renders "No checked baggage" when neither flag is set', () => {
    const b = buildBooking();
    const blocks = buildSendBlocks(
      b,
      buildState(b, [buildOption({ checkedBagsIncluded: false, carryOnIncluded: false })]),
    );
    expect(renderedText(blocks)).toContain('No checked baggage');
  });
});
