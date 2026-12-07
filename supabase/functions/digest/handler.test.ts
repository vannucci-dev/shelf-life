import { describe, expect, it, vi } from 'vitest';
import type { VapidKeys } from '../_shared/webPush';
import { BadSecretError, handleDigest, type DigestDeps, type DueDigest } from './handler';

const KEYS: VapidKeys = { publicKey: 'BPUB', privateKey: 'priv', subject: 'https://example.test' };

const DUE: DueDigest[] = [
  {
    owner_id: 'u1',
    digest_date: '2026-12-07',
    items: [{ name: 'Milk', expires: '2026-12-07' }],
    item_count: 1,
    subscriptions: [
      { id: 'a', endpoint: 'https://push.test/a', p256dh: 'k', auth: 's' },
      { id: 'b', endpoint: 'https://push.test/b', p256dh: 'k', auth: 's' },
    ],
  },
  {
    owner_id: 'u2',
    digest_date: '2026-12-07',
    items: [{ name: 'Eggs', expires: '2026-12-09' }],
    item_count: 1,
    subscriptions: [{ id: 'c', endpoint: 'https://push.test/c', p256dh: 'k', auth: 's' }],
  },
];

function deps(overrides: Partial<DigestDeps> = {}): DigestDeps {
  return {
    keys: KEYS,
    dueDigests: vi.fn(async (secret: string) => {
      if (secret !== 'right') throw new BadSecretError();
      return DUE;
    }),
    deleteSubscriptions: vi.fn(async () => {}),
    send: vi.fn(async (_k, s) =>
      s.endpoint.endsWith('/a') ? 'sent' : s.endpoint.endsWith('/b') ? 'gone' : 'sent',
    ),
    ...overrides,
  };
}

function request(secret?: string, method = 'POST') {
  return new Request('https://fn.test/digest', {
    method,
    headers: secret ? { 'x-digest-secret': secret } : {},
    body: method === 'POST' ? '{}' : undefined,
  });
}

describe('digest function', () => {
  it('refuses calls without the right secret', async () => {
    expect((await handleDigest(request(), deps())).status).toBe(401);
    expect((await handleDigest(request('wrong'), deps())).status).toBe(401);
  });

  it('only accepts POST', async () => {
    expect((await handleDigest(request('right', 'GET'), deps())).status).toBe(405);
  });

  it('says so when the keys are not set up', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await handleDigest(request('right'), deps({ keys: null }))).status).toBe(503);
  });

  it('sends each due user one message per device and forgets gone devices', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const d = deps();
    const res = await handleDigest(request('right'), d);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ users: 2, sent: 2, gone: 1, failed: 0 });
    expect(d.send).toHaveBeenCalledTimes(3);
    expect(d.send).toHaveBeenCalledWith(
      KEYS,
      DUE[0].subscriptions![0],
      expect.objectContaining({ title: '1 item to use soon', url: '/use-soon' }),
    );
    expect(d.deleteSubscriptions).toHaveBeenCalledWith(['b']);
  });

  it('sends nothing when nobody is due', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const d = deps({ dueDigests: vi.fn(async () => []) });
    const res = await handleDigest(request('right'), d);
    expect(await res.json()).toEqual({ users: 0, sent: 0, gone: 0, failed: 0 });
    expect(d.send).not.toHaveBeenCalled();
    expect(d.deleteSubscriptions).not.toHaveBeenCalled();
  });

  it('reports a database failure', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const d = deps({ dueDigests: vi.fn(async () => Promise.reject(new Error('down'))) });
    expect((await handleDigest(request('right'), d)).status).toBe(500);
  });
});
