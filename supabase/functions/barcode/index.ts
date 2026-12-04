// Edge function: GET /functions/v1/barcode/:code
// Looks a barcode up in the shared products cache, then on Open Food Facts, and
// caches what it finds (task 11, Req 9.1, ADR-0004). Signed-in users only, so the
// function can't be used as an open proxy to Open Food Facts.
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { lookupBarcode, USER_AGENT, type ProductRow } from './lookup.ts';

/** Open Food Facts usually answers in well under a second; don't keep the user waiting. */
const UPSTREAM_TIMEOUT_MS = 6000;

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
};

function json(body: unknown, status = 200, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json', ...extra },
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'GET') return json({ error: 'Method not allowed' }, 405);

  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) return json({ error: 'Not signed in' }, 401);

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );

  const { data: auth, error: authError } = await admin.auth.getUser(token);
  if (authError || !auth.user) return json({ error: 'Not signed in' }, 401);

  // The path is /barcode/<code> (or /functions/v1/barcode/<code>); the code is the last part.
  const code = new URL(req.url).pathname.split('/').filter(Boolean).pop() ?? '';

  const result = await lookupBarcode(
    {
      async getCached(barcode) {
        const { data, error } = await admin
          .from('products')
          .select('barcode, name, brand, quantity_text, category, source, fetched_at')
          .eq('barcode', barcode)
          .maybeSingle();
        if (error) throw error;
        return data as ProductRow | null;
      },
      async putCached(row) {
        const { error } = await admin.from('products').upsert(row);
        if (error) throw error;
      },
      fetchOpenFoodFacts(url) {
        return fetch(url, {
          headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
          signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
        });
      },
      now: () => new Date().toISOString(),
    },
    code,
  ).catch((e) => {
    console.error('barcode lookup failed', e);
    return { status: 'unavailable' as const };
  });

  switch (result.status) {
    case 'found':
      return json({ product: result.product }, 200, { 'Cache-Control': 'private, max-age=86400' });
    case 'not_found':
      return json({ error: 'Not found' }, 404);
    case 'invalid':
      return json({ error: 'Not a barcode' }, 400);
    case 'unavailable':
      return json({ error: 'Lookup unavailable' }, 503);
  }
});
