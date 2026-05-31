import { describe, expect, it } from 'vitest';
import {
  AGENT_WRITABLE_COLUMNS,
  BOOKING_COLUMNS,
  COLUMN_INDEX,
  cellRange,
  decodeBookingRow,
  encodeRow,
  SHEETS_TABS,
} from '../../src/integrations/sheets-schema.js';

describe('AGENT_WRITABLE_COLUMNS — baggage choice sync', () => {
  it('includes baggageOutbound and baggageReturn', () => {
    expect(AGENT_WRITABLE_COLUMNS.has('baggageOutbound')).toBe(true);
    expect(AGENT_WRITABLE_COLUMNS.has('baggageReturn')).toBe(true);
  });

  it('maps baggage columns to the right sheet letters (P, Q)', () => {
    expect(COLUMN_INDEX.baggageOutbound).toBe(15);
    expect(COLUMN_INDEX.baggageReturn).toBe(16);
    expect(cellRange(SHEETS_TABS.bookings, 'baggageOutbound', 5)).toBe('Bookings!P5');
    expect(cellRange(SHEETS_TABS.bookings, 'baggageReturn', 5)).toBe('Bookings!Q5');
  });
});

describe('bookingId column', () => {
  it('is the last column (AC) and is agent-writable', () => {
    expect(COLUMN_INDEX.bookingId).toBe(28);
    expect(cellRange(SHEETS_TABS.bookings, 'bookingId', 5)).toBe('Bookings!AC5');
    expect(AGENT_WRITABLE_COLUMNS.has('bookingId')).toBe(true);
  });

  it('decodes the bookingId cell', () => {
    const raw = Array<string>(29).fill('');
    raw[0] = 'U1';
    raw[28] = 'BK-123';
    expect(decodeBookingRow(2, raw).bookingId).toBe('BK-123');
  });
});

describe('encodeRow', () => {
  it('places fields at their column index and pads the rest', () => {
    const row = encodeRow({ employeeId: 'U1', status: 'Pending', bookingId: 'b1' });
    expect(row).toHaveLength(BOOKING_COLUMNS.length);
    expect(row[0]).toBe('U1');
    expect(row[COLUMN_INDEX.status]).toBe('Pending');
    expect(row[COLUMN_INDEX.bookingId]).toBe('b1');
    expect(row[COLUMN_INDEX.email]).toBe('');
  });
});
