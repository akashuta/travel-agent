import type { Logger } from '../utils/logger.js';
import type { GmailPort, SheetsPort } from './ports.js';

export const stubSheetsPort = (logger: Logger): SheetsPort =>
  Object.freeze({
    readAllRows: async () => {
      logger.debug({ event: 'sheets-stub', op: 'readAllRows' }, 'stub sheets: readAllRows -> []');
      return [];
    },
    updateRow: async () => {
      logger.debug({ event: 'sheets-stub', op: 'updateRow' }, 'stub sheets: updateRow ignored');
    },
    clearTrigger: async () => {
      logger.debug({ event: 'sheets-stub', op: 'clearTrigger' }, 'stub sheets: clearTrigger ignored');
    },
    appendAuditLog: async () => {
      logger.debug({ event: 'sheets-stub', op: 'appendAuditLog' }, 'stub sheets: appendAuditLog ignored');
    },
    findRowByEmployeeId: async () => null,
    findRowByBookingId: async () => null,
    appendRow: async () => {
      logger.debug({ event: 'sheets-stub', op: 'appendRow' }, 'stub sheets: appendRow ignored');
    },
  });

export const stubGmailPort = (logger: Logger): GmailPort =>
  Object.freeze({
    sendConfirmation: async (to: string) => {
      logger.info({ event: 'gmail-stub', to }, 'stub gmail: confirmation not sent');
      return { messageId: 'stub' };
    },
  });
