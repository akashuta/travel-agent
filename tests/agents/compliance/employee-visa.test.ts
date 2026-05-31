import { describe, expect, it } from 'vitest';
import { buildEmployeeVisaBlocks } from '../../../src/agents/compliance/employee-visa.js';
import {
  VISA_DISCLAIMER_EN,
  VISA_DISCLAIMER_RU,
} from '../../../src/config/visa-disclaimer.js';
import type { Booking as StateBooking } from '../../../src/graph/state.js';
import type { VisaCheckOutcome } from '../../../src/integrations/sherpa.js';

const buildBooking = (overrides: Partial<StateBooking> = {}): StateBooking => ({
  bookingId: 'b123',
  employeeId: 'U_emp',
  status: 'Awaiting employee',
  departureCity: 'Kyiv',
  returnCity: null,
  departureAirports: ['KBP'],
  returnAirports: [],
  destination: 'Lisbon',
  dates: { from: '2026-06-01', return: '2026-06-10' },
  baggageOutbound: 'carry-on',
  baggageReturn: 'none',
  passportCountry: 'UA',
  travelingWithPlus1: false,
  ppApproved: 'yes',
  selfPurchase: false,
  ...overrides,
});

const buildOutcome = (overrides: Partial<VisaCheckOutcome> = {}): VisaCheckOutcome =>
  Object.freeze({
    requirement: 'visa_free',
    notes: null,
    source: 'wikipedia',
    sourceUrl: null,
    confidence: 'auto',
    maxStayDays: null,
    passportValidityMonths: null,
    returnTicketRequired: false,
    onwardTravelRequired: false,
    ...overrides,
  });

const flattenText = (blocks: readonly Readonly<Record<string, unknown>>[]): string =>
  blocks
    .map((b) => {
      const t = (b as { text?: { text?: string } }).text;
      return t?.text ?? '';
    })
    .join('\n');

describe('buildEmployeeVisaBlocks — headline + body', () => {
  it('returns at least one block with booking id and destination in headline', () => {
    const blocks = buildEmployeeVisaBlocks(buildBooking(), buildOutcome({ confidence: 'human-verified' }));
    expect(blocks.length).toBeGreaterThan(0);
    const all = flattenText(blocks);
    expect(all).toContain('b123');
    expect(all).toContain('Lisbon');
  });

  it('omits Notes line when notes is null', () => {
    const blocks = buildEmployeeVisaBlocks(
      buildBooking(),
      buildOutcome({ confidence: 'human-verified', notes: null }),
    );
    expect(flattenText(blocks)).not.toContain('Notes:');
  });

  it('omits Source line when sourceUrl is null', () => {
    const blocks = buildEmployeeVisaBlocks(
      buildBooking(),
      buildOutcome({ confidence: 'human-verified', sourceUrl: null }),
    );
    expect(flattenText(blocks)).not.toContain('Source:');
  });

  it('sanitizes external notes/source before rendering (no raw HTML)', () => {
    const blocks = buildEmployeeVisaBlocks(
      buildBooking(),
      buildOutcome({
        confidence: 'human-verified',
        notes: '<script>alert(1)</script>safe note',
        sourceUrl: 'https://e.com/<b>x</b>',
      }),
    );
    const all = flattenText(blocks);
    expect(all).not.toContain('<script>');
    expect(all).not.toContain('<b>');
    expect(all).toContain('safe note');
  });

  it('renders max-stay and return-ticket detail lines when present', () => {
    const blocks = buildEmployeeVisaBlocks(
      buildBooking(),
      buildOutcome({ confidence: 'human-verified', maxStayDays: 90, returnTicketRequired: true }),
    );
    const all = flattenText(blocks);
    expect(all).toContain('Max stay: 90 days');
    expect(all).toContain('Return/onward ticket required');
  });

  it('includes Notes and Source lines when present', () => {
    const blocks = buildEmployeeVisaBlocks(
      buildBooking(),
      buildOutcome({
        confidence: 'human-verified',
        notes: 'biometric required',
        sourceUrl: 'https://example.com/visa',
      }),
    );
    const all = flattenText(blocks);
    expect(all).toContain('biometric required');
    expect(all).toContain('https://example.com/visa');
  });
});

describe('buildEmployeeVisaBlocks — T1 (human-verified)', () => {
  it('visa_free → no disclaimer footer', () => {
    const blocks = buildEmployeeVisaBlocks(
      buildBooking(),
      buildOutcome({ requirement: 'visa_free', confidence: 'human-verified' }),
    );
    const all = flattenText(blocks);
    expect(all).not.toContain(VISA_DISCLAIMER_EN);
    expect(all).not.toContain(VISA_DISCLAIMER_RU);
  });

  it('with transit-mentioned notes → still no disclaimer; notes present', () => {
    const blocks = buildEmployeeVisaBlocks(
      buildBooking(),
      buildOutcome({
        requirement: 'visa_on_arrival',
        confidence: 'human-verified',
        notes: 'VoA $50 — transit visa required in TR',
      }),
    );
    const all = flattenText(blocks);
    expect(all).not.toContain(VISA_DISCLAIMER_EN);
    expect(all).toContain('transit visa required in TR');
  });
});

describe('buildEmployeeVisaBlocks — T2 (auto)', () => {
  it('e_visa → disclaimer footer (EN + RU) present', () => {
    const blocks = buildEmployeeVisaBlocks(
      buildBooking(),
      buildOutcome({
        requirement: 'e_visa',
        confidence: 'auto',
        notes: 'e-visa available online',
        sourceUrl: 'https://evisa.example.com',
      }),
    );
    const all = flattenText(blocks);
    expect(all).toContain(VISA_DISCLAIMER_EN);
    expect(all).toContain(VISA_DISCLAIMER_RU);
  });

  it('visa_on_arrival with transit-mentioned notes → disclaimer present + notes carry transit substring', () => {
    const blocks = buildEmployeeVisaBlocks(
      buildBooking(),
      buildOutcome({
        requirement: 'visa_on_arrival',
        confidence: 'auto',
        notes: 'VoA $50 — transit visa required in TR',
      }),
    );
    const all = flattenText(blocks);
    expect(all).toContain(VISA_DISCLAIMER_EN);
    expect(all).toContain(VISA_DISCLAIMER_RU);
    expect(all).toContain('transit visa required in TR');
  });

  it('visa_free auto → disclaimer present (confidence drives disclaimer, not requirement)', () => {
    const blocks = buildEmployeeVisaBlocks(
      buildBooking(),
      buildOutcome({ requirement: 'visa_free', confidence: 'auto' }),
    );
    expect(flattenText(blocks)).toContain(VISA_DISCLAIMER_EN);
  });
});
