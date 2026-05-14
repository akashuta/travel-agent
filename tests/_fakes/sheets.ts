import { vi } from 'vitest';
import type { SheetsBookingLocator, SheetsPort } from '../../src/integrations/ports.js';

export type SheetsFake = Readonly<{
  updateRow: ReturnType<typeof vi.fn>;
  clearTrigger: ReturnType<typeof vi.fn>;
  appendAuditLog: ReturnType<typeof vi.fn>;
  findRowByEmployeeId: ReturnType<typeof vi.fn>;
}> &
  SheetsPort;

export const createSheetsFake = (): SheetsFake => {
  const updateRow = vi.fn(async (): Promise<void> => undefined);
  const clearTrigger = vi.fn(async (): Promise<void> => undefined);
  const appendAuditLog = vi.fn(async (): Promise<void> => undefined);
  const findRowByEmployeeId = vi.fn(
    async (): Promise<SheetsBookingLocator | null> => null,
  );
  return Object.freeze({ updateRow, clearTrigger, appendAuditLog, findRowByEmployeeId });
};
