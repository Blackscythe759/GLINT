/**
 * Live security smoke tests. Run only against a test Supabase project:
 *
 *   node --env-file=.env.local --import tsx scripts/security.ts
 *
 * The script creates one hidden guest row (floor 0). It never prints keys.
 */
import { createClient } from '@supabase/supabase-js';

const url = process.env.VITE_SUPABASE_URL_DEV || process.env.VITE_SUPABASE_URL;
const anon = process.env.VITE_SUPABASE_ANON_KEY_DEV || process.env.VITE_SUPABASE_ANON_KEY;

const results: { name: string; pass: boolean; detail: string }[] = [];
function check(name: string, pass: boolean, detail: string) {
  results.push({ name, pass, detail });
}

function payload(data: unknown): { status?: string } {
  const row = Array.isArray(data) ? data[0] : data;
  return row && typeof row === 'object' ? (row as { status?: string }) : {};
}

async function main() {
  if (!url || !anon) {
    console.log('SKIPPED: set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY (or the _DEV variants).');
    process.exit(0);
  }

  const anonClient = createClient(url, anon, { auth: { persistSession: false } });

  const noAuthCalls: [string, Record<string, unknown>][] = [
    ['claim_name', { p_name: 'SECTEST' }],
    ['start_run', { p_floor: 1 }],
    ['submit_clear', { p_name: 'SECTEST', p_floor: 1, p_run_token: crypto.randomUUID() }],
    ['push_save', { p_name: 'SECTEST', p_save: {} }],
    ['pull_save', { p_name: 'SECTEST' }],
    ['pull_my_save', {}],
    ['push_play_analysis', { p_analysis: {} }],
    ['pull_play_analysis', {}],
    ['generate_link_code', { p_name: 'SECTEST' }],
    ['claim_via_code', { p_code: 'AAAAAAAAAAAAAAAA' }],
  ];
  for (const [fn, args] of noAuthCalls) {
    const { data, error } = await anonClient.rpc(fn, args);
    const denied = error?.code === '42501' || /permission denied/i.test(error?.message ?? '');
    check(
      `no-auth ${fn}`,
      denied || (!error && payload(data).status === 'auth'),
      error?.message ?? String(payload(data).status),
    );
  }

  const guest = createClient(url, anon, { auth: { persistSession: false } });
  const { error: authError } = await guest.auth.signInAnonymously();
  if (authError) {
    check('anonymous sign-in', false, authError.message);
    print();
    process.exit(1);
  }
  const secret = crypto.randomUUID();
  const name = `SEC${Math.random().toString(36).slice(2, 10).toUpperCase()}`;

  const claimed = await guest.rpc('claim_name', { p_name: name, p_device_secret: secret });
  check('guest can claim a valid name', !claimed.error && payload(claimed.data).status === 'ok', claimed.error?.message ?? String(payload(claimed.data).status));

  const jump = await guest.rpc('submit_clear', {
    p_name: name,
    p_floor: 200,
    p_run_token: crypto.randomUUID(),
    p_device_secret: secret,
    p_stats: {},
  });
  check('floor 200 first clear rejected', !jump.error && payload(jump.data).status === 'invalid', jump.error?.message ?? String(payload(jump.data).status));

  const noToken = await guest.rpc('start_run', { p_floor: 1, p_device_secret: secret });
  check('start_run floor 1 returns token', !noToken.error && payload(noToken.data).status === 'ok', noToken.error?.message ?? String(payload(noToken.data).status));

  const negative = await guest.rpc('push_save', {
    p_name: name,
    p_device_secret: secret,
    p_save: { walletUpdatedAt: Date.now(), shards: -5, totalShardsEarned: -5, shopCurrency: -1 },
  });
  check('negative currency is clamped', !negative.error, negative.error?.message ?? 'accepted and clamped');

  const huge = await guest.rpc('push_save', {
    p_name: name,
    p_device_secret: secret,
    p_save: { walletUpdatedAt: Date.now(), shards: 1e12, totalShardsEarned: 1e12, shopCurrency: 1e12 },
  });
  check('huge currency is clamped', !huge.error, huge.error?.message ?? 'accepted and clamped');

  const pulled = await guest.rpc('pull_save', { p_name: name, p_device_secret: secret });
  const saved = (Array.isArray(pulled.data) ? pulled.data[0] : pulled.data) as { save?: { shards?: number; shopCurrency?: number } } | null;
  const shards = Number(saved?.save?.shards ?? -1);
  const cores = Number(saved?.save?.shopCurrency ?? -1);
  check('stored shards within 0..1e8', shards >= 0 && shards <= 100000000, String(shards));
  check('stored cores within 0..1e5', cores >= 0 && cores <= 100000, String(cores));

  const duplicate = await guest.rpc('claim_name', { p_name: 'RAM', p_device_secret: secret });
  check('claiming another player\'s name rejected', !duplicate.error && payload(duplicate.data).status === 'taken', duplicate.error?.message ?? String(payload(duplicate.data).status));

  const link = await guest.rpc('generate_link_code', { p_name: name, p_device_secret: secret });
  const code = (Array.isArray(link.data) ? link.data[0] : link.data) as { status?: string; code?: string } | null;
  check('link code is 16 characters', code?.status === 'ok' && typeof code.code === 'string' && code.code.length === 16, String(code?.code?.length));
  if (code?.code) {
    const first = await guest.rpc('claim_via_code', { p_code: code.code, p_device_secret: secret });
    const second = await guest.rpc('claim_via_code', { p_code: code.code, p_device_secret: secret });
    check('link code is single use', payload(first.data).status === 'ok' && payload(second.data).status === 'invalid', `${payload(first.data).status}/${payload(second.data).status}`);
  }

  const badSecret = await guest.rpc('pull_save', { p_name: name, p_device_secret: crypto.randomUUID() });
  check('wrong device secret rejected', !badSecret.error && payload(badSecret.data).status === 'auth', badSecret.error?.message ?? String(payload(badSecret.data).status));

  print();
  process.exit(results.every((r) => r.pass) ? 0 : 1);
}

function print() {
  console.log('\nGLINT security checks');
  for (const r of results) console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}  (${r.detail})`);
  console.log(`\n${results.filter((r) => r.pass).length}/${results.length} passed`);
  console.log('\nCHECKLIST');
  console.log(`${results.every((r) => r.pass) ? 'PASS' : 'FAIL'}  database RPC hardening and cheat attempts`);
  console.log('ACTION  Supabase Auth: enable sign-in rate limits and CAPTCHA/Turnstile');
  console.log('ACTION  Cloudflare Pages: add a per-IP rate-limit rule for /rest/v1/rpc/*');
  console.log('ACTION  Confirm RAM, MANOJREDDY, JAYESH, SAI, SIDDI, CHINTHAN, KEERTHAN, KAUSHIK before any further data edits');
  console.log('ACTION  Rotate the Supabase service_role key if it was ever placed in client code or a public env var');
  console.log('ACTION  Set VITE_SUPABASE_URL_DEV / VITE_SUPABASE_ANON_KEY_DEV to a separate test project for local dev');
  console.log('ACTION  Delete this run\'s hidden SEC* guest rows if the script was pointed at production');
}

void main();
