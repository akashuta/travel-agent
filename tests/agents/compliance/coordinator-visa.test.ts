import { describe, expect, it } from 'vitest';
import { buildCoordinatorVisaBlocks } from '../../../src/agents/compliance/coordinator-visa.js';
import type { Booking as StateBooking } from '../../../src/graph/state.js';
import type { VisaCheckOutcome } from '../../../src/integrations/sherpa.js';

const buildBooking = (overrides: Partial<StateBooking> = {}): StateBooking => ({
  bookingId: 'b123',
  employeeId: 'U_emp',
  status: 'Searching',
  departureCity: 'Kyiv',
  returnCity: null,
  departureAirports: ['KBP'],
  returnAirports: [],
  destination: 'Astana',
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
    requirement: 'visa_required',
    notes: 'embassy visit required',
    source: 'wikipedia',
    sourceUrl: 'https://en.wikipedia.org/wiki/Visa_requirements_for_Ukrainian_citizens',
    confidence: 'auto',
    maxStayDays: null,
    passportValidityMonths: null,
    returnTicketRequired: false,
    onwardTravelRequired: false,
    ...overrides,
  });

const LABEL = '*Ada Lovelace* — Staff Engineer';

const flattenText = (blocks: readonly Readonly<Record<string, unknown>>[]): string =>
  blocks
    .map((b) => {
      const t = (b as { text?: { text?: string } }).text;
      return t?.text ?? '';
    })
    .join('\n');

describe('buildCoordinatorVisaBlocks — tier label + sourceUrl', () => {
  it('visa_required + auto + sourceUrl set → tier T3 and Source line present', () => {
    const blocks = buildCoordinatorVisaBlocks(buildBooking(), buildOutcome(), LABEL);
    const all = flattenText(blocks);
    expect(all).toContain('Tier: *T3*');
    expect(all).toContain('Source: https://en.wikipedia.org/wiki/Visa_requirements_for_Ukrainian_citizens');
    expect(all).toContain('Passport: *UA*');
    expect(all).toContain('Astana');
  });

  it('visa_required + auto + sourceUrl null → no Source line', () => {
    const blocks = buildCoordinatorVisaBlocks(
      buildBooking(),
      buildOutcome({ sourceUrl: null }),
      LABEL,
    );
    const all = flattenText(blocks);
    expect(all).toContain('Tier: *T3*');
    expect(all).not.toContain('Source:');
  });

  it('no_entry + auto → tier T3', () => {
    const blocks = buildCoordinatorVisaBlocks(
      buildBooking(),
      buildOutcome({ requirement: 'no_entry', notes: null }),
      LABEL,
    );
    expect(flattenText(blocks)).toContain('Tier: *T3*');
  });

  it('confidence unknown → tier T3', () => {
    const blocks = buildCoordinatorVisaBlocks(
      buildBooking(),
      buildOutcome({ confidence: 'unknown', source: 'unknown', sourceUrl: null, notes: 'no visa rule on record' }),
      LABEL,
    );
    const all = flattenText(blocks);
    expect(all).toContain('Tier: *T3*');
    expect(all).toContain('no visa rule on record');
  });

  it('transit-mentioned notes → notes line carries transit substring', () => {
    const blocks = buildCoordinatorVisaBlocks(
      buildBooking(),
      buildOutcome({ notes: 'embassy visit required — transit visa required in TR' }),
      LABEL,
    );
    expect(flattenText(blocks)).toContain('transit visa required in TR');
  });

  it('renders detail lines (max stay, return ticket) and data-confidence', () => {
    const blocks = buildCoordinatorVisaBlocks(
      buildBooking(),
      buildOutcome({ maxStayDays: 30, returnTicketRequired: true, confidence: 'auto' }),
      LABEL,
    );
    const all = flattenText(blocks);
    expect(all).toContain('Max stay: 30 days');
    expect(all).toContain('Return/onward ticket required');
    expect(all).toContain('Data confidence: auto');
  });

  it('notes null → no Notes line', () => {
    const blocks = buildCoordinatorVisaBlocks(
      buildBooking(),
      buildOutcome({ notes: null }),
      LABEL,
    );
    expect(flattenText(blocks)).not.toContain('Notes:');
  });
});
