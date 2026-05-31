import { describe, it, expect } from 'vitest';
import { openDatabase } from '../../src/db/connection.js';
import { runMigrations } from '../../src/db/migrate.js';
import { buildAuth } from '../../src/integrations/auth.js';

const env = { BETTER_AUTH_SECRET: 'test-secret-0123456789', WEB_ORIGIN: 'http://localhost:5173' };

describe('buildAuth', () => {
  it('throws without a secret', () => {
    const db = openDatabase(':memory:');
    expect(() => buildAuth(db, { BETTER_AUTH_SECRET: undefined, WEB_ORIGIN: 'http://x' } as never)).toThrow();
  });

  it('public email sign-up is disabled at the API level', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const auth = buildAuth(db, env as never);
    await expect(
      auth.api.signUpEmail({ body: { email: 'public@example.com', password: 'pw-12345678', name: 'Nope' } }),
    ).rejects.toThrow();
  });

  it('provisions a user via admin createUser then gets a session', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const auth = buildAuth(db, env as never);
    const created = await auth.api.createUser({
      body: { email: 'hr@example.com', password: 'pw-12345678', name: 'HR' },
    });
    expect(created.user.email).toBe('hr@example.com');

    const session = await auth.api.signInEmail({
      body: { email: 'hr@example.com', password: 'pw-12345678' },
    });
    expect(session.token).toBeTruthy();
    expect(session.user.email).toBe('hr@example.com');
  });
});
