import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { IntrospectClient, type IntrospectUser } from './introspect.js';

export const PINO_REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-service-token"]',
  '*.password',
  '*.token',
  '*.secret',
];

export interface AltheaAuthenticatedRequest extends FastifyRequest {
  altheaUser?: IntrospectUser;
  altheaSessionId?: string;
}

export function registerAltheaAuth(
  app: FastifyInstance,
  client: IntrospectClient,
): (request: FastifyRequest, reply: FastifyReply) => Promise<void> {
  app.decorateRequest('altheaUser', undefined);
  app.decorateRequest('altheaSessionId', undefined);

  return async function requireAltheaAuth(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    const authHeader = request.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      await reply.status(401).send({ error: 'Unauthorized', message: 'Missing bearer token' });
      return;
    }

    const result = await client.introspect(token);
    if (!result.active || !result.user) {
      await reply.status(401).send({ error: 'Unauthorized', message: 'Invalid or expired session' });
      return;
    }

    const req = request as AltheaAuthenticatedRequest;
    req.altheaUser = result.user;
    req.altheaSessionId = result.sessionId;
  };
}

export function registerGracefulShutdown(
  app: FastifyInstance,
  cleanup?: () => Promise<void> | void,
  pools: pg.Pool[] = [],
): () => void {
  let shuttingDown = false;

  const handler = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    try {
      await app.close();
      if (cleanup) await cleanup();
      await Promise.all(pools.map((pool) => pool.end().catch(() => undefined)));
    } finally {
      process.exitCode = 0;
    }
  };

  process.on('SIGTERM', handler);
  process.on('SIGINT', handler);

  return () => {
    process.off('SIGTERM', handler);
    process.off('SIGINT', handler);
  };
}
