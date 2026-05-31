import { describe, expect, it } from 'vitest';
import { freshTempDb as fresh } from './helpers.js';
import { getIngestPage, upsertIngestPage, touchPassportRules } from '../../src/db/visa-ingest-pages.js';

const seedWikiRule = (db: import('../../src/db/connection.js').SqliteDatabase, source: string, ts: string): void => {
  db.prepare(
    `INSERT INTO visa_rules
       (passport_country, destination_country, requirement, source, last_verified_at, verified_by_human)
     VALUES ('UA', 'DE', 'visa_free', ?, ?, ?)`,
  ).run(source, ts, source === 'manual:U1' ? 1 : 0);
};

describe('visa_ingest_pages', () => {
  it('round-trips a page row and upserts on conflict', () => {
    const { db } = fresh();
    expect(getIngestPage(db, 'UA')).toBeNull();
    upsertIngestPage(db, { passport_iso2: 'UA', source_url: 'u1', etag: 'e1', content_hash: 'h1', last_run_at: 't1' });
    expect(getIngestPage(db, 'UA')).toMatchObject({ etag: 'e1', content_hash: 'h1' });
    upsertIngestPage(db, { passport_iso2: 'UA', source_url: 'u2', etag: 'e2', content_hash: 'h2', last_run_at: 't2' });
    expect(getIngestPage(db, 'UA')).toMatchObject({ source_url: 'u2', etag: 'e2', content_hash: 'h2', last_run_at: 't2' });
  });

  it('touchPassportRules bumps only wikipedia-sourced rows, never human-verified', () => {
    const { db } = fresh();
    seedWikiRule(db, 'wikipedia', '2026-01-01T00:00:00.000Z');
    db.prepare(
      `INSERT INTO visa_rules (passport_country, destination_country, requirement, source, last_verified_at, verified_by_human)
       VALUES ('UA', 'FR', 'visa_free', 'manual:U1', '2026-01-01T00:00:00.000Z', 1)`,
    ).run();
    const changed = touchPassportRules(db, 'UA', '2026-05-31T00:00:00.000Z');
    expect(changed).toBe(1);
    const wiki = db.prepare(`SELECT last_verified_at FROM visa_rules WHERE destination_country='DE'`).get() as { last_verified_at: string };
    const manual = db.prepare(`SELECT last_verified_at FROM visa_rules WHERE destination_country='FR'`).get() as { last_verified_at: string };
    expect(wiki.last_verified_at).toBe('2026-05-31T00:00:00.000Z');
    expect(manual.last_verified_at).toBe('2026-01-01T00:00:00.000Z');
  });
});
