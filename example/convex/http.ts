import { httpRouter } from 'convex/server';
import { httpAction } from './_generated/server';

const http = httpRouter();

/** A health check, for uptime monitors. */
http.route({
  path: '/health',
  method: 'GET',
  handler: httpAction(async () => Response.json({ ok: true, app: process.env.APP_NAME ?? null })),
});

export default http;
