// Edge function: POST /functions/v1/recipes
// Finds real recipes online that use the user's inventory, with Claude and
// the web search and fetch tools, ranked so that expiring items get used
// first (task 16, Req 10.1–10.5, 10.9, ADR-0006). Every recipe links to its source.
// Signed-in users only, with a per-user rate limit on model calls, because
// every call costs money. Answers are cached per inventory snapshot and
// filter set, shared by the household, and a cache hit costs nothing.
//
// Body: { "items": [...], "filters": { max_minutes, diet, only_have }, "refresh": false,
//         "cache_only": false }
// With "cache_only": true it only reads the cache and answers { recipes: null } on a miss,
// so opening Recipes never costs anything (task 29, design §4.3 step 1).
// Configuration (Supabase secrets):
//   ANTHROPIC_API_KEY           required
//   RECIPES_MODEL               optional, defaults to DEFAULT_MODEL in claude.ts
//   RECIPES_LIMIT_PER_HOUR      optional, default 6
//   RECIPES_LIMIT_PER_DAY       optional, default 20
import Anthropic from '@anthropic-ai/sdk';
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { createClaudeCaller, DEFAULT_MODEL } from './claude.ts';
import { cacheKey, parseRequest, suggestRecipes, type Recipe } from './recipes.ts';

/** Cached answers older than this are not reused: links rot and the kitchen moves on. */
const CACHE_MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;

// Supabase's edge runtime global (Background Tasks).
declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void };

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

const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
const callModel = apiKey
  ? createClaudeCaller(new Anthropic({ apiKey }), Deno.env.get('RECIPES_MODEL') || DEFAULT_MODEL)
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
  const owner = auth.user.id;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Send JSON' }, 400);
  }
  const request = parseRequest(body);
  if (!request.ok) return json({ error: request.error }, 400);

  const key = await cacheKey(request.input);
  if (!request.input.refresh) {
    // The cache is shared by the user's household (task 23).
    const { data: rows, error } = await admin.rpc('read_recipe_suggestions', {
      p_owner: owner,
      p_cache_key: key,
    });
    if (error) console.error('recipe cache read failed', error);
    const cached = (rows as { recipes: unknown; model: string; created_at: string }[] | null)?.[0];
    if (cached && Date.now() - Date.parse(cached.created_at) < CACHE_MAX_AGE_MS) {
      return json({
        recipes: cached.recipes as Recipe[],
        model: cached.model,
        cached: true,
        generated_at: cached.created_at,
      });
    }
  }
  if (request.cacheOnly) return json({ recipes: null, cached: false });

  if (!callModel) {
    console.error('ANTHROPIC_API_KEY is not set');
    return json({ error: 'Recipe suggestions are not set up' }, 503);
  }

  // Counted before the call, so failed and timed-out calls count too: they cost money as well.
  const { data: slot, error: slotError } = await admin.rpc('claim_recipe_slot', {
    p_owner: owner,
    p_per_hour: positiveInt('RECIPES_LIMIT_PER_HOUR', 6),
    p_per_day: positiveInt('RECIPES_LIMIT_PER_DAY', 20),
  });
  if (slotError) {
    console.error('rate limit check failed', slotError);
    return json({ error: 'Recipe suggestions unavailable' }, 503);
  }
  const claim = slot as { allowed: boolean; retry_after_seconds: number };
  if (!claim.allowed) {
    return json({ error: 'Too many requests, try again later' }, 429, {
      'Retry-After': String(claim.retry_after_seconds),
    });
  }

  // The search and the cache write run as a background task, so they finish
  // even if the phone closes the app or drops the connection mid-search: the
  // next visit then gets a cache hit (Req 10.11).
  const work = (async () => {
    const result = await suggestRecipes(callModel, request.input);
    if (result.status !== 'ok') return { result, generatedAt: null };
    const generatedAt = new Date().toISOString();
    const { error } = await admin.rpc('save_recipe_suggestions', {
      p_owner: owner,
      p_cache_key: key,
      p_recipes: result.recipes,
      p_model: result.model,
    });
    if (error) console.error('recipe cache write failed', error);
    return { result, generatedAt };
  })();
  if (typeof EdgeRuntime !== 'undefined') {
    EdgeRuntime.waitUntil(work.catch((e) => console.error('recipe search failed', e)));
  }

  const { result, generatedAt } = await work;
  switch (result.status) {
    case 'ok':
      return json({
        recipes: result.recipes,
        model: result.model,
        cached: false,
        generated_at: generatedAt,
      });
    case 'unusable':
      return json({ error: 'Could not find recipes' }, 422);
    case 'timeout':
      return json({ error: 'Recipe suggestions took too long' }, 504);
    case 'unavailable':
      return json({ error: 'Recipe suggestions unavailable' }, 503);
  }
});
