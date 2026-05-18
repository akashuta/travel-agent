import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { appendQuarantine } from '../../../src/services/visa-ingest/quarantine.js';
import type { QuarantineEntry } from '../../../src/services/visa-ingest/types.js';

const freshDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'tba33-q-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

const entry = (overrides: Partial<QuarantineEntry> = {}): QuarantineEntry => ({
  runId: '2026-05-18T09-12-04Z',
  passportCountry: 'UA',
  rawInput: {
    destinationName: 'Bouvet Island',
    rawCells: ['Bouvet Island', 'No admittance'],
    sourceUrl: 'https://x',
  },
  error: 'zod: bad row',
  at: '2026-05-18T09:12:47.301Z',
  ...overrides,
});

describe('appendQuarantine', () => {
  it('writes one JSONL line per failed row at the expected path', async () => {
    const dir = freshDir();
    const path = await appendQuarantine([entry(), entry({ passportCountry: 'JP' })], '2026-05-18T09-12-04Z', dir);
    expect(path).toBe(join(dir, 'visa-rules-2026-05-18T09-12-04Z.jsonl'));
    const lines = readFileSync(path, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(2);
    const parsed = JSON.parse(lines[0]!) as QuarantineEntry;
    expect(parsed.passportCountry).toBe('UA');
    expect(parsed.rawInput.destinationName).toBe('Bouvet Island');
  });

  it('appends on a second call within the same run, does not overwrite', async () => {
    const dir = freshDir();
    const runId = 'r2';
    await appendQuarantine([entry({ passportCountry: 'UA' })], runId, dir);
    const path = await appendQuarantine([entry({ passportCountry: 'JP' })], runId, dir);
    const lines = readFileSync(path, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(2);
    const passports = lines.map((l) => (JSON.parse(l) as QuarantineEntry).passportCountry);
    expect(passports).toEqual(['UA', 'JP']);
  });

  it('returns the path and creates the directory if missing', async () => {
    const base = freshDir();
    const nested = join(base, 'deep', 'nested');
    const path = await appendQuarantine([entry()], 'r3', nested);
    expect(path).toBe(join(nested, 'visa-rules-r3.jsonl'));
    expect(readFileSync(path, 'utf8')).toContain('Bouvet Island');
  });

  it('writes nothing when entries is empty but returns the path', async () => {
    const dir = freshDir();
    const path = await appendQuarantine([], 'r4', dir);
    expect(path).toBe(join(dir, 'visa-rules-r4.jsonl'));
  });
});
