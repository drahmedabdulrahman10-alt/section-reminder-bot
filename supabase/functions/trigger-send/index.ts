// Optional Phase 6 function: lets an admin press "ابعت التذكير دلوقتي" in the
// dashboard. It only triggers the GitHub workflow, which runs the real job, so
// the service role key never leaves GitHub and the WhatsApp session is untouched.
//
// Deploy:
//   supabase functions deploy trigger-send --project-ref <ref>
//   supabase secrets set GITHUB_REPO=user/repo GITHUB_TOKEN=ghp_... --project-ref <ref>
// Then set VITE_TRIGGER_SEND_URL in the dashboard build.

import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);

  const authorization = req.headers.get('Authorization') ?? '';
  if (!authorization) return json({ error: 'unauthorized' }, 401);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  if (!supabaseUrl || !anonKey) return json({ error: 'function is not configured' }, 500);

  // The caller's own token, so RLS decides what they can see.
  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
  });
  const { data: userData, error: userError } = await userClient.auth.getUser();
  if (userError || !userData.user) return json({ error: 'unauthorized' }, 401);

  const { data: adminRow } = await userClient
    .from('admins')
    .select('user_id')
    .eq('user_id', userData.user.id)
    .maybeSingle();
  if (!adminRow) return json({ error: 'admins only' }, 403);

  const body = (await req.json().catch(() => ({}))) as { mode?: string; date?: string };
  const mode = ['manual', 'evening', 'morning'].includes(body.mode ?? '') ? body.mode : 'manual';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(body.date ?? '') ? body.date : '';

  const repo = Deno.env.get('GITHUB_REPO');
  const token = Deno.env.get('GITHUB_TOKEN');
  if (!repo || !token) return json({ error: 'GITHUB_REPO / GITHUB_TOKEN are not set' }, 500);

  const response = await fetch(
    `https://api.github.com/repos/${repo}/actions/workflows/reminder.yml/dispatches`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': 'section-reminder-dashboard',
      },
      body: JSON.stringify({
        ref: 'main',
        inputs: { mode, date, dry_run: 'false' },
      }),
    },
  );

  if (!response.ok) {
    const detail = await response.text();
    return json({ error: 'github rejected the dispatch', detail }, 502);
  }

  return json({ ok: true, mode, date: date || null });
});
