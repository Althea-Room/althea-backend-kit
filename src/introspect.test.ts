import { describe, expect, it, vi } from 'vitest';
import { BoundedLimiter, IntrospectClient, LimiterRejectedError } from './introspect.js';

describe('IntrospectClient', () => {
  it('deduplicates concurrent single-flight requests and caches hits', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ active: true, user: { id: 'u1' }, sessionId: 's1' }), { status: 200 }),
    );
    const client = new IntrospectClient({
      coreInternalUrl: 'http://127.0.0.1:4000/',
      serviceToken: 'svc-token',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const [a, b] = await Promise.all([client.introspect('tok-1'), client.introspect('tok-1')]);
    expect(a.active).toBe(true);
    expect(b.user?.id).toBe('u1');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const c = await client.introspect('tok-1');
    expect(c.active).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(client.stats().hits).toBe(1);
  });

  it('prevents stale in-flight repopulation when deleteWhere/revokeUser runs', async () => {
    let resolveFetch!: (res: Response) => void;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const client = new IntrospectClient({
      coreInternalUrl: 'http://127.0.0.1:4000',
      serviceToken: 'svc-token',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const pending = client.introspect('tok-race');
    expect(client.revokeUser('u1')).toBe(0);
    resolveFetch(
      new Response(JSON.stringify({ active: true, user: { id: 'u1' }, sessionId: 's1' }), { status: 200 }),
    );

    const res = await pending;
    expect(res.active).toBe(true);
    expect(client.stats().size).toBe(0);
  });

  it('returns inactive on 401/403 without caching', async () => {
    const fetchMock = vi.fn(async () => new Response('unauthorized', { status: 401 }));
    const client = new IntrospectClient({
      coreInternalUrl: 'http://127.0.0.1:4000',
      serviceToken: 'svc-token',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const res = await client.introspect('bad-tok');
    expect(res).toEqual({ active: false });
    expect(client.stats().size).toBe(0);
  });
});

describe('BoundedLimiter', () => {
  it('rejects when queue is full', async () => {
    const limiter = new BoundedLimiter(1, 0, 100);
    let release!: () => void;
    const hold = limiter.run(() => new Promise<void>((r) => { release = r; }));

    await expect(limiter.run(async () => 'x')).rejects.toBeInstanceOf(LimiterRejectedError);
    expect(limiter.stats().rejected).toBe(1);
    release();
    await hold;
  });
});
