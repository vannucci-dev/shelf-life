import type { Page, Request, Route, WebSocketRoute } from '@playwright/test';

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
 * - Realtime: the websocket the app listens on for other devices' writes. It
 *   joins channels and, when a row is written (by `insertRemote` or a push),
 *   sends a `postgres_changes` notice for that table, like Supabase Realtime.
 * - Household RPCs (task 22): the user's household, invites, joining an
 *   invite set up with `inviteTo`, and leaving. Joining copies the other
 *   household's rows in (and drops the user's own unless they bring them);
 *   leaving empties the tables, like moving to a new household.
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

export interface FakeHouseholdMember {
  user_id: string;
  name: string;
  role: 'owner' | 'member';
  joined_at: string;
}

export interface FakeHousehold {
  id: string;
  name: string;
  members: FakeHouseholdMember[];
  invites: { code: string; expires_at: string }[];
  removedFrom: string | null;
}

/** Another household with an open invite: its code, name, members and items. */
export interface FakeInvite {
  code: string;
  household: Omit<FakeHousehold, 'invites' | 'removedFrom'>;
  items: Row[];
}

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
  /** How the signed-in user signed in. Default 'email'. */
  provider?: 'email' | 'google';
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
  /** The signed-in user's household. */
  household: FakeHousehold;
  /** An invite to another household that `preview_invite` and `join_household` accept. */
  inviteTo: FakeInvite | null;
  /** Every RPC call so far, with its arguments. */
  rpcCalls: { name: string; args: Record<string, unknown> }[];
  /** Tables the app is listening to over Realtime right now. */
  realtimeTables(): string[];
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

let provider: 'email' | 'google' = 'email';

function authUser() {
  return {
    id: USER.id,
    aud: 'authenticated',
    role: 'authenticated',
    email: USER.email,
    email_confirmed_at: '2026-01-01T00:00:00Z',
    app_metadata: { provider, providers: [provider] },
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
  provider = options.provider ?? 'email';
  const stamp = makeClock();
  const realtime = fakeRealtime();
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
      realtime.changed(name);
    },
    calls: [],
    offline: false,
    uploads: [],
    authorizeRequests: [],
    codeExchanges: [],
    household: {
      id: HOUSEHOLD_ID,
      name: 'Cook’s household',
      members: [
        { user_id: USER.id, name: 'cook', role: 'owner', joined_at: '2026-12-01T09:00:00Z' },
      ],
      invites: [],
      removedFrom: null,
    },
    inviteTo: null,
    rpcCalls: [],
    realtimeTables: () => realtime.tables(),
  };

  const activeItems = () =>
    backend.rows('items').filter((r) => !r.deleted_at && (r.status ?? 'active') === 'active');

  function rpc(name: string, args: Record<string, unknown>): unknown {
    backend.rpcCalls.push({ name, args });
    const h = backend.household;
    const me = h.members.find((m) => m.user_id === USER.id)!;
    const invite = backend.inviteTo;
    const codeMatches = invite && String(args.p_code ?? '').toUpperCase() === invite.code;
    switch (name) {
      case 'my_household_id':
        return h.id;
      case 'my_membership':
        return { household_id: h.id, removed_from: h.removedFrom };
      case 'get_household':
        return {
          id: h.id,
          name: h.name,
          role: me.role,
          members: h.members.map((m) => ({ ...m, is_me: m.user_id === USER.id })),
          invites: me.role === 'owner' ? h.invites : [],
        };
      case 'create_invite': {
        const created = {
          code: 'K7MPQ2',
          expires_at: new Date(Date.now() + 7 * 864e5).toISOString(),
        };
        h.invites = [created, ...h.invites];
        return created;
      }
      case 'revoke_invite':
        h.invites = h.invites.filter((i) => i.code !== args.p_code);
        return null;
      case 'preview_invite':
        if (!codeMatches) return { status: 'invalid', retry_after_seconds: 0 };
        return {
          status: 'ok',
          household_name: invite.household.name,
          members: invite.household.members.map((m) => m.name),
          expires_at: new Date(Date.now() + 864e5).toISOString(),
          can_bring_items: h.members.length === 1,
          my_item_count: activeItems().length,
          leaving_shared: h.members.length > 1,
        };
      case 'join_household': {
        if (!codeMatches) return { status: 'invalid', retry_after_seconds: 0 };
        const bring = args.p_bring_items === true && h.members.length === 1;
        const brought = bring ? backend.rows('items').length : 0;
        if (!bring)
          for (const t of ['items', 'user_product_overrides', 'saved_recipes']) table(t).clear();
        else for (const row of backend.rows('items')) backend.insertRemote('items', row);
        for (const row of invite.items) backend.insertRemote('items', row);
        backend.household = {
          ...invite.household,
          members: [
            ...invite.household.members,
            { user_id: USER.id, name: 'cook', role: 'member', joined_at: new Date().toISOString() },
          ],
          invites: [],
          removedFrom: null,
        };
        return { status: 'joined', household_id: invite.household.id, brought_items: brought };
      }
      case 'leave_household':
        for (const t of ['items', 'user_product_overrides', 'saved_recipes']) table(t).clear();
        backend.household = {
          id: crypto.randomUUID(),
          name: 'Cook’s household',
          members: [
            { user_id: USER.id, name: 'cook', role: 'owner', joined_at: new Date().toISOString() },
          ],
          invites: [],
          removedFrom: null,
        };
        return backend.household.id;
      case 'rename_household':
        h.name = String(args.p_name ?? '');
        return null;
      case 'remove_member':
        h.members = h.members.filter((m) => m.user_id !== args.p_user);
        return null;
      case 'set_display_name': {
        const shown = String(args.p_name ?? '').trim() || 'cook';
        h.members = h.members.map((m) => (m.user_id === USER.id ? { ...m, name: shown } : m));
        return shown;
      }
      default:
        return null;
    }
  }

  if (signedIn) {
    await page.addInitScript(
      ([key, value]) => {
        if (!localStorage.getItem(key!)) localStorage.setItem(key!, value!);
      },
      [STORAGE_KEY, JSON.stringify(session())],
    );
  }

  await page.routeWebSocket(
    `${FAKE_SUPABASE_URL.replace(/^https/, 'wss')}/realtime/v1/websocket**`,
    (ws) => realtime.connect(ws, () => backend.offline),
  );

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
      provider = 'google';
      return json(route, 200, session());
    }
    if (path === '/auth/v1/token') return json(route, 200, session());
    if (path === '/auth/v1/user') return json(route, 200, authUser());
    if (path === '/auth/v1/logout') return route.fulfill({ status: 204, headers: CORS });

    // --- PostgREST ----------------------------------------------------------
    const rest = path.match(/^\/rest\/v1\/(rpc\/)?([a-z_]+)$/);
    if (rest) {
      const [, isRpc, name] = rest;
      if (isRpc)
        return json(route, 200, rpc(name!, (bodyOf(request) as Record<string, unknown>) ?? {}));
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
          realtime.changed(name!);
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

/**
 * Just enough of the Phoenix protocol (vsn 2.0.0, JSON arrays of
 * `[join_ref, ref, topic, event, payload]`) for supabase-js to join a
 * `postgres_changes` channel and receive change notices.
 */
function fakeRealtime() {
  type Binding = { id: number; table: string };
  const channels = new Map<string, { ws: WebSocketRoute; joinRef: string; bindings: Binding[] }>();
  let nextId = 1;

  return {
    connect(ws: WebSocketRoute, offline: () => boolean) {
      ws.onMessage((message) => {
        if (offline()) return void ws.close();
        const [joinRef, ref, topic, event, payload] = JSON.parse(String(message)) as [
          string | null,
          string,
          string,
          string,
          Record<string, unknown>,
        ];
        const reply = (response: unknown) =>
          ws.send(JSON.stringify([joinRef, ref, topic, 'phx_reply', { status: 'ok', response }]));
        if (event === 'heartbeat') return reply({});
        if (event === 'phx_join') {
          const config = (payload.config ?? {}) as {
            postgres_changes?: { event: string; schema: string; table: string }[];
          };
          const filters = (config.postgres_changes ?? []).map((f) => ({ ...f, id: nextId++ }));
          channels.set(topic, {
            ws,
            joinRef: joinRef!,
            bindings: filters.map((f) => ({ id: f.id, table: f.table })),
          });
          return reply({ postgres_changes: filters });
        }
        if (event === 'phx_leave') {
          channels.delete(topic);
          return reply({});
        }
        // access_token and anything else need no answer.
      });
      ws.onClose(() => {
        for (const [topic, channel] of channels) if (channel.ws === ws) channels.delete(topic);
      });
    },

    changed(table: string) {
      for (const [topic, channel] of channels) {
        const ids = channel.bindings.filter((b) => b.table === table).map((b) => b.id);
        if (ids.length === 0) continue;
        const data = {
          schema: 'public',
          table,
          commit_timestamp: new Date().toISOString(),
          type: 'UPDATE',
          columns: [],
          record: {},
          old_record: {},
          errors: null,
        };
        channel.ws.send(
          JSON.stringify([channel.joinRef, null, topic, 'postgres_changes', { ids, data }]),
        );
      }
    },

    tables(): string[] {
      return [...new Set([...channels.values()].flatMap((c) => c.bindings.map((b) => b.table)))];
    },
  };
}

/** Orders `…+00:00` timestamps with microseconds, which `Date` would truncate. */
function toMicros(ts: string): number {
  const m = ts.match(/^(.+?)(?:\.(\d+))?(Z|[+-]\d\d:\d\d)$/);
  if (!m) return Date.parse(ts) * 1000;
  const [, whole, frac = '', zone] = m;
  return Date.parse(`${whole}${zone}`) * 1000 + Number(frac.padEnd(6, '0').slice(0, 6));
}
