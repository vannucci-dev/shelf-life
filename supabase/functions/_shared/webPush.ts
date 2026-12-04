// Sending Web Push messages (task 14, design §2): VAPID sender authentication
// (RFC 8292) and aes128gcm payload encryption (RFC 8291), written on Web Crypto
// so the same code runs in the Deno edge runtime and in the Node tests. Safari
// only accepts aes128gcm, which ruled out libraries that still send aesgcm.
// Shared by the `push` function (test notifications) and the daily digest (task 15).
//
// Keys come from two Supabase secrets in the usual web-push format, so they
// can be made with `npx web-push generate-vapid-keys` too:
//   VAPID_PUBLIC_KEY   base64url, 65-byte uncompressed P-256 point
//   VAPID_PRIVATE_KEY  base64url, 32-byte private scalar
// The deploy workflow creates them once if they are missing.

export interface VapidKeys {
  publicKey: string;
  privateKey: string;
  /** Who push services can contact about this sender: a mailto: or https: URL. */
  subject: string;
}

export interface StoredSubscription {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushPayload {
  title: string;
  body: string;
  /** The app path to open when the notification is tapped. */
  url: string;
  /** Notifications with the same tag replace each other instead of stacking. */
  tag?: string;
}

/** `gone` means the browser dropped the subscription, so delete it. */
export type SendOutcome = 'sent' | 'gone' | 'failed';

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

const DEFAULT_SUBJECT = 'https://shelf-life-kohl-mu.vercel.app';
/** A reminder that arrives a day late is no use. Push services cap this at 24 h anyway. */
const TTL_SECONDS = 12 * 60 * 60;
const RECORD_SIZE = 4096;

const encoder = new TextEncoder();

export function decodeBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

export function encodeBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

async function hmac(key: Uint8Array<ArrayBuffer>, data: Uint8Array<ArrayBuffer>) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data));
}

/** Reads the VAPID secrets, or returns null when they are missing or malformed. */
export function readVapidKeys(env: (name: string) => string | undefined): VapidKeys | null {
  const publicKey = env('VAPID_PUBLIC_KEY')?.trim();
  const privateKey = env('VAPID_PRIVATE_KEY')?.trim();
  if (!publicKey || !privateKey) return null;
  try {
    const point = decodeBase64Url(publicKey);
    if (point.length !== 65 || point[0] !== 4 || decodeBase64Url(privateKey).length !== 32) {
      return null;
    }
  } catch {
    return null;
  }
  const subject = env('VAPID_SUBJECT')?.trim() || DEFAULT_SUBJECT;
  return { publicKey, privateKey, subject };
}

/** A P-256 private key as a JWK, from its raw public point and private scalar. */
function privateJwk(publicKey: Uint8Array, d: string): JsonWebKey {
  return {
    kty: 'EC',
    crv: 'P-256',
    x: encodeBase64Url(publicKey.slice(1, 33)),
    y: encodeBase64Url(publicKey.slice(33, 65)),
    d,
    ext: true,
  };
}

/** The `Authorization: vapid t=…, k=…` header for one push service (RFC 8292). */
export async function vapidAuthorization(
  keys: VapidKeys,
  endpoint: string,
  now = Date.now(),
): Promise<string> {
  const signingKey = await crypto.subtle.importKey(
    'jwk',
    privateJwk(decodeBase64Url(keys.publicKey), keys.privateKey),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const header = encodeBase64Url(encoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = encodeBase64Url(
    encoder.encode(
      JSON.stringify({
        aud: new URL(endpoint).origin,
        exp: Math.floor(now / 1000) + TTL_SECONDS,
        sub: keys.subject,
      }),
    ),
  );
  // Web Crypto signs ECDSA as raw r || s, which is the JWS ES256 format.
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    signingKey,
    encoder.encode(`${header}.${claims}`),
  );
  return `vapid t=${header}.${claims}.${encodeBase64Url(new Uint8Array(signature))}, k=${keys.publicKey}`;
}

/** Fixed sender keys and salt, only so tests can check against RFC 8291's example. */
export interface EncryptionSeed {
  senderPublic: string;
  senderPrivate: string;
  salt: string;
}

/** Encrypts a payload for one browser as a single aes128gcm record (RFC 8291 §3, RFC 8188). */
export async function encryptPayload(
  subscription: Pick<StoredSubscription, 'p256dh' | 'auth'>,
  plaintext: Uint8Array<ArrayBuffer>,
  seed?: EncryptionSeed,
): Promise<Uint8Array<ArrayBuffer>> {
  const uaPublic = decodeBase64Url(subscription.p256dh);
  const authSecret = decodeBase64Url(subscription.auth);
  if (uaPublic.length !== 65 || authSecret.length < 16) throw new Error('Bad subscription keys');

  let asPublic: Uint8Array<ArrayBuffer>;
  let asPrivate: CryptoKey;
  if (seed) {
    asPublic = decodeBase64Url(seed.senderPublic);
    asPrivate = await crypto.subtle.importKey(
      'jwk',
      privateJwk(asPublic, seed.senderPrivate),
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      ['deriveBits'],
    );
  } else {
    const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
      'deriveBits',
    ]);
    asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
    asPrivate = pair.privateKey;
  }
  const salt = seed ? decodeBase64Url(seed.salt) : crypto.getRandomValues(new Uint8Array(16));

  const uaKey = await crypto.subtle.importKey(
    'raw',
    uaPublic,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, asPrivate, 256),
  );

  // IKM = HKDF(auth_secret, ecdh_secret, "WebPush: info" || 0 || ua_public || as_public, 32)
  const prkKey = await hmac(authSecret, ecdhSecret);
  const keyInfo = concat(encoder.encode('WebPush: info\0'), uaPublic, asPublic);
  const ikm = await hmac(prkKey, concat(keyInfo, new Uint8Array([1])));

  // CEK and nonce, HKDF with the record salt (RFC 8188 §2.2, 2.3).
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, encoder.encode('Content-Encoding: aes128gcm\0\x01'))).slice(0, 16);
  const nonce = (await hmac(prk, encoder.encode('Content-Encoding: nonce\0\x01'))).slice(0, 12);

  // One record, so it ends with the last-record delimiter 0x02 and no padding.
  if (plaintext.length + 1 + 16 > RECORD_SIZE) throw new Error('Push payload too large');
  const aesKey = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: nonce },
      aesKey,
      concat(plaintext, new Uint8Array([2])),
    ),
  );

  const header = new Uint8Array(16 + 4 + 1);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE);
  header[20] = asPublic.length;
  return concat(header, asPublic, ciphertext);
}

/** Sends one message to one device. Never throws. */
export async function sendPush(
  keys: VapidKeys,
  subscription: StoredSubscription,
  payload: PushPayload,
  fetchImpl: Fetch = fetch,
): Promise<SendOutcome> {
  try {
    const body = await encryptPayload(subscription, encoder.encode(JSON.stringify(payload)));
    const response = await fetchImpl(subscription.endpoint, {
      method: 'POST',
      headers: {
        Authorization: await vapidAuthorization(keys, subscription.endpoint),
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: String(TTL_SECONDS),
        Urgency: 'normal',
      },
      body,
    });
    if (response.ok) return 'sent';
    // 404 and 410: the subscription expired or was revoked (RFC 8030 §7.3).
    if (response.status === 404 || response.status === 410) return 'gone';
    console.error('push service refused a message', response.status, await response.text());
    return 'failed';
  } catch (e) {
    console.error('could not send a push message', e);
    return 'failed';
  }
}
