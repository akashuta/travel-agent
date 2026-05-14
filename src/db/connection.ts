import { resolve } from 'node:path';
import Database from 'better-sqlite3';

export type SqliteDatabase = Database.Database;

type PoolEntry = { readonly path: string; readonly db: SqliteDatabase };

const pool = new Map<string, PoolEntry>();

const applyPragmas = (db: SqliteDatabase): void => {
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('synchronous = NORMAL');
  db.pragma('temp_store = MEMORY');
  db.pragma('cache_size = -64000');
};

const verifyWal = (db: SqliteDatabase): void => {
  const mode = db.pragma('journal_mode', { simple: true });
  const isWal = typeof mode === 'string' && mode.toLowerCase() === 'wal';
  const isMemory = db.name === '' || db.name === ':memory:';
  if (!isWal && !isMemory) {
    throw new Error(`Failed to enable WAL mode (got: ${String(mode)})`);
  }
};

export const openDatabase = (dbPath: string): SqliteDatabase => {
  const db = new Database(dbPath);
  applyPragmas(db);
  verifyWal(db);
  return db;
};

const cacheKey = (dbPath: string): string =>
  dbPath === ':memory:' ? ':memory:' : resolve(dbPath);

export const getDatabase = (dbPath: string): SqliteDatabase => {
  const key = cacheKey(dbPath);
  const existing = pool.get(key);
  if (existing) return existing.db;
  const db = openDatabase(dbPath);
  pool.set(key, { path: key, db });
  return db;
};

export const closeDatabase = (dbPath: string): void => {
  const key = cacheKey(dbPath);
  const entry = pool.get(key);
  if (!entry) return;
  entry.db.close();
  pool.delete(key);
};

export const closeAllDatabases = (): void => {
  for (const [, entry] of pool) entry.db.close();
  pool.clear();
};
