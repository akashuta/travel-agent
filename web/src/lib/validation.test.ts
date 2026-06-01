import { describe, it, expect } from 'vitest';
import { validateNewBooking, isValidNewBooking } from './validation';

const base = {
  employeeSlackId: 'U1',
  departureCity: 'London',
  destination: 'Lisbon',
  dateFrom: '2999-01-01',
  passportCountry: 'GB',
  baggageOutbound: 'none',
};

describe('validateNewBooking', () => {
  it('returns no errors for a valid form', () => {
    expect(validateNewBooking(base)).toEqual({});
    expect(isValidNewBooking(base)).toBe(true);
  });

  it('flags departure equal to destination', () => {
    const errs = validateNewBooking({ ...base, destination: 'London' });
    expect(errs.destination).toBe('Destination must differ from departure');
    expect(isValidNewBooking({ ...base, destination: 'London' })).toBe(false);
  });

  it('flags a past departure date', () => {
    expect(validateNewBooking({ ...base, dateFrom: '2000-01-01' }).dateFrom).toBe(
      'Date must be today or later',
    );
  });

  it('flags a malformed passport country', () => {
    expect(validateNewBooking({ ...base, passportCountry: 'gb' }).passportCountry).toBe(
      'Use a 2-letter ISO code (e.g. GB)',
    );
    expect(validateNewBooking({ ...base, passportCountry: 'GBR' }).passportCountry).toBeDefined();
  });

  it('flags missing required fields', () => {
    const errs = validateNewBooking({ ...base, employeeSlackId: '', departureCity: '' });
    expect(errs.employeeSlackId).toBe('Required');
    expect(errs.departureCity).toBe('Required');
    expect(isValidNewBooking({ ...base, employeeSlackId: '' })).toBe(false);
  });
});
