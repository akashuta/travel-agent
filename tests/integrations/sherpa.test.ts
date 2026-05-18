import { describe, expect, it, onTestFinished } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase, type SqliteDatabase } from '../../src/db/connection.js';
import { runMigrations } from '../../src/db/migrate.js';
import {
  insertVisaRule,
  insertTransitRule,
  type VisaRuleInput,
  type TransitRuleInput,
} from '../../src/db/visa-rules.js';
import { buildVisaChecker } from '../../src/integrations/sherpa.js';

const newDb = (): SqliteDatabase => {
  const dir = mkdtempSync(join(tmpdir(), 'tba35-sherpa-'));
  const db = openDatabase(join(dir, 'test.db'));
  runMigrations(db);
  onTestFinished(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return db;
};

const baseRule = (overrides: Partial<VisaRuleInput>): VisaRuleInput => ({
  passportCountry: 'UA',
  destinationCountry: 'TR',
  requirement: 'visa_free',
  maxStayDays: 90,
  passportValidityMonths: 6,
  returnTicketRequired: false,
  onwardTravelRequired: false,
  source: 'wikipedia',
  sourceUrl: 'https://en.wikipedia.org/wiki/x',
  notes: null,
  ...overrides,
});

const baseTransit = (overrides: Partial<TransitRuleInput>): TransitRuleInput => ({
  passportCountry: 'UA',
  transitCountry: 'US',
  transitVisaRequired: false,
  maxTransitHours: 24,
  source: 'wikipedia',
  sourceUrl: null,
  notes: null,
  ...overrides,
});

describe('checkVisa — SQLite-backed', () => {
  it('returns confidence=human-verified when row.verified_by_human=1', async () => {
    const db = newDb();
    insertVisaRule(db, baseRule({ verifiedByHuman: true, requirement: 'visa_free' }));
    const checker = buildVisaChecker({ db });

    const r = await checker.checkVisa('UA', 'TR');

    expect(r.requirement).toBe('visa_free');
    expect(r.confidence).toBe('human-verified');
    expect(r.source).toBe('wikipedia');
    expect(r.sourceUrl).toBe('https://en.wikipedia.org/wiki/x');
  });

  it('returns confidence=auto for safe categories when verified_by_human=0', async () => {
    const db = newDb();
    insertVisaRule(db, baseRule({ requirement: 'visa_on_arrival', notes: 'VoA $50' }));
    const checker = buildVisaChecker({ db });

    const r = await checker.checkVisa('UA', 'TR');

    expect(r.requirement).toBe('visa_on_arrival');
    expect(r.confidence).toBe('auto');
    expect(r.notes).toBe('VoA $50');
  });

  it('returns confidence=auto with requirement=visa_required for dangerous categories', async () => {
    const db = newDb();
    insertVisaRule(db, baseRule({ requirement: 'visa_required' }));
    const checker = buildVisaChecker({ db });

    const r = await checker.checkVisa('UA', 'TR');

    expect(r.requirement).toBe('visa_required');
    expect(r.confidence).toBe('auto');
  });

  it('returns confidence=unknown when row is missing', async () => {
    const db = newDb();
    const checker = buildVisaChecker({ db });

    const r = await checker.checkVisa('UA', 'ZZ');

    expect(r.confidence).toBe('unknown');
    expect(r.requirement).toBe('visa_required');
    expect(r.source).toBe('unknown');
    expect(r.sourceUrl).toBeNull();
  });

  it('promotes outcome to visa_required when a transit visa is required', async () => {
    const db = newDb();
    insertVisaRule(db, baseRule({ requirement: 'visa_free', verifiedByHuman: true }));
    insertTransitRule(db, baseTransit({ transitVisaRequired: true, transitCountry: 'US' }));
    const checker = buildVisaChecker({ db });

    const r = await checker.checkVisa('UA', 'TR', ['US']);

    expect(r.requirement).toBe('visa_required');
    expect(r.notes ?? '').toMatch(/transit visa required/i);
  });

  it('ignores transit rules that are missing', async () => {
    const db = newDb();
    insertVisaRule(db, baseRule({ requirement: 'visa_free', verifiedByHuman: true }));
    const checker = buildVisaChecker({ db });

    const r = await checker.checkVisa('UA', 'TR', ['ZZ']);

    expect(r.requirement).toBe('visa_free');
  });

  it('normalises country codes to upper case', async () => {
    const db = newDb();
    insertVisaRule(db, baseRule({ requirement: 'e_visa' }));
    const checker = buildVisaChecker({ db });

    const r = await checker.checkVisa('ua', 'tr');

    expect(r.requirement).toBe('e_visa');
  });
});
