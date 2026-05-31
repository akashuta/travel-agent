import type { SqliteDatabase } from './connection.js';

export type IngestPageRow = Readonly<{
  passport_iso2: string;
  source_url: string;
  etag: string | null;
  content_hash: string;
  last_run_at: string;
}>;

const SELECT_SQL =
  'SELECT passport_iso2, source_url, etag, content_hash, last_run_at ' +
  'FROM visa_ingest_pages WHERE passport_iso2 = ?';

const UPSERT_SQL = `
  INSERT INTO visa_ingest_pages
    (passport_iso2, source_url, etag, content_hash, last_run_at)
  VALUES
    (@passport_iso2, @source_url, @etag, @content_hash, @last_run_at)
  ON CONFLICT(passport_iso2) DO UPDATE SET
    source_url   = excluded.source_url,
    etag         = excluded.etag,
    content_hash = excluded.content_hash,
    last_run_at  = excluded.last_run_at
`;

const TOUCH_SQL =
  "UPDATE visa_rules SET last_verified_at = ? " +
  "WHERE passport_country = ? AND source = 'wikipedia'";

export const getIngestPage = (
  db: SqliteDatabase,
  passportIso2: string,
): IngestPageRow | null => {
  const row = db.prepare(SELECT_SQL).get(passportIso2) as IngestPageRow | undefined;
  return row ?? null;
};

export const upsertIngestPage = (db: SqliteDatabase, row: IngestPageRow): void => {
  db.prepare(UPSERT_SQL).run(row);
};

export const touchPassportRules = (
  db: SqliteDatabase,
  passportIso2: string,
  nowIso: string,
): number => Number(db.prepare(TOUCH_SQL).run(nowIso, passportIso2).changes);
