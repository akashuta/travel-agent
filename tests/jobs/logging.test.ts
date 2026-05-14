import { describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import { jobLogPaths, withJobLogger } from '../../src/jobs/logging.js';

const captureLog = (
  fn: (logger: pino.Logger) => void,
): Record<string, unknown> => {
  const writes = vi.fn<(chunk: string) => boolean>().mockReturnValue(true);
  const parent = pino(
    { level: 'info' },
    { write: writes } as unknown as NodeJS.WritableStream,
  );
  const child = withJobLogger(parent, 'employee-reminder');
  fn(child);
  const firstChunk = writes.mock.calls[0]?.[0] ?? '{}';
  return JSON.parse(firstChunk) as Record<string, unknown>;
};

describe('jobLogPaths', () => {
  it('contains PII-bearing booking fields', () => {
    expect(jobLogPaths).toContain('booking.employee_email');
    expect(jobLogPaths).toContain('booking.employee_phone');
    expect(jobLogPaths).toContain('booking.receipt_data');
  });

  it('covers selected option passenger data', () => {
    expect(jobLogPaths).toContain('booking.selected_option.passenger');
  });

  it('covers nested authorization headers from upstream errors', () => {
    expect(jobLogPaths).toContain('err.config.headers.authorization');
  });
});

describe('withJobLogger', () => {
  it('redacts PII fields to [REDACTED]', () => {
    const record = captureLog((log) => {
      log.info(
        {
          booking: { employee_email: 'a@b.com', employee_phone: '+1', receipt_data: 'pdf' },
          err: { config: { headers: { authorization: 'Bearer secret' } } },
        },
        'event',
      );
    });
    const booking = record.booking as Record<string, unknown>;
    expect(booking.employee_email).toBe('[REDACTED]');
    expect(booking.employee_phone).toBe('[REDACTED]');
    expect(booking.receipt_data).toBe('[REDACTED]');
    const err = record.err as { config: { headers: { authorization: string } } };
    expect(err.config.headers.authorization).toBe('[REDACTED]');
  });

  it('adds queue field to every log line', () => {
    const record = captureLog((log) => log.info('event'));
    expect(record.queue).toBe('employee-reminder');
  });
});
