import { describe, expect, it } from 'vitest';
import { buildSendBlocks } from '../../../src/agents/presentation/blocks.js';
import { SLACK_ACTIONS } from '../../../src/integrations/slack-action-ids.js';
import type {
  BookingState,
  Booking as StateBooking,
  FlightOption,
} from '../../../src/graph/state.js';

type ActionsBlock = Readonly<{
  type: string;
  elements: ReadonlyArray<{ action_id: string; value?: string; style?: string }>;
}>;

const actionsBlocks = (blocks: readonly Record<string, unknown>[]): ActionsBlock[] =>
  blocks.filter((b) => (b as { type?: string }).type === 'actions') as ActionsBlock[];

const luggageRow = (blocks: readonly Record<string, unknown>[]): ActionsBlock | undefined =>
  actionsBlocks(blocks).find((b) =>
    b.elements.some((e) => e.action_id === SLACK_ACTIONS.bagWith || e.action_id === SLACK_ACTIONS.bagWithout),
  );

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

  it('renders each option across separate lines, not one collapsed line', () => {
    const b = buildBooking();
    const blocks = buildSendBlocks(b, buildState(b, [buildOption()]));
    const optionText = blocks
      .map((bl) => (bl as { text?: { text?: string } }).text?.text ?? '')
      .find((t) => t.includes('*Option 1 — LOT*'));
    expect(optionText).toBeDefined();
    expect(optionText).toContain('\n✈');
    expect(optionText).toContain('\n🕑');
    expect(optionText).toContain('\n💵');
  });

  it('renders a city + country airport line and drops the redundant Route line', () => {
    const b = buildBooking();
    const blocks = buildSendBlocks(b, buildState(b, [buildOption()]));
    const text = renderedText(blocks);
    expect(text).toContain('Kyiv, Ukraine (KBP)');
    expect(text).toContain('Lisbon, Portugal (LIS)');
    expect(text).not.toContain('Route:');
  });

  it('headers each option with "Option N — <carrier>"', () => {
    const b = buildBooking();
    const blocks = buildSendBlocks(b, buildState(b, [buildOption()]));
    expect(renderedText(blocks)).toContain('*Option 1 — LOT*');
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

describe('employee options card — luggage toggle', () => {
  it('renders a With/Without luggage button pair carrying the bookingId', () => {
    const b = buildBooking();
    const row = luggageRow(buildSendBlocks(b, buildState(b, [buildOption()])));
    expect(row).toBeDefined();
    const ids = row?.elements.map((e) => e.action_id) ?? [];
    expect(ids).toContain(SLACK_ACTIONS.bagWith);
    expect(ids).toContain(SLACK_ACTIONS.bagWithout);
    expect(row?.elements.every((e) => e.value === b.bookingId)).toBe(true);
  });

  it('styles "With luggage" primary when baggageOutbound is checked', () => {
    const b = buildBooking({ baggageOutbound: 'checked', baggageReturn: 'checked' });
    const row = luggageRow(buildSendBlocks(b, buildState(b, [buildOption()])));
    const withBtn = row?.elements.find((e) => e.action_id === SLACK_ACTIONS.bagWith);
    const withoutBtn = row?.elements.find((e) => e.action_id === SLACK_ACTIONS.bagWithout);
    expect(withBtn?.style).toBe('primary');
    expect(withoutBtn?.style).toBeUndefined();
  });

  it('styles "Without luggage" primary when baggageOutbound is not checked', () => {
    const b = buildBooking({ baggageOutbound: 'carry-on', baggageReturn: 'carry-on' });
    const row = luggageRow(buildSendBlocks(b, buildState(b, [buildOption()])));
    const withBtn = row?.elements.find((e) => e.action_id === SLACK_ACTIONS.bagWith);
    const withoutBtn = row?.elements.find((e) => e.action_id === SLACK_ACTIONS.bagWithout);
    expect(withoutBtn?.style).toBe('primary');
    expect(withBtn?.style).toBeUndefined();
  });
});
