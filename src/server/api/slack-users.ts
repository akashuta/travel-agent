import type { preHandlerAsyncHookHandler } from 'fastify';
import type { DevRouteHost } from '../dev-bookings.js';
import type { SlackPort } from '../../integrations/ports.js';

export type SlackUsersRoutesDeps = Readonly<{
  guard: preHandlerAsyncHookHandler;
  slackPort?: SlackPort;
}>;

export const registerSlackUsersRoutes = (app: DevRouteHost, deps: SlackUsersRoutesDeps): void => {
  app.get('/api/slack/users', { preHandler: deps.guard }, async (_request, reply) => {
    if (!deps.slackPort) {
      return reply.code(503).send({ error: 'slack not connected' });
    }
    return reply.code(200).send({ users: await deps.slackPort.listUsers() });
  });
};
