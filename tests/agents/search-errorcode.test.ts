import { describe, it, expect } from 'vitest';
import { errorCode } from '../../src/agents/search/core.js';

describe('errorCode', () => {
  it('prefers a non-empty string code', () => {
    expect(errorCode({ code: 'validation_error', message: 'ignored' })).toBe('validation_error');
  });

  it('falls back to message when code is an empty string', () => {
    expect(errorCode({ code: '', message: 'departure_date must be YYYY-MM-DD' })).toBe(
      'departure_date must be YYYY-MM-DD',
    );
  });

  it('falls back to errors[].message/title when code is empty and no message', () => {
    expect(errorCode({ code: '', errors: [{ title: 'Invalid date' }] })).toBe('Invalid date');
  });

  it('uses Error.message for plain errors', () => {
    expect(errorCode(new Error('boom'))).toBe('boom');
  });
});
