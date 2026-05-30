import { vi } from 'vitest';
import type { SheetsBookingLocator, SheetsPort } from '../../src/integrations/ports.js';
import type { BookingRow } from '../../src/integrations/sheets-schema.js';

export type SheetsFake = Readonly<{
  readAllRows: ReturnType<typeof vi.fn>;
  updateRow: ReturnType<typeof vi.fn>;
  clearTrigger: ReturnType<typeof vi.fn>;
  appendAuditLog: ReturnType<typeof vi.fn>;
  findRowByEmployeeId: ReturnType<typeof vi.fn>;
}> &
  SheetsPort;

export const createSheetsFake = (): SheetsFake => {
  const readAllRows = vi.fn(async (): Promise<readonly BookingRow[]> => []);
  const updateRow = vi.fn(async (): Promise<void> => undefined);
  const clearTrigger = vi.fn(async (): Promise<void> => undefined);
  const appendAuditLog = vi.fn(async (): Promise<void> => undefined);
  const findRowByEmployeeId = vi.fn(
    async (): Promise<SheetsBookingLocator | null> => null,
  );
  return Object.freeze({ readAllRows, updateRow, clearTrigger, appendAuditLog, findRowByEmployeeId });
};
