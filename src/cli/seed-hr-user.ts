import 'dotenv/config';
import type { Auth } from '../integrations/auth.js';
import { getDatabase } from '../db/connection.js';
import { runMigrations } from '../db/migrate.js';
import { loadEnv } from '../config/env.js';
import { buildAuth } from '../integrations/auth.js';

export type SeedInput = Readonly<{ email: string; password: string; name: string }>;

export const seedHrUser = async (auth: Auth, input: SeedInput): Promise<{ email: string }> => {
  const res = await auth.api.createUser({ body: input });
  return { email: res.user.email };
};

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const [email, password, name = 'HR'] = process.argv.slice(2);
  if (!email || !password) {
    process.stderr.write('usage: pnpm web:seed-user <email> <password> [name]\n');
    process.exit(1);
  }
  const env = loadEnv();
  const db = getDatabase(env.DB_PATH);
  runMigrations(db);
  seedHrUser(buildAuth(db, env), { email, password, name })
    .then((u) => process.stdout.write(`created ${u.email}\n`))
    .catch((err: unknown) => {
      process.stderr.write(`${String(err)}\n`);
      process.exit(1);
    });
}
