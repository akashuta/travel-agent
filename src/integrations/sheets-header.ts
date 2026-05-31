import type { sheets_v4 } from 'googleapis';
import {
  BOOKING_COLUMNS,
  BOOKING_COLUMN_LABELS,
  BOOKINGS_HEADER_ROW,
  BOOKINGS_LAST_COL,
  SHEETS_TABS,
} from './sheets-schema.js';

const headerRange = (): string =>
  `${SHEETS_TABS.bookings}!A${BOOKINGS_HEADER_ROW}:${BOOKINGS_LAST_COL}${BOOKINGS_HEADER_ROW}`;

const hasContent = (cells: readonly unknown[]): boolean =>
  cells.some((cell) => (cell ?? '').toString().trim().length > 0);

export const makeEnsureBookingsHeader =
  (api: sheets_v4.Sheets, spreadsheetId: string) =>
  async (): Promise<void> => {
    const range = headerRange();
    const res = await api.spreadsheets.values.get({ spreadsheetId, range });
    const existing = (res.data.values?.[0] ?? []) as readonly unknown[];
    if (hasContent(existing)) return;
    const labels = BOOKING_COLUMNS.map((col) => BOOKING_COLUMN_LABELS[col]);
    await api.spreadsheets.values.update({
      spreadsheetId,
      range,
      valueInputOption: 'RAW',
      requestBody: { values: [labels] },
    });
  };
