import { describe, expect, it } from 'vitest';
import {
  BookingStateAnnotation,
  replaceScalar,
  type VisaCheckResult,
} from '../../src/graph/state.js';

describe('replaceScalar', () => {
  it('keeps current value when next is undefined', () => {
    expect(replaceScalar<string>('a', undefined)).toBe('a');
  });

  it('replaces with next when next is a value', () => {
    expect(replaceScalar<string>('a', 'b')).toBe('b');
  });

  it('replaces with null when next is null', () => {
    expect(replaceScalar<string>('a', null)).toBeNull();
  });
});

describe('BookingStateAnnotation spec', () => {
  const spec = BookingStateAnnotation.spec as Record<
    string,
    {
      initialValueFactory?: () => unknown;
      operator: (current: unknown, next: unknown) => unknown;
    }
  >;

  it('exposes recommendation with replaceScalar reducer and null default', () => {
    expect(spec.recommendation).toBeDefined();
    expect(spec.recommendation.initialValueFactory?.()).toBeNull();
    expect(spec.recommendation.operator('keep', undefined)).toBe('keep');
    expect(spec.recommendation.operator('keep', 'next')).toBe('next');
  });

  it('exposes presentationSentAt with replaceScalar reducer and null default', () => {
    expect(spec.presentationSentAt).toBeDefined();
    expect(spec.presentationSentAt.initialValueFactory?.()).toBeNull();
    expect(spec.presentationSentAt.operator('2026-05-14', undefined)).toBe('2026-05-14');
    expect(spec.presentationSentAt.operator(null, '2026-05-15')).toBe('2026-05-15');
  });

  it('exposes reConfirmCycleCount with always-replace reducer and 0 default', () => {
    expect(spec.reConfirmCycleCount).toBeDefined();
    expect(spec.reConfirmCycleCount.initialValueFactory?.()).toBe(0);
    expect(spec.reConfirmCycleCount.operator(5, 7)).toBe(7);
    expect(spec.reConfirmCycleCount.operator(5, 0)).toBe(0);
  });
});

describe('VisaCheckResult', () => {
  it('accepts an optional status field', () => {
    const withStatus: VisaCheckResult = {
      required: true,
      source: 'sherpa',
      notes: null,
      status: 'e_visa',
    };
    const withoutStatus: VisaCheckResult = {
      required: false,
      source: 'static-mapping',
      notes: null,
    };
    expect(withStatus.status).toBe('e_visa');
    expect(withoutStatus.status).toBeUndefined();
  });
});
