import { describe, expect, it } from 'vitest';
import { personLabel } from '../../src/integrations/person-label.js';

describe('personLabel', () => {
  it('renders bold real name with title when both are present', () => {
    expect(personLabel('U1', { realName: 'Ada Lovelace', displayName: 'ada', title: 'Engineer' })).toBe(
      '*Ada Lovelace* — Engineer',
    );
  });

  it('omits the title clause when title is null', () => {
    expect(personLabel('U1', { realName: 'Ada Lovelace', displayName: null, title: null })).toBe(
      '*Ada Lovelace*',
    );
  });

  it('falls back to a mention when there is no real name', () => {
    expect(personLabel('U99', { realName: null, displayName: null, title: null })).toBe('`<@U99>`');
  });

  it('falls back to a mention when the profile is null', () => {
    expect(personLabel('U99', null)).toBe('`<@U99>`');
  });

  it('sanitizes HTML out of the real name and title', () => {
    const label = personLabel('U1', {
      realName: '<b>Ada</b> Lovelace',
      displayName: null,
      title: '<i>Engineer</i>',
    });
    expect(label).not.toContain('<b>');
    expect(label).not.toContain('<i>');
    expect(label).toContain('Ada Lovelace');
    expect(label).toContain('Engineer');
  });
});
