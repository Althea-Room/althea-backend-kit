import { IntrospectClient, type IntrospectUser } from './introspect.js';

export interface NestExecutionContextLike {
  switchToHttp(): {
    getRequest(): {
      headers: Record<string, string | string[] | undefined>;
      altheaUser?: IntrospectUser;
      altheaSessionId?: string;
    };
  };
}

export class AltheaAuthGuard {
  constructor(private readonly client: IntrospectClient) {}

  async canActivate(context: NestExecutionContextLike): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const raw = req.headers.authorization;
    const header = Array.isArray(raw) ? raw[0] : raw;
    const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) return false;

    const result = await this.client.introspect(token);
    if (!result.active || !result.user) return false;

    req.altheaUser = result.user;
    req.altheaSessionId = result.sessionId;
    return true;
  }
}

export function createNestHealthHandlers(service: string, checkDb: () => Promise<boolean>) {
  return {
    live: () => ({ status: 'live', service, uptime: process.uptime() }),
    ready: async () => {
      const dbOk = await checkDb().catch(() => false);
      return {
        statusCode: dbOk ? 200 : 503,
        body: {
          status: dbOk ? 'ready' : 'unready',
          service,
          checks: { database: dbOk ? 'ok' : 'unhealthy' },
        },
      };
    },
  };
}
