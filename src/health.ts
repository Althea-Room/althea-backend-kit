import type { FastifyInstance } from 'fastify';

export type HealthCheckFn = () => Promise<boolean> | boolean;

export interface RegisterHealthOptions {
  service: string;
  checks?: Record<string, HealthCheckFn>;
  details?: () => Record<string, unknown>;
}

export function registerHealth(app: FastifyInstance, options: RegisterHealthOptions): void {
  app.get('/health/live', async (_request, reply) => {
    return reply.status(200).send({
      status: 'live',
      service: options.service,
      uptime: process.uptime(),
    });
  });

  app.get('/health/ready', async (_request, reply) => {
    const entries = Object.entries(options.checks ?? {});
    const results: Record<string, 'ok' | 'unhealthy'> = {};
    let allHealthy = true;

    for (const [name, check] of entries) {
      let ok = false;
      try {
        ok = Boolean(await check());
      } catch {
        ok = false;
      }
      results[name] = ok ? 'ok' : 'unhealthy';
      if (!ok) allHealthy = false;
    }

    return reply.status(allHealthy ? 200 : 503).send({
      status: allHealthy ? 'ready' : 'unready',
      service: options.service,
      checks: results,
    });
  });

  app.get('/internal/health/details', async (_request, reply) => {
    return reply.status(200).send({
      service: options.service,
      nodeVersion: process.version,
      gitSha: process.env.GIT_SHA ?? 'unknown',
      imageDigest: process.env.IMAGE_DIGEST ?? 'unknown',
      uptimeSeconds: Math.floor(process.uptime()),
      ...(options.details ? options.details() : {}),
    });
  });
}
