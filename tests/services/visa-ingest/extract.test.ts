import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { extractWikitableRows } from '../../../src/services/visa-ingest/extract.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(HERE, '../../_fixtures/visa-wikipedia');

const readFixture = (name: string): string =>
  readFileSync(join(FIXTURES, name), 'utf8');

const URL_UA = 'https://en.wikipedia.org/wiki/Visa_requirements_for_Ukrainian_citizens';
const URL_JP = 'https://en.wikipedia.org/wiki/Visa_requirements_for_Japanese_citizens';

describe('extractWikitableRows', () => {
  it('returns >=10 rows with non-empty destinationName from the UA fixture', () => {
    const rows = extractWikitableRows(readFixture('UA.html'), URL_UA);
    expect(rows.length).toBeGreaterThanOrEqual(10);
    rows.forEach((r) => {
      expect(r.destinationName.length).toBeGreaterThan(0);
      expect(r.sourceUrl).toBe(URL_UA);
      expect(r.rawCells.length).toBeGreaterThan(0);
    });
  });

  it('ignores nested sub-tables (JP territories section)', () => {
    const rows = extractWikitableRows(readFixture('JP.html'), URL_JP);
    const names = rows.map((r) => r.destinationName);
    expect(names).toContain('Australia');
    expect(names).not.toContain('Akrotiri and Dhekelia');
  });

  it('returns [] when given HTML with no wikitable', () => {
    expect(extractWikitableRows('<html><body><p>no table</p></body></html>', 'http://x')).toEqual([]);
  });

  it('strips footnote references like [1] from cell text', () => {
    const rows = extractWikitableRows(readFixture('UA.html'), URL_UA);
    const joined = rows.map((r) => r.rawCells.join(' | ')).join('\n');
    expect(joined).not.toMatch(/\[\s*\d+\s*\]/);
  });

  it('caps cells per row at 8 and length per cell at 500 chars', () => {
    const rows = extractWikitableRows(readFixture('JP.html'), URL_JP);
    rows.forEach((r) => {
      expect(r.rawCells.length).toBeLessThanOrEqual(8);
      r.rawCells.forEach((c) => expect(c.length).toBeLessThanOrEqual(500));
    });
  });
});
