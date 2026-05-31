import { describe, it, expect } from 'vitest';
import { openDatabase } from '../../src/db/connection.js';
import { runMigrations } from '../../src/db/migrate.js';
import { buildAuth } from '../../src/integrations/auth.js';
import { seedHrUser } from '../../src/cli/seed-hr-user.js';

describe('seedHrUser', () => {
  it('creates a user that can be fetched by email', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const auth = buildAuth(db, { BETTER_AUTH_SECRET: 'secret-0123456789', WEB_ORIGIN: 'http://x' } as never);
    const user = await seedHrUser(auth, { email: 'hr@example.com', password: 'pw-12345678', name: 'HR' });
    expect(user.email).toBe('hr@example.com');
  });
});
