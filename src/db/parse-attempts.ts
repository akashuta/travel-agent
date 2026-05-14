import type { SqliteDatabase } from './connection.js';

export type ParseAttemptAgent = 'confirmation' | 'presentation' | 'purchase';

export type ParseAttemptRow = Readonly<{
  id: string;
  bookingId: string;
  agent: ParseAttemptAgent;
  attempt: number;
  rawInputHash: string;
  error: string | null;
  createdAt: string;
}>;

type ParseAttemptDbRow = Readonly<{
  id: string;
  booking_id: string;
  agent: ParseAttemptAgent;
  attempt: number;
  raw_input_hash: string;
  error: string | null;
  created_at: string;
}>;

const decodeParseAttempt = (row: ParseAttemptDbRow): ParseAttemptRow => ({
  id: row.id,
  bookingId: row.booking_id,
  agent: row.agent,
  attempt: row.attempt,
  rawInputHash: row.raw_input_hash,
  error: row.error,
  createdAt: row.created_at,
});

export const countParseAttempts = (
  db: SqliteDatabase,
  bookingId: string,
  agent: ParseAttemptAgent,
): number => {
  const row = db
    .prepare('SELECT COUNT(*) AS c FROM llm_parse_attempts WHERE booking_id = ? AND agent = ?')
    .get(bookingId, agent) as { c: number };
  return row.c;
};

export const findParseAttemptByHash = (
  db: SqliteDatabase,
  bookingId: string,
  agent: ParseAttemptAgent,
  rawInputHash: string,
): ParseAttemptRow | null => {
  const row = db
    .prepare(
      'SELECT * FROM llm_parse_attempts WHERE booking_id = ? AND agent = ? AND raw_input_hash = ? LIMIT 1',
    )
    .get(bookingId, agent, rawInputHash) as ParseAttemptDbRow | undefined;
  return row ? decodeParseAttempt(row) : null;
};

export const recordParseAttempt = (
  db: SqliteDatabase,
  entry: Readonly<{
    id: string;
    bookingId: string;
    agent: ParseAttemptAgent;
    rawInputHash: string;
    error: string | null;
    createdAt: string;
  }>,
): ParseAttemptRow => {
  const tx = db.transaction(() => {
    const attempt = countParseAttempts(db, entry.bookingId, entry.agent) + 1;
    db.prepare(
      `INSERT INTO llm_parse_attempts
         (id, booking_id, agent, attempt, raw_input_hash, error, created_at)
       VALUES
         (@id, @booking_id, @agent, @attempt, @raw_input_hash, @error, @created_at)`,
    ).run({
      id: entry.id,
      booking_id: entry.bookingId,
      agent: entry.agent,
      attempt,
      raw_input_hash: entry.rawInputHash,
      error: entry.error,
      created_at: entry.createdAt,
    });
    return db
      .prepare('SELECT * FROM llm_parse_attempts WHERE id = ?')
      .get(entry.id) as ParseAttemptDbRow;
  });
  return decodeParseAttempt(tx());
};
