import { z } from 'zod';
import type { SqliteDatabase } from './connection.js';
import { ISO_3166_COUNTRIES, type Iso3166Country } from '../config/iso-3166.js';

export const CountryMetaRowSchema = z.object({
  iso2: z.string().length(2),
  name: z.string().min(1),
  region: z.string().min(1),
});

export type CountryMetaRow = z.infer<typeof CountryMetaRowSchema>;

export const seedCountryMeta = (
  db: SqliteDatabase,
  rows: readonly Iso3166Country[] = ISO_3166_COUNTRIES,
): number => {
  const stmt = db.prepare(
    'INSERT OR IGNORE INTO country_meta (iso2, name, region) VALUES (?, ?, ?)',
  );
  const tx = db.transaction((batch: readonly Iso3166Country[]) =>
    batch.reduce((acc, r) => acc + Number(stmt.run(r.iso2, r.name, r.region).changes), 0),
  );
  return tx(rows);
};

export const getCountryMeta = (
  db: SqliteDatabase,
  iso2: string,
): CountryMetaRow | null => {
  const row = db
    .prepare('SELECT iso2, name, region FROM country_meta WHERE iso2 = ?')
    .get(iso2) as CountryMetaRow | undefined;
  return row ? CountryMetaRowSchema.parse(row) : null;
};

export const listCountryMeta = (db: SqliteDatabase): readonly CountryMetaRow[] => {
  const rows = db
    .prepare('SELECT iso2, name, region FROM country_meta ORDER BY iso2')
    .all() as readonly CountryMetaRow[];
  return rows.map((r) => CountryMetaRowSchema.parse(r));
};
