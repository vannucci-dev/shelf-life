// Edge function: POST /functions/v1/extract
// Reads products, or just a printed date, from a photo with Claude vision
// (task 12, Req 2.1, 2.3, 2.4, 2.8, 8.1, ADR-0003). Signed-in users only, with a
// per-user rate limit, because every call costs money.
//
// Body: { "mode": "items" | "date", "image": "<base64 JPEG, PNG or WebP>" }
// Configuration (Supabase secrets):
//   ANTHROPIC_API_KEY           required
//   EXTRACT_MODEL               optional, defaults to DEFAULT_MODEL in claude.ts
//   EXTRACT_LIMIT_PER_HOUR      optional, default 30
//   EXTRACT_LIMIT_PER_DAY       optional, default 100
//
// The photo is only held in memory for the call and is never stored (Req 8.1).
import Anthropic from '@anthropic-ai/sdk';
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { createClaudeCaller, DEFAULT_MODEL } from './claude.ts';
import { parseRequest, runExtraction } from './extract.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json', ...extra },
  });
}

function positiveInt(name: string, fallback: number): number {
  const value = Number(Deno.env.get(name));
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

/** Today in the UK, which is where the dates on the packaging are printed. */
function today(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date());
}

const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
const callModel = apiKey
  ? createClaudeCaller(new Anthropic({ apiKey }), Deno.env.get('EXTRACT_MODEL') || DEFAULT_MODEL)
  : null;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) return json({ error: 'Not signed in' }, 401);

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const { data: auth, error: authError } = await admin.auth.getUser(token);
  if (authError || !auth.user) return json({ error: 'Not signed in' }, 401);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Send JSON' }, 400);
  }
  const request = parseRequest(body);
  if (!request.ok) return json({ error: request.error }, request.status);

  if (!callModel) {
    console.error('ANTHROPIC_API_KEY is not set');
    return json({ error: 'Photo reading is not set up' }, 503);
  }

  // Counted before the call, so failed and timed-out calls count too: they cost money as well.
  const { data: slot, error: slotError } = await admin.rpc('claim_extract_slot', {
    p_owner: auth.user.id,
    p_per_hour: positiveInt('EXTRACT_LIMIT_PER_HOUR', 30),
    p_per_day: positiveInt('EXTRACT_LIMIT_PER_DAY', 100),
  });
  if (slotError) {
    console.error('rate limit check failed', slotError);
    return json({ error: 'Photo reading unavailable' }, 503);
  }
  const claim = slot as { allowed: boolean; retry_after_seconds: number };
  if (!claim.allowed) {
    return json({ error: 'Too many photos, try again later' }, 429, {
      'Retry-After': String(claim.retry_after_seconds),
    });
  }

  const result = await runExtraction(callModel, request.input, today());
  switch (result.status) {
    case 'ok':
      return result.mode === 'items'
        ? json({ items: result.items, model: result.model })
        : json({ date: result.date, model: result.model });
    case 'unreadable':
      return json({ error: 'Could not read the photo' }, 422);
    case 'timeout':
      return json({ error: 'Photo reading took too long' }, 504);
    case 'unavailable':
      return json({ error: 'Photo reading unavailable' }, 503);
  }
});
