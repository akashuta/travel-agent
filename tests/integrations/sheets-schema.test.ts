import { describe, expect, it } from 'vitest';
import {
  AGENT_WRITABLE_COLUMNS,
  COLUMN_INDEX,
  cellRange,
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
