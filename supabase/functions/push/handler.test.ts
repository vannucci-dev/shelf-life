import { describe, expect, it, vi } from 'vitest';
import type { VapidKeys } from '../_shared/webPush';
import { handlePush, TEST_MESSAGE, type PushDeps } from './handler';

const KEYS: VapidKeys = { publicKey: 'BPUB', privateKey: 'priv', subject: 'https://example.test' };
const USER = '11111111-1111-4111-8111-111111111111';

function deps(overrides: Partial<PushDeps> = {}): PushDeps {
  return {
    keys: KEYS,
    userFor: vi.fn(async (token: string) => (token === 'good' ? USER : null)),
    listSubscriptions: vi.fn(async () => [
      { id: 'a', endpoint: 'https://push.test/a', p256dh: 'k', auth: 's' },
      { id: 'b', endpoint: 'https://push.test/b', p256dh: 'k', auth: 's' },
      { id: 'c', endpoint: 'https://push.test/c', p256dh: 'k', auth: 's' },
    ]),
    deleteSubscriptions: vi.fn(async () => {}),
    send: vi.fn(async (_k, s) =>
      s.endpoint.endsWith('/a') ? 'sent' : s.endpoint.endsWith('/b') ? 'gone' : 'failed',
    ),
    ...overrides,
  };
}

function request(method: string, body?: unknown, token = 'good') {
  return new Request('https://fn.test/push', {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe('push function', () => {
  it('answers CORS preflights', async () => {
    const res = await handlePush(
      new Request('https://fn.test/push', { method: 'OPTIONS' }),
      deps(),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Methods')).toContain('GET');
  });

  it('refuses callers who are not signed in', async () => {
    expect((await handlePush(request('GET', undefined, 'bad'), deps())).status).toBe(401);
    const noToken = new Request('https://fn.test/push');
    expect((await handlePush(noToken, deps())).status).toBe(401);
  });

  it('returns the public key', async () => {
    const res = await handlePush(request('GET'), deps());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ publicKey: 'BPUB' });
  });

  it('says so when the keys are not set up', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await handlePush(request('GET'), deps({ keys: null }));
    expect(res.status).toBe(503);
  });

  it('sends a test to every device and forgets the ones that are gone', async () => {
    const d = deps();
    const res = await handlePush(request('POST', { action: 'test' }), d);
    expect(await res.json()).toEqual({ sent: 1, gone: 1, failed: 1 });
    expect(d.listSubscriptions).toHaveBeenCalledWith(USER);
    expect(d.send).toHaveBeenCalledWith(KEYS, expect.objectContaining({ id: 'a' }), TEST_MESSAGE);
    expect(d.deleteSubscriptions).toHaveBeenCalledWith(['b']);
  });

  it('does not delete anything when every device answered', async () => {
    const d = deps({ send: vi.fn(async () => 'sent' as const) });
    await handlePush(request('POST', { action: 'test' }), d);
    expect(d.deleteSubscriptions).not.toHaveBeenCalled();
  });

  it('refuses unknown actions, bad JSON and other methods', async () => {
    expect((await handlePush(request('POST', { action: 'digest' }), deps())).status).toBe(400);
    const bad = new Request('https://fn.test/push', {
      method: 'POST',
      headers: { Authorization: 'Bearer good' },
      body: '{',
    });
    expect((await handlePush(bad, deps())).status).toBe(400);
    expect((await handlePush(request('DELETE'), deps())).status).toBe(405);
  });
});
