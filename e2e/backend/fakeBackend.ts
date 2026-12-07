import type { Page, Request, Route } from '@playwright/test';

/**
 * A fake Supabase for the signed-in E2E flows (task 18).
 *
 * The `mobile-backend` project builds the app against this URL, which never
 * resolves: every request is answered here with `page.route`, so the suite
 * needs no Docker, no hosted project, and never calls Claude, Open Food Facts
 * or a push service. It implements only what the app uses:
 *
 * - Auth: email code sign-in, Google sign-in (the authorize redirect and the
 *   PKCE code exchange), the session's user, token refresh and sign-out.
 * - PostgREST: upsert and `synced_at` pulls on the synced tables, kept in memory
 *   per test, with the server stamping `synced_at` like the real trigger.
 * - Edge functions: `extract`, `barcode/:code`, `recipes` and `push`, each
 *   answering what the test configured and recording what it was sent.
 * - Storage: thumbnail uploads and signed URLs.
 *
 * Service workers are blocked in these specs (see `test.use` in each), because
 * `page.route` doesn't see requests a service worker makes.
 */

export const FAKE_SUPABASE_URL = 'https://fake-supabase.e2e.test';

export const USER = {
  id: '6f1c2c55-3d3e-4b8e-9a51-0c0f6f9a2e11',
  email: 'cook@example.com',
};

/** The signed-in user's household (task 20), answered by `rpc/my_household_id`. */
export const HOUSEHOLD_ID = '0b7e3d4a-2f5c-4c1e-8d9a-6a1b2c3d4e5f';

type Row = Record<string, unknown> & { id: string; synced_at?: string };

export interface FunctionCall {
  name: string;
  method: string;
  body: unknown;
}

export type FunctionReply = { status?: number; json: unknown };

export interface FakeBackendOptions {
  /** Start signed in, with a session already on the device. Default true. */
  signedIn?: boolean;
  /** Answers for edge functions, by name (`extract`, `barcode`, `recipes`, `push`). */
  functions?: Record<string, (call: FunctionCall, path: string) => FunctionReply>;
  /** Whether the Google provider is on. Default false. */
  google?: boolean;
  /** What Google does when the app sends someone there. Default 'allow'. */
  googleAnswer?: 'allow' | 'deny';
}

export interface FakeBackend {
  /** Rows the server holds, by Postgres table name. */
  tables: Map<string, Map<string, Row>>;
  rows(table: string): Row[];
  /** Puts a row on the server as if another device had synced it. */
  insertRemote(table: string, row: Row): void;
  /** Every edge function call so far. */
  calls: FunctionCall[];
  /** When true, every request fails as a network error, like a lost connection. */
  offline: boolean;
  /** Paths of uploaded thumbnails. */
  uploads: string[];
  /** Every visit to `/auth/v1/authorize`, with its query parameters. */
  authorizeRequests: URLSearchParams[];
  /** Bodies of `grant_type=pkce` token requests. */
  codeExchanges: Record<string, unknown>[];
}

function base64url(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

/** An unsigned JWT: the app never verifies it, but supabase-js reads its claims. */
function accessToken(): string {
  const now = Math.floor(Date.now() / 1000);
  return [
    base64url({ alg: 'HS256', typ: 'JWT' }),
    base64url({
      sub: USER.id,
      email: USER.email,
      role: 'authenticated',
      aud: 'authenticated',
      iat: now,
      exp: now + 3600,
    }),
    'e2e-signature',
  ].join('.');
}

function authUser() {
  return {
    id: USER.id,
    aud: 'authenticated',
    role: 'authenticated',
    email: USER.email,
    email_confirmed_at: '2026-01-01T00:00:00Z',
    app_metadata: { provider: 'email', providers: ['email'] },
    user_metadata: {},
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };
}

function session() {
  return {
    access_token: accessToken(),
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    refresh_token: 'e2e-refresh-token',
    user: authUser(),
  };
}

/** supabase-js stores the session under `sb-<first label of the host>-auth-token`. */
const STORAGE_KEY = `sb-${new URL(FAKE_SUPABASE_URL).hostname.split('.')[0]}-auth-token`;

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  'access-control-expose-headers': '*',
};

function json(route: Route, status: number, body: unknown, headers: Record<string, string> = {}) {
  return route.fulfill({
    status,
    headers: { ...CORS, 'content-type': 'application/json', ...headers },
    body: body === undefined ? '' : JSON.stringify(body),
  });
}

function bodyOf(request: Request): unknown {
  const text = request.postData();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** Postgres-style timestamps: microseconds and `+00:00`, strictly increasing. */
function makeClock() {
  let last = 0;
  return () => {
    const now = Math.max(Date.now() * 1000, last + 1);
    last = now;
    const iso = new Date(Math.floor(now / 1000)).toISOString().slice(0, 19);
    const micros = String(now % 1_000_000).padStart(6, '0');
    return `${iso}.${micros}+00:00`;
  };
}

export async function fakeBackend(
  page: Page,
  options: FakeBackendOptions = {},
): Promise<FakeBackend> {
  const { signedIn = true, functions = {}, google = false, googleAnswer = 'allow' } = options;
  const stamp = makeClock();
  const tables = new Map<string, Map<string, Row>>();
  const table = (name: string) => {
    let t = tables.get(name);
    if (!t) tables.set(name, (t = new Map()));
    return t;
  };

  const backend: FakeBackend = {
    tables,
    rows: (name) => [...table(name).values()],
    insertRemote(name, row) {
      table(name).set(row.id, { ...row, synced_at: stamp() });
    },
    calls: [],
    offline: false,
    uploads: [],
    authorizeRequests: [],
    codeExchanges: [],
  };

  if (signedIn) {
    await page.addInitScript(
      ([key, value]) => {
        if (!localStorage.getItem(key!)) localStorage.setItem(key!, value!);
      },
      [STORAGE_KEY, JSON.stringify(session())],
    );
  }

  await page.route(`${FAKE_SUPABASE_URL}/**`, async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    if (backend.offline) return route.abort('internetdisconnected');

    const url = new URL(request.url());
    const path = url.pathname;

    // --- Auth ---------------------------------------------------------------
    if (path === '/auth/v1/otp') return json(route, 200, {});
    if (path === '/auth/v1/verify') {
      const { token } = bodyOf(request) as { token?: string };
      if (token !== '123456') {
        return json(route, 403, { code: 'otp_expired', msg: 'Token has expired or is invalid' });
      }
      return json(route, 200, session());
    }
    if (path === '/auth/v1/settings') {
      return json(route, 200, { external: { email: true, google }, disable_signup: false });
    }
    if (path === '/auth/v1/authorize') {
      // Stands in for Supabase + Google: straight back to the app, as if an account was chosen.
      backend.authorizeRequests.push(url.searchParams);
      const back = new URL(url.searchParams.get('redirect_to')!);
      if (googleAnswer === 'allow') back.searchParams.set('code', 'e2e-oauth-code');
      else {
        back.searchParams.set('error', 'access_denied');
        back.searchParams.set('error_description', 'The user denied the request');
      }
      return route.fulfill({ status: 302, headers: { location: back.toString() } });
    }
    if (path === '/auth/v1/token' && url.searchParams.get('grant_type') === 'pkce') {
      const body = bodyOf(request) as Record<string, unknown>;
      backend.codeExchanges.push(body);
      if (body.auth_code !== 'e2e-oauth-code' || !body.code_verifier) {
        return json(route, 400, { code: 'bad_code_verifier', msg: 'invalid flow state' });
      }
      return json(route, 200, session());
    }
    if (path === '/auth/v1/token') return json(route, 200, session());
    if (path === '/auth/v1/user') return json(route, 200, authUser());
    if (path === '/auth/v1/logout') return route.fulfill({ status: 204, headers: CORS });

    // --- PostgREST ----------------------------------------------------------
    const rest = path.match(/^\/rest\/v1\/(rpc\/)?([a-z_]+)$/);
    if (rest) {
      const [, rpc, name] = rest;
      if (rpc) return json(route, 200, name === 'my_household_id' ? HOUSEHOLD_ID : null);
      const t = table(name!);
      if (request.method() === 'POST') {
        const rows = bodyOf(request) as Row[];
        for (const row of Array.isArray(rows) ? rows : [rows]) {
          const existing = t.get(row.id);
          // keep_newest_write: a late push older than the stored row is ignored.
          if (existing && String(existing.updated_at ?? '') > String(row.updated_at ?? '')) {
            continue;
          }
          t.set(row.id, { ...row, synced_at: stamp() });
        }
        return route.fulfill({ status: 201, headers: CORS });
      }
      if (request.method() === 'DELETE') return route.fulfill({ status: 204, headers: CORS });
      // GET: select=*, synced_at=gt.<cursor>, order=synced_at.asc,id.asc, limit=n
      const after = url.searchParams.get('synced_at')?.replace(/^gt\./, '');
      const limit = Number(url.searchParams.get('limit') ?? '1000');
      const rows = [...t.values()]
        .filter((r) => !after || toMicros(r.synced_at!) > toMicros(after))
        .sort((a, b) => toMicros(a.synced_at!) - toMicros(b.synced_at!) || a.id.localeCompare(b.id))
        .slice(0, limit);
      return json(route, 200, rows);
    }

    // --- Edge functions -----------------------------------------------------
    const fn = path.match(/^\/functions\/v1\/([a-z-]+)(\/.*)?$/);
    if (fn) {
      const [, name, rest = ''] = fn;
      const call: FunctionCall = { name: name!, method: request.method(), body: bodyOf(request) };
      backend.calls.push(call);
      const handler = functions[name!];
      if (!handler) return json(route, 500, { error: `No fake for the ${name} function` });
      const reply = handler(call, decodeURIComponent(rest.replace(/^\//, '')));
      return json(route, reply.status ?? 200, reply.json);
    }

    // --- Storage ------------------------------------------------------------
    const upload = path.match(/^\/storage\/v1\/object\/thumbnails\/(.+)$/);
    if (upload && request.method() === 'POST') {
      backend.uploads.push(upload[1]!);
      return json(route, 200, { Key: `thumbnails/${upload[1]}`, Id: upload[1] });
    }
    const sign = path.match(/^\/storage\/v1\/object\/sign\/thumbnails\/(.+)$/);
    if (sign)
      return json(route, 200, { signedURL: `/object/sign/thumbnails/${sign[1]}?token=e2e` });

    return json(route, 404, { error: `The fake backend has no ${request.method()} ${path}` });
  });

  return backend;
}

/** Orders `…+00:00` timestamps with microseconds, which `Date` would truncate. */
function toMicros(ts: string): number {
  const m = ts.match(/^(.+?)(?:\.(\d+))?(Z|[+-]\d\d:\d\d)$/);
  if (!m) return Date.parse(ts) * 1000;
  const [, whole, frac = '', zone] = m;
  return Date.parse(`${whole}${zone}`) * 1000 + Number(frac.padEnd(6, '0').slice(0, 6));
}
