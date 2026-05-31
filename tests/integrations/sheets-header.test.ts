import { describe, expect, it, vi } from 'vitest';
import { makeEnsureBookingsHeader } from '../../src/integrations/sheets-header.js';
import { BOOKING_COLUMNS, BOOKING_COLUMN_LABELS } from '../../src/integrations/sheets-schema.js';
import type { SheetsApi } from '../../src/integrations/sheets.js';

const fakeApi = (row1: readonly string[] | undefined) => {
  const get = vi.fn().mockResolvedValue({ data: { values: row1 ? [row1] : [] } });
  const update = vi.fn().mockResolvedValue({});
  const api = { spreadsheets: { values: { get, update } } } as unknown as SheetsApi;
  return { api, get, update };
};

describe('BOOKING_COLUMN_LABELS', () => {
  it('has a human-readable label for every booking column', () => {
    BOOKING_COLUMNS.forEach((col) => {
      expect(BOOKING_COLUMN_LABELS[col]).toBeTruthy();
    });
  });
});

describe('makeEnsureBookingsHeader', () => {
  it('writes labeled headers when row 1 is empty', async () => {
    const { api, update } = fakeApi(undefined);
    await makeEnsureBookingsHeader(api, 'sheet1')();
    expect(update).toHaveBeenCalledTimes(1);
    const values = update.mock.calls[0][0].requestBody.values[0];
    expect(values.length).toBe(BOOKING_COLUMNS.length);
    expect(values[0]).toBe(BOOKING_COLUMN_LABELS.employeeId);
    expect(values).toContain(BOOKING_COLUMN_LABELS.status);
  });

  it('does not overwrite an existing header row', async () => {
    const { api, update } = fakeApi(['Employee Slack ID']);
    await makeEnsureBookingsHeader(api, 'sheet1')();
    expect(update).not.toHaveBeenCalled();
  });
});
