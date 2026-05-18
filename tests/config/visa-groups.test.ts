import { describe, expect, it, onTestFinished } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadVisaGroups } from '../../src/config/visa-groups.js';

const tmpYaml = (contents: string): string => {
  const dir = mkdtempSync(join(tmpdir(), 'tba32-yaml-'));
  const path = join(dir, 'visa-groups.yaml');
  writeFileSync(path, contents, 'utf8');
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return path;
};

describe('loadVisaGroups (shipped config)', () => {
  it('loads the shipped visa-groups.yaml and exposes all seven groups', () => {
    const cfg = loadVisaGroups();
    const names = Object.keys(cfg.groups).sort();
    expect(names).toEqual(['asean', 'eaeu', 'ecowas', 'eu', 'gcc', 'mercosur', 'schengen']);
  });

  it('schengen includes Germany and has visa_free intra-rule', () => {
    const cfg = loadVisaGroups();
    expect(cfg.groups.schengen?.members).toContain('DE');
    expect(cfg.groups.schengen?.intra_rule.requirement).toBe('visa_free');
    expect(cfg.groups.schengen?.intra_rule.max_stay_days).toBeNull();
  });

  it('mercosur intra-rule caps stay at 90 days', () => {
    const cfg = loadVisaGroups();
    expect(cfg.groups.mercosur?.intra_rule.max_stay_days).toBe(90);
  });

  it('all group members are 2-letter uppercase ISO codes', () => {
    const cfg = loadVisaGroups();
    Object.values(cfg.groups).forEach((g) => {
      g.members.forEach((m) => {
        expect(m).toMatch(/^[A-Z]{2}$/);
      });
    });
  });
});

describe('loadVisaGroups (validation)', () => {
  it('rejects malformed YAML', () => {
    const path = tmpYaml('groups:\n  schengen: [unterminated\n');
    expect(() => loadVisaGroups(path)).toThrow();
  });

  it('rejects unknown requirement enum value', () => {
    const path = tmpYaml(`groups:
  test:
    members: [DE, FR]
    intra_rule:
      requirement: free_for_friends
      max_stay_days: null
`);
    expect(() => loadVisaGroups(path)).toThrow();
  });

  it('rejects a group missing members', () => {
    const path = tmpYaml(`groups:
  test:
    intra_rule:
      requirement: visa_free
      max_stay_days: null
`);
    expect(() => loadVisaGroups(path)).toThrow();
  });

  it('rejects a member with non-ISO2 length', () => {
    const path = tmpYaml(`groups:
  test:
    members: [DEU, FR]
    intra_rule:
      requirement: visa_free
      max_stay_days: null
`);
    expect(() => loadVisaGroups(path)).toThrow();
  });

  it('accepts a minimal valid config', () => {
    const path = tmpYaml(`groups:
  tiny:
    members: [AA, BB]
    intra_rule:
      requirement: visa_required
      max_stay_days: 30
`);
    const cfg = loadVisaGroups(path);
    expect(cfg.groups.tiny?.members).toEqual(['AA', 'BB']);
  });
});
