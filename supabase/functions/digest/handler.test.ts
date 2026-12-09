import { describe, expect, it, vi } from 'vitest';
import type { VapidKeys } from '../_shared/webPush';
import { BadSecretError, handleDigest, type DigestDeps, type DueDigest } from './handler';

const KEYS: VapidKeys = { publicKey: 'BPUB', privateKey: 'priv', subject: 'https://example.test' };

const DUE: DueDigest[] = [
  {
    owner_id: 'u1',
    household_id: 'h1',
    digest_date: '2026-12-07',
    items: [{ id: 'milk', name: 'Milk', expires: '2026-12-07' }],
    item_count: 1,
    subscriptions: [
      { id: 'a', endpoint: 'https://push.test/a', p256dh: 'k', auth: 's' },
      { id: 'b', endpoint: 'https://push.test/b', p256dh: 'k', auth: 's' },
    ],
  },
  {
    owner_id: 'u2',
    household_id: 'h2',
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
    cachedSuggestions: vi.fn(async () => new Map()),
    deleteSubscriptions: vi.fn(async () => {}),
    orphanedPhotos: vi.fn(async () => []),
    removePhotos: vi.fn(async () => {}),
    forgetPhotos: vi.fn(async () => {}),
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
    expect(await res.json()).toEqual({
      users: 2,
      sent: 2,
      gone: 1,
      failed: 0,
      recipes: 0,
      photos: 0,
    });
    expect(d.send).toHaveBeenCalledTimes(3);
    expect(d.send).toHaveBeenCalledWith(
      KEYS,
      DUE[0].subscriptions![0],
      expect.objectContaining({ title: '1 item to use soon', url: '/use-soon' }),
    );
    expect(d.deleteSubscriptions).toHaveBeenCalledWith(['b']);
  });

  it('adds a cached recipe that uses the items, and only for that household (Req 10.8)', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const cachedSuggestions = vi.fn(
      async () =>
        new Map([
          [
            'h1',
            [
              {
                created_at: '2026-12-07T10:00:00Z',
                recipes: [
                  {
                    title: 'Rice pudding',
                    source_name: 'RecipeTin Eats',
                    source_url: 'https://www.recipetineats.com/rice-pudding/',
                    uses_items: ['milk'],
                  },
                ],
              },
            ],
          ],
        ]),
    );
    const d = deps({ cachedSuggestions });
    const res = await handleDigest(request('right'), d);
    expect((await res.json()).recipes).toBe(1);
    expect(cachedSuggestions).toHaveBeenCalledWith(['h1', 'h2']);
    expect(d.send).toHaveBeenCalledWith(
      KEYS,
      DUE[0].subscriptions![0],
      expect.objectContaining({ body: 'Today: Milk\nIdea: Rice pudding (RecipeTin Eats)' }),
    );
    expect(d.send).toHaveBeenCalledWith(
      KEYS,
      DUE[1].subscriptions![0],
      expect.objectContaining({ body: 'Soon: Eggs' }),
    );
  });

  it("gives each member of a household the household's recipe idea (task 23)", async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const members: DueDigest[] = [
      { ...DUE[0], owner_id: 'ana', household_id: 'home' },
      {
        ...DUE[0],
        owner_id: 'ben',
        household_id: 'home',
        subscriptions: [{ id: 'c', endpoint: 'https://push.test/c', p256dh: 'k', auth: 's' }],
      },
    ];
    const cachedSuggestions = vi.fn(
      async () =>
        new Map([
          [
            'home',
            [
              {
                created_at: '2026-12-07T10:00:00Z',
                recipes: [
                  {
                    title: 'Rice pudding',
                    source_name: 'RecipeTin Eats',
                    source_url: 'https://www.recipetineats.com/rice-pudding/',
                    uses_items: ['milk'],
                  },
                ],
              },
            ],
          ],
        ]),
    );
    const d = deps({ dueDigests: vi.fn(async () => members), cachedSuggestions });
    const res = await handleDigest(request('right'), d);
    expect((await res.json()).recipes).toBe(2);
    expect(cachedSuggestions).toHaveBeenCalledWith(['home']);
  });

  it('removes photos of deleted items and then forgets them (task 23)', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const paths = ['h1/a-thumb.jpg', 'h1/a.jpg'];
    const d = deps({ orphanedPhotos: vi.fn(async () => paths) });
    const res = await handleDigest(request('right'), d);
    expect((await res.json()).photos).toBe(2);
    expect(d.orphanedPhotos).toHaveBeenCalledWith('right');
    expect(d.removePhotos).toHaveBeenCalledWith(paths);
    expect(d.forgetPhotos).toHaveBeenCalledWith('right', paths);
  });

  it('keeps photos queued when storage refuses, and still sends the digest', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const d = deps({
      orphanedPhotos: vi.fn(async () => ['h1/a-thumb.jpg']),
      removePhotos: vi.fn(async () => Promise.reject(new Error('storage down'))),
    });
    const res = await handleDigest(request('right'), d);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.sent).toBe(2);
    expect(body.photos).toBe(0);
    expect(d.forgetPhotos).not.toHaveBeenCalled();
  });

  it('still sends the digest when the recipe cache cannot be read', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const d = deps({ cachedSuggestions: vi.fn(async () => Promise.reject(new Error('down'))) });
    const res = await handleDigest(request('right'), d);
    expect(res.status).toBe(200);
    expect((await res.json()).sent).toBe(2);
  });

  it('sends nothing when nobody is due', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const d = deps({ dueDigests: vi.fn(async () => []) });
    const res = await handleDigest(request('right'), d);
    expect(await res.json()).toEqual({
      users: 0,
      sent: 0,
      gone: 0,
      failed: 0,
      recipes: 0,
      photos: 0,
    });
    expect(d.send).not.toHaveBeenCalled();
    expect(d.deleteSubscriptions).not.toHaveBeenCalled();
  });

  it('reports a database failure', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const d = deps({ dueDigests: vi.fn(async () => Promise.reject(new Error('down'))) });
    expect((await handleDigest(request('right'), d)).status).toBe(500);
  });
});
