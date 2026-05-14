import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SqliteSaver } from '@langchain/langgraph-checkpoint-sqlite';
import type { SqliteDatabase } from './connection.js';

export type MigrationResult = {
  readonly applied: readonly string[];
  readonly alreadyApplied: readonly string[];
};

const HERE = dirname(fileURLToPath(import.meta.url));

export const DEFAULT_MIGRATIONS_DIR = resolve(HERE, './migrations');

const ensureMigrationsTable = (db: SqliteDatabase): void => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version     TEXT    PRIMARY KEY,
      applied_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )
  `);
};

const listAppliedVersions = (db: SqliteDatabase): readonly string[] => {
  const rows = db
    .prepare('SELECT version FROM schema_migrations ORDER BY version ASC')
    .all() as readonly { version: string }[];
  return rows.map((r) => r.version);
};

const listMigrationFiles = (dir: string): readonly string[] =>
  readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

const versionFromFile = (file: string): string => file.replace(/\.sql$/u, '');

const applyMigration = (db: SqliteDatabase, file: string, dir: string): void => {
  const sql = readFileSync(join(dir, file), 'utf8');
  const version = versionFromFile(file);
  const tx = db.transaction(() => {
    db.exec(sql);
    db.prepare('INSERT INTO schema_migrations (version) VALUES (?)').run(version);
  });
  tx();
};

export const runMigrations = (
  db: SqliteDatabase,
  migrationsDir: string = DEFAULT_MIGRATIONS_DIR,
): MigrationResult => {
  ensureMigrationsTable(db);
  const applied = new Set(listAppliedVersions(db));
  const files = listMigrationFiles(migrationsDir);
  const partition = files.reduce<{ apply: string[]; skip: string[] }>(
    (acc, file) => {
      const v = versionFromFile(file);
      return applied.has(v)
        ? { apply: acc.apply, skip: [...acc.skip, v] }
        : { apply: [...acc.apply, file], skip: acc.skip };
    },
    { apply: [], skip: [] },
  );
  const newlyApplied = partition.apply.map((file) => {
    applyMigration(db, file, migrationsDir);
    return versionFromFile(file);
  });
  return { applied: newlyApplied, alreadyApplied: partition.skip };
};

export const setupCheckpointer = async (db: SqliteDatabase): Promise<void> => {
  const saver = new SqliteSaver(db);
  await saver.getTuple({ configurable: { thread_id: '__setup_probe__' } });
};
