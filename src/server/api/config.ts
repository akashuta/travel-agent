import { z } from 'zod';
import type { preHandlerAsyncHookHandler } from 'fastify';
import type { SqliteDatabase } from '../../db/connection.js';
import type { DevRouteHost } from '../dev-bookings.js';
import type { SheetsClient } from '../../integrations/sheets.js';
import { getConfig, setConfig } from '../../db/queries.js';
import { TRIP_PROMPT_CONFIG_KEY } from '../../config/constants.js';

export type ConfigRoutesDeps = Readonly<{
  db: SqliteDatabase;
  guard: preHandlerAsyncHookHandler;
  sheetsClient?: SheetsClient;
}>;

const bodySchema = z.object({ prompt: z.string().trim().max(1000) });

const readPrompt = (db: SqliteDatabase): string => {
  const value = getConfig(db, TRIP_PROMPT_CONFIG_KEY);
  return typeof value === 'string' ? value : '';
};

export const registerConfigRoutes = (app: DevRouteHost, deps: ConfigRoutesDeps): void => {
  const { db, guard, sheetsClient } = deps;

  app.get('/api/config/coordinator-prompt', { preHandler: guard }, async () => ({
    prompt: readPrompt(db),
  }));

  app.put('/api/config/coordinator-prompt', { preHandler: guard }, async (request, reply) => {
    const parsed = bodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
    }
    const { prompt } = parsed.data;
    setConfig(db, TRIP_PROMPT_CONFIG_KEY, prompt);
    if (sheetsClient) {
      try {
        await sheetsClient.writeConfig(TRIP_PROMPT_CONFIG_KEY, prompt);
      } catch {
        return reply
          .code(502)
          .send({ error: 'saved to database but failed to sync Google Sheet', prompt });
      }
    }
    return reply.code(200).send({ prompt });
  });
};
