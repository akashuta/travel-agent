import { describe, expect, it } from 'vitest';
import { extractWikitableRows } from '../../../src/services/visa-ingest/extract.js';

const URL = 'https://en.wikipedia.org/wiki/Visa_requirements_for_Test_citizens';

describe('extractWikitableRows — citation superscripts', () => {
  it('strips <sup> citation numbers (CSS-rendered brackets leave a bare number)', () => {
    const html = `<table class="wikitable">
      <tr><th>Country</th><th>Visa requirement</th><th>Stay</th></tr>
      <tr><td><a>Angola</a></td><td>Visa not required<sup class="reference"><a href="#cite_note-77">77</a></sup></td><td>30 days</td></tr>
    </table>`;
    const rows = extractWikitableRows(html, URL);
    expect(rows).toHaveLength(1);
    const joined = rows[0]!.rawCells.join(' | ');
    expect(joined).toContain('Visa not required');
    expect(joined).not.toMatch(/\b77\b/);
    expect(rows[0]!.destinationName).toBe('Angola');
  });

  it('also strips superscripts that render literal [..] brackets', () => {
    const html = `<table class="wikitable">
      <tr><th>Country</th><th>Visa requirement</th></tr>
      <tr><td><a>Chile</a></td><td>Visa not required<sup class="reference">[125]</sup></td></tr>
    </table>`;
    const rows = extractWikitableRows(html, URL);
    expect(rows[0]!.rawCells.join(' | ')).not.toMatch(/125/);
  });
});

describe('extractWikitableRows — entry-requirement header (Canada-style)', () => {
  it('matches a table whose header says "Entry requirement" instead of "Visa"', () => {
    const html = `<table class="wikitable">
      <tr><th>Country</th><th>Entry requirement</th><th>Stay duration</th><th>Notes</th></tr>
      <tr><td><a>France</a></td><td>Visa not required</td><td>90 days</td><td></td></tr>
    </table>`;
    const rows = extractWikitableRows(html, URL);
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(rows[0]!.destinationName).toBe('France');
  });
});
