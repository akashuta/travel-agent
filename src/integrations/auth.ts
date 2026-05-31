import { betterAuth } from 'better-auth';
import { admin } from 'better-auth/plugins/admin';
import type { SqliteDatabase } from '../db/connection.js';
import type { Env } from '../config/env.js';

const create = (db: SqliteDatabase, secret: string, webOrigin: string) =>
  betterAuth({
    database: db,
    secret,
    trustedOrigins: [webOrigin],
    emailAndPassword: { enabled: true, disableSignUp: true, autoSignIn: false },
    plugins: [admin()],
  });

export type Auth = ReturnType<typeof create>;

export const buildAuth = (
  db: SqliteDatabase,
  env: Pick<Env, 'BETTER_AUTH_SECRET' | 'WEB_ORIGIN'>,
): Auth => {
  if (!env.BETTER_AUTH_SECRET) {
    throw new Error('BETTER_AUTH_SECRET is required to enable the HR web app');
  }
  return create(db, env.BETTER_AUTH_SECRET, env.WEB_ORIGIN);
};
