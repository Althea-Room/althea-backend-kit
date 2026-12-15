# @althea-room/backend-kit

Shared Fastify, PostgreSQL, health check, Prometheus metrics, Sentry, and Core session introspection primitives for Althea backend services.

## Exports

- **Root (`.`):** `BoundedLimiter`, `IntrospectClient`, `LimiterRejectedError`, `createPool`, `pingPool`, `registerHealth`, `PINO_REDACT_PATHS`, `registerAltheaAuth`, `registerGracefulShutdown`, `createMetricsRegistry`, `registerMetricsRoute`, `initSentry`
- **NestJS (`./nest`):** `AltheaAuthGuard`, `createNestHealthHandlers`

## Health & Metrics Routes

`registerHealth(app, options)` registers:

- `GET /health/live` — liveness probe
- `GET /health/ready` — readiness probe running configured dependency checks
- `GET /internal/health/details` — detailed check status

`registerMetricsRoute(app, registry)` registers `GET /metrics`.

## Local Development & Verification

Requires Node.js `>=22.0.0`.

```bash
npm ci
npm run typecheck
npm test
npm run build
```

Run `npm run ci` to execute `typecheck`, `test`, and `build` together.

## CI & Publishing

- `.github/workflows/ci.yml` runs typechecking, tests, and build checks.
- `.github/workflows/publish.yml` publishes `@althea-room/backend-kit` to GitHub Packages (`https://npm.pkg.github.com`).

## Operations & Incident Prevention

- Keep CI jobs and static analysis scanners bounded with explicit timeouts and concurrency limits so runaway processes cannot exhaust runner host memory.
- Fix issues and document root causes with automated prevention right away.
- Never reboot a host unless strictly necessary; restart the affected service or container first.
- Before deleting anything in a database, verify backups are enabled, recent, and restore-tested.
- See [docs/runbooks/vps-crash-prevention-checklist.md](docs/runbooks/vps-crash-prevention-checklist.md) for container and host resource guardrails.
