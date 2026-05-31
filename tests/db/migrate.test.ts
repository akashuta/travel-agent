import { describe, expect, it, onTestFinished } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase, type SqliteDatabase } from '../../src/db/connection.js';
import { runMigrations, setupCheckpointer } from '../../src/db/migrate.js';

const newFileDb = (): { db: SqliteDatabase; path: string } => {
  const dir = mkdtempSync(join(tmpdir(), 'tba26-mig-'));
  const path = join(dir, 'test.db');
  const db = openDatabase(path);
  onTestFinished(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { db, path };
};

describe('runMigrations', () => {
  it('creates schema_migrations and applies all migrations', () => {
    const { db } = newFileDb();
    const result = runMigrations(db);
    expect(result.applied).toEqual([
      '0001_init',
      '0002_llm_parse_attempts',
      '0003_flight_search',
      '0004_visa_rules',
      '0005_visa_ingest_pages',
      '0006_auth',
    ]);
    expect(result.alreadyApplied).toEqual([]);
    const row = db
      .prepare('SELECT version FROM schema_migrations WHERE version = ?')
      .get('0001_init') as { version: string } | undefined;
    expect(row?.version).toBe('0001_init');
  });

  it('creates expected tables and indexes', () => {
    const { db } = newFileDb();
    runMigrations(db);
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all() as readonly { name: string }[];
    const names = tables.map((t) => t.name);
    expect(names).toContain('bookings');
    expect(names).toContain('audit_log');
    expect(names).toContain('config');
    expect(names).toContain('schema_migrations');
    expect(names).toContain('country_meta');
    expect(names).toContain('visa_rules');
    expect(names).toContain('transit_rules');
    expect(names).toContain('visa_ingest_pages');
    expect(names).toContain('user');
    expect(names).toContain('session');
    expect(names).toContain('account');
    expect(names).toContain('verification');
    const indexes = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL")
      .all() as readonly { name: string }[];
    const idxNames = indexes.map((i) => i.name);
    expect(idxNames).toContain('idx_bookings_status');
    expect(idxNames).toContain('idx_bookings_employee_id');
    expect(idxNames).toContain('idx_audit_log_booking_id');
    expect(idxNames).toContain('idx_audit_log_timestamp');
    expect(idxNames).toContain('idx_visa_rules_destination');
    expect(idxNames).toContain('idx_transit_rules_transit');
  });

  it('is idempotent on a second run', () => {
    const { db } = newFileDb();
    runMigrations(db);
    const second = runMigrations(db);
    expect(second.applied).toEqual([]);
    expect(second.alreadyApplied).toEqual([
      '0001_init',
      '0002_llm_parse_attempts',
      '0003_flight_search',
      '0004_visa_rules',
      '0005_visa_ingest_pages',
      '0006_auth',
    ]);
  });

  it('enables WAL mode on a file-backed DB', () => {
    const { db } = newFileDb();
    const mode = db.pragma('journal_mode', { simple: true });
    expect(String(mode).toLowerCase()).toBe('wal');
  });

  it('enforces foreign keys (orphan audit_log throws)', () => {
    const { db } = newFileDb();
    runMigrations(db);
    expect(() =>
      db
        .prepare(
          `INSERT INTO audit_log (booking_id, employee_id, employee_name, step, action, actor)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run('does-not-exist', 'emp-1', 'Alice', 'test', 'noop', 'system'),
    ).toThrow(/FOREIGN KEY/i);
  });

  it('setupCheckpointer adds LangGraph tables to the same DB', async () => {
    const { db } = newFileDb();
    runMigrations(db);
    const before = db
      .prepare("SELECT count(*) AS c FROM sqlite_master WHERE type = 'table'")
      .get() as { c: number };
    await setupCheckpointer(db);
    const after = db
      .prepare("SELECT count(*) AS c FROM sqlite_master WHERE type = 'table'")
      .get() as { c: number };
    expect(after.c).toBeGreaterThan(before.c);
    const checkpoints = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'checkpoints'")
      .get() as { name: string } | undefined;
    expect(checkpoints?.name).toBe('checkpoints');
  });
});
