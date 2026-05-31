import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import type { DevRouteHost } from './dev-bookings.js';

export const registerWebStatic = async (app: DevRouteHost, distPath: string): Promise<void> => {
  await app.register(fastifyStatic, { root: resolve(distPath), wildcard: false });
  app.setNotFoundHandler(async (request, reply) => {
    if (request.url.startsWith('/api/')) return reply.code(404).send({ error: 'not found' });
    return reply.sendFile('index.html');
  });
};
