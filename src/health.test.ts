import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { registerHealth } from './health.js';
import { createMetricsRegistry, registerMetricsRoute } from './metrics.js';
import { initSentry } from './sentry.js';

describe('health, metrics, and sentry', () => {
  it('serves /health/live, /health/ready, /internal/health/details, and /metrics', async () => {
    const app = Fastify();
    const metrics = createMetricsRegistry('test-svc');
    registerMetricsRoute(app, metrics);
    registerHealth(app, {
      service: 'test-svc',
      checks: { db: async () => true },
    });

    const live = await app.inject({ method: 'GET', url: '/health/live' });
    expect(live.statusCode).toBe(200);
    expect(live.json().status).toBe('live');

    const ready = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toEqual({ status: 'ready', service: 'test-svc', checks: { db: 'ok' } });

    const details = await app.inject({ method: 'GET', url: '/internal/health/details' });
    expect(details.statusCode).toBe(200);
    expect(details.json().service).toBe('test-svc');

    const metricsRes = await app.inject({ method: 'GET', url: '/metrics' });
    expect(metricsRes.statusCode).toBe(200);
    expect(metricsRes.body).toContain('http_requests_total');

    await app.close();
  });

  it('returns 503 on /health/ready when a check fails', async () => {
    const app = Fastify();
    registerHealth(app, {
      service: 'test-svc',
      checks: { db: async () => false },
    });

    const ready = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(ready.statusCode).toBe(503);
    expect(ready.json().status).toBe('unready');
    await app.close();
  });

  it('no-ops initSentry when SENTRY_DSN is unset', () => {
    const handle = initSentry({ service: 'test-svc', dsn: '' });
    expect(handle.enabled).toBe(false);
    expect(() => handle.captureException(new Error('ignored'))).not.toThrow();
  });
});
