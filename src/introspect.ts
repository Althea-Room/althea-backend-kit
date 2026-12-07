import crypto from 'node:crypto';

export interface IntrospectUser {
  id: string;
  email?: string | null;
  role?: string | null;
  [key: string]: unknown;
}

export interface IntrospectResult {
  active: boolean;
  user?: IntrospectUser;
  sessionId?: string;
  expiresAt?: string;
}

export interface IntrospectClientOptions {
  coreInternalUrl: string;
  serviceToken: string;
  ttlMs?: number;
  jitterMs?: number;
  maxEntries?: number;
  maxConcurrent?: number;
  maxQueue?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface CacheEntry {
  result: IntrospectResult;
  expiresAtMs: number;
  epoch: number;
}

export class LimiterRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LimiterRejectedError';
  }
}

export class BoundedLimiter {
  private active = 0;
  private readonly queue: Array<{
    resolve: () => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];
  private rejectedCount = 0;

  constructor(
    private readonly maxConcurrent = 64,
    private readonly maxQueue = 512,
    private readonly queueTimeoutMs = 5_000,
  ) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.maxConcurrent) {
      if (this.queue.length >= this.maxQueue) {
        this.rejectedCount += 1;
        throw new LimiterRejectedError('Introspect limiter queue full');
      }
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          const idx = this.queue.findIndex((item) => item.resolve === resolve);
          if (idx !== -1) this.queue.splice(idx, 1);
          this.rejectedCount += 1;
          reject(new LimiterRejectedError('Introspect limiter queue timeout'));
        }, this.queueTimeoutMs);
        this.queue.push({ resolve, reject, timer });
      });
    }

    this.active += 1;
    try {
      return await fn();
    } finally {
      this.active -= 1;
      const next = this.queue.shift();
      if (next) {
        clearTimeout(next.timer);
        next.resolve();
      }
    }
  }

  stats() {
    return {
      active: this.active,
      queued: this.queue.length,
      rejected: this.rejectedCount,
    };
  }
}

export class IntrospectClient {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly inflight = new Map<string, { promise: Promise<IntrospectResult>; epoch: number }>();
  private readonly limiter: BoundedLimiter;
  private epoch = 0;
  private hits = 0;
  private misses = 0;

  private readonly ttlMs: number;
  private readonly jitterMs: number;
  private readonly maxEntries: number;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly coreInternalUrl: string;
  private readonly serviceToken: string;

  constructor(options: IntrospectClientOptions) {
    this.coreInternalUrl = options.coreInternalUrl.replace(/\/+$/, '');
    this.serviceToken = options.serviceToken;
    this.ttlMs = options.ttlMs ?? 15_000;
    this.jitterMs = options.jitterMs ?? 2_000;
    this.maxEntries = options.maxEntries ?? 10_000;
    this.timeoutMs = options.timeoutMs ?? 5_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.limiter = new BoundedLimiter(
      options.maxConcurrent ?? 64,
      options.maxQueue ?? 512,
      this.timeoutMs,
    );
  }

  private hashKey(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  async introspect(token: string, signal?: AbortSignal): Promise<IntrospectResult> {
    const key = this.hashKey(token);
    const now = Date.now();
    const cached = this.cache.get(key);
    if (cached && cached.expiresAtMs > now) {
      this.hits += 1;
      return cached.result;
    }
    this.misses += 1;

    const existing = this.inflight.get(key);
    if (existing) {
      return existing.promise;
    }

    const startEpoch = this.epoch;
    const promise = this.limiter.run(async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      const onAbort = () => controller.abort();
      signal?.addEventListener('abort', onAbort, { once: true });

      try {
        const res = await this.fetchImpl(`${this.coreInternalUrl}/internal/v1/auth/introspect`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${this.serviceToken}`,
          },
          body: JSON.stringify({ token }),
          signal: controller.signal,
        });

        if (!res.ok) {
          if (res.status === 401 || res.status === 403) {
            return { active: false };
          }
          throw new Error(`Core introspect returned HTTP ${res.status}`);
        }

        const data = (await res.json()) as IntrospectResult;
        if (data.active && this.epoch === startEpoch) {
          if (this.cache.size >= this.maxEntries) {
            const oldestKey = this.cache.keys().next().value;
            if (oldestKey) this.cache.delete(oldestKey);
          }
          const jitter = Math.floor(Math.random() * (this.jitterMs + 1));
          this.cache.set(key, {
            result: data,
            expiresAtMs: Date.now() + this.ttlMs + jitter,
            epoch: startEpoch,
          });
        }
        return data;
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        this.inflight.delete(key);
      }
    });

    this.inflight.set(key, { promise, epoch: startEpoch });
    return promise;
  }

  /** Epoch-safe invalidation so in-flight requests from before revocation never repopulate stale entries. */
  deleteWhere(predicate: (entry: IntrospectResult) => boolean): number {
    this.epoch += 1;
    let deleted = 0;
    for (const [key, entry] of this.cache.entries()) {
      if (predicate(entry.result)) {
        this.cache.delete(key);
        deleted += 1;
      }
    }
    return deleted;
  }

  revokeUser(userId: string): number {
    return this.deleteWhere((entry) => entry.user?.id === userId);
  }

  clear(): void {
    this.epoch += 1;
    this.cache.clear();
  }

  stats() {
    const total = this.hits + this.misses;
    return {
      size: this.cache.size,
      hits: this.hits,
      misses: this.misses,
      hitRate: total === 0 ? 0 : this.hits / total,
      epoch: this.epoch,
      limiter: this.limiter.stats(),
    };
  }
}
