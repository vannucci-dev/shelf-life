// Edge function: POST /functions/v1/delete-account
// Deletes the signed-in user's stored files (if they were their household's
// last member) and then their account (task 8, Req 8.3; see deleteAccount.ts).
// The user is taken from the caller's JWT, never from the request body.
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { deleteAccount } from './deleteAccount.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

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

  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) return json({ error: 'Not signed in' }, 401);

  try {
    const result = await deleteAccount(
      {
        async list(bucket, prefix, offset, limit) {
          const { data, error } = await admin.storage.from(bucket).list(prefix, { offset, limit });
          if (error) throw error;
          return data.map((entry) => ({ name: entry.name, id: entry.id ?? null }));
        },
        async remove(bucket, paths) {
          const { error } = await admin.storage.from(bucket).remove(paths);
          if (error) throw error;
        },
        async household(userId) {
          const { data: member, error } = await admin
            .from('household_members')
            .select('household_id')
            .eq('user_id', userId)
            .maybeSingle();
          if (error) throw error;
          if (!member) return null;
          const { count, error: countError } = await admin
            .from('household_members')
            .select('user_id', { count: 'exact', head: true })
            .eq('household_id', member.household_id);
          if (countError) throw countError;
          return { id: member.household_id as string, members: count ?? 1 };
        },
        async deleteUser(userId) {
          const { error } = await admin.auth.admin.deleteUser(userId);
          if (error) throw error;
        },
      },
      data.user.id,
    );
    return json({ deleted: true, ...result });
  } catch (e) {
    console.error('delete-account failed', e);
    return json({ error: 'Could not delete the account. Please try again.' }, 500);
  }
});
