import { describe, expect, it } from 'vitest';
import pino from 'pino';
import { stubSheetsPort, stubGmailPort } from '../../src/integrations/stub-ports.js';
import type { AgentWritableFields, AuditSheetEntry } from '../../src/integrations/sheets-schema.js';
import type { BookingEmailDetails } from '../../src/integrations/gmail-template.js';

const logger = pino({ level: 'silent' });

describe('stub ports', () => {
  it('stubSheetsPort.findRowByEmployeeId returns null and writes are no-ops', async () => {
    const sheets = stubSheetsPort(logger);
    await expect(sheets.findRowByEmployeeId('U1')).resolves.toBeNull();
    await expect(sheets.updateRow(1, {} as AgentWritableFields)).resolves.toBeUndefined();
    await expect(sheets.clearTrigger(1)).resolves.toBeUndefined();
    await expect(sheets.appendAuditLog({} as AuditSheetEntry)).resolves.toBeUndefined();
  });

  it('stubGmailPort.sendConfirmation returns a stub messageId without sending', async () => {
    const gmail = stubGmailPort(logger);
    await expect(
      gmail.sendConfirmation('a@b.com', {} as BookingEmailDetails),
    ).resolves.toEqual({ messageId: 'stub' });
  });
});
