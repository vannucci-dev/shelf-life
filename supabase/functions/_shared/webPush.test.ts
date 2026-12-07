import { describe, expect, it, vi } from 'vitest';
import {
  decodeBase64Url,
  encryptPayload,
  readVapidKeys,
  sendPush,
  vapidAuthorization,
  type VapidKeys,
} from './webPush';

function b64url(bytes: ArrayBuffer | Uint8Array) {
  return Buffer.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)).toString(
    'base64url',
  );
}

async function newKeyPair() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ]);
  const raw = await crypto.subtle.exportKey('raw', pair.publicKey);
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  return { publicKey: b64url(raw), privateKey: jwk.d! };
}

async function vapidKeys(): Promise<VapidKeys> {
  return { ...(await newKeyPair()), subject: 'https://example.test' };
}

/** A browser-side subscription with real keys, as Safari or Chrome would make. */
async function browserSubscription() {
  const { publicKey } = await newKeyPair();
  return {
    endpoint: 'https://web.push.apple.com/QGx0',
    p256dh: publicKey,
    auth: b64url(crypto.getRandomValues(new Uint8Array(16))),
  };
}

const MESSAGE = { title: 'Shelf Life', body: 'Hello', url: '/use-soon' };

describe('readVapidKeys', () => {
  it('reads both keys and defaults the subject to the app', async () => {
    const { publicKey, privateKey } = await newKeyPair();
    const env = { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: ` ${privateKey}\n` };
    expect(readVapidKeys((n) => env[n as keyof typeof env])).toEqual({
      publicKey,
      privateKey,
      subject: 'https://shelf-life-kohl-mu.vercel.app',
    });
  });

  it('returns null when a key is missing or the wrong size', async () => {
    const { publicKey, privateKey } = await newKeyPair();
    expect(readVapidKeys(() => undefined)).toBeNull();
    expect(readVapidKeys((n) => (n === 'VAPID_PUBLIC_KEY' ? publicKey : undefined))).toBeNull();
    expect(readVapidKeys((n) => (n === 'VAPID_PUBLIC_KEY' ? privateKey : publicKey))).toBeNull();
    expect(readVapidKeys((n) => (n === 'VAPID_PUBLIC_KEY' ? '***' : privateKey))).toBeNull();
  });
});

describe('sendPush', () => {
  it('posts an encrypted message with a VAPID header the public key verifies', async () => {
    const keys = await vapidKeys();
    const subscription = await browserSubscription();
    const fetchImpl = vi.fn(async () => new Response(null, { status: 201 }));

    await expect(sendPush(keys, subscription, MESSAGE, fetchImpl)).resolves.toBe('sent');

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(subscription.endpoint);
    const headers = new Headers(init.headers);
    expect(headers.get('Content-Encoding')).toBe('aes128gcm');
    expect(headers.get('TTL')).toBe(String(12 * 60 * 60));

    expect(headers.get('Authorization')).toMatch(new RegExp(`^vapid t=.+, k=${keys.publicKey}$`));
    expect(new Uint8Array(init.body as ArrayBuffer).length).toBeGreaterThan(86);
  });

  it('reports expired subscriptions as gone', async () => {
    const keys = await vapidKeys();
    const subscription = await browserSubscription();
    for (const status of [404, 410]) {
      const fetchImpl = vi.fn(async () => new Response(null, { status }));
      await expect(sendPush(keys, subscription, MESSAGE, fetchImpl)).resolves.toBe('gone');
    }
  });

  it('reports other refusals and network errors as failed without throwing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const keys = await vapidKeys();
    const subscription = await browserSubscription();
    const refused = vi.fn(async () => new Response('BadJwtToken', { status: 403 }));
    await expect(sendPush(keys, subscription, MESSAGE, refused)).resolves.toBe('failed');
    const offline = vi.fn(async () => {
      throw new TypeError('network down');
    });
    await expect(sendPush(keys, subscription, MESSAGE, offline)).resolves.toBe('failed');
    await expect(
      sendPush(keys, { ...subscription, p256dh: 'not-a-key' }, MESSAGE, refused),
    ).resolves.toBe('failed');
  });
});

describe('encryptPayload', () => {
  it('matches the worked example in RFC 8291', async () => {
    const body = await encryptPayload(
      {
        p256dh:
          'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
        auth: 'BTBZMqHH6r4Tts7J_aSIgg',
      },
      decodeBase64Url('V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24'),
      {
        senderPublic:
          'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
        senderPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
        salt: 'DGv6ra1nlYgDCS1FRnbzlw',
      },
    );
    expect(b64url(body)).toBe(
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml' +
        'mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT' +
        'pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
    );
  });

  it('uses fresh keys and salt for every message', async () => {
    const subscription = await browserSubscription();
    const text = new TextEncoder().encode('same');
    const a = await encryptPayload(subscription, text);
    const b = await encryptPayload(subscription, text);
    expect(b64url(a)).not.toBe(b64url(b));
    expect(a.length).toBe(86 + 4 + 1 + 16);
  });

  it('refuses malformed subscription keys', async () => {
    await expect(
      encryptPayload({ p256dh: 'AAAA', auth: 'BTBZMqHH6r4Tts7J_aSIgg' }, new Uint8Array(1)),
    ).rejects.toThrow('Bad subscription keys');
  });
});

describe('vapidAuthorization', () => {
  it('is a JWT for the push service origin, signed with the private key', async () => {
    const keys = await vapidKeys();
    const now = Date.UTC(2026, 11, 4, 12);
    const header = await vapidAuthorization(keys, 'https://fcm.googleapis.com/fcm/send/x', now);
    const match = /^vapid t=([^,]+), k=(.+)$/.exec(header);
    expect(match).not.toBeNull();
    const [, jwt, k] = match!;
    expect(k).toBe(keys.publicKey);

    const [head, claims, signature] = jwt!.split('.');
    expect(JSON.parse(Buffer.from(head!, 'base64url').toString())).toEqual({
      typ: 'JWT',
      alg: 'ES256',
    });
    expect(JSON.parse(Buffer.from(claims!, 'base64url').toString())).toEqual({
      aud: 'https://fcm.googleapis.com',
      exp: now / 1000 + 12 * 60 * 60,
      sub: 'https://example.test',
    });
    const verifier = await crypto.subtle.importKey(
      'raw',
      Buffer.from(keys.publicKey, 'base64url'),
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
    const valid = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      verifier,
      Buffer.from(signature!, 'base64url'),
      new TextEncoder().encode(`${head}.${claims}`),
    );
    expect(valid).toBe(true);
  });
});
