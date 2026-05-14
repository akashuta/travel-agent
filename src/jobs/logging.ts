import type pino from 'pino';
import { LOG_REDACT_PATHS } from '../config/constants.js';

export const jobLogPaths: readonly string[] = Object.freeze([
  'booking.employee_email',
  'booking.employee_phone',
  'booking.employeeEmail',
  'booking.employeePhone',
  'booking.receipt_data',
  'booking.receiptData',
  'booking.selected_option.passenger',
  'booking.selectedOption.passenger',
  'job.data.payload',
  'data.payload',
  'err.config.headers.authorization',
  'err.response.headers.authorization',
]);

export const withJobLogger = (parent: pino.Logger, queue: string): pino.Logger =>
  parent.child(
    { queue },
    {
      redact: {
        paths: [...LOG_REDACT_PATHS, ...jobLogPaths],
        censor: '[REDACTED]',
      },
    },
  );
