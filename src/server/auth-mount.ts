import type { Auth } from '../integrations/auth.js';
import type { DevRouteHost } from './dev-bookings.js';

export const mountAuthHandler = (app: DevRouteHost, auth: Auth): void => {
  app.route({
    method: ['GET', 'POST'],
    url: '/api/auth/*',
    async handler(request, reply) {
      const url = new URL(request.url, `http://${request.headers.host ?? 'localhost'}`);
      const headers = new Headers();
      Object.entries(request.headers).forEach(([k, v]) => {
        if (typeof v === 'string') headers.set(k, v);
        else if (Array.isArray(v)) headers.set(k, v.join(','));
      });
      const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
      const req = new Request(url, {
        method: request.method,
        headers,
        body: hasBody ? JSON.stringify(request.body) : undefined,
      });
      const res = await auth.handler(req);
      reply.code(res.status);
      res.headers.forEach((value, key) => reply.header(key, value));
      reply.send(res.body ? await res.text() : null);
    },
  });
};
