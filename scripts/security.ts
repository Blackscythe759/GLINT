/**
 * Live security smoke tests for the server-authoritative economy.
 *
 *   node --env-file=.env.local --import tsx scripts/security.ts
 *
 * The script signs in as an anonymous guest, never claims a board name and
 * leaves no leaderboard row behind. It never prints keys.
 */
import { createClient } from '@supabase/supabase-js';
import { createDefaultProfile, ARROW_UPGRADES, getArrowUpgrade } from '../src/game/progression';
import { serverProfileConsistent } from '../src/game/storage';

const url = process.env.VITE_SUPABASE_URL_DEV || process.env.VITE_SUPABASE_URL;
const anon = process.env.VITE_SUPABASE_ANON_KEY_DEV || process.env.VITE_SUPABASE_ANON_KEY;

const results: { name: string; pass: boolean; detail: string }[] = [];
function check(name: string, pass: boolean, detail: string) {
  results.push({ name, pass, detail });
}

function payload(data: unknown): Record<string, unknown> {
  const row = Array.isArray(data) ? data[0] : data;
  return row && typeof row === 'object' ? (row as Record<string, unknown>) : {};
}

function denied(error: { code?: string; message?: string } | null): boolean {
  return !!error && (error.code === '42501' || /permission denied/i.test(error.message ?? ''));
}

async function main() {
  if (!url || !anon) {
    console.log('SKIPPED: set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY (or the _DEV variants).');
    process.exit(0);
  }

  // ------------------------------------------------------------ local deterrent
  const clean = createDefaultProfile();
  check('normal profile passes the local cross-check', serverProfileConsistent(clean), 'fresh profile');

  const freeMax = createDefaultProfile();
  for (const u of ARROW_UPGRADES) freeMax.arrow[u.id] = u.maxLevel;
  freeMax.shards = 100000000;
  freeMax.totalShardsEarned = 0;
  freeMax.unlockedFloor = 200;
  freeMax.clearedFloors = [];
  check(
    'console-style free max save fails the local cross-check',
    !serverProfileConsistent(freeMax),
    `spent ${getArrowUpgrade('edge').maxLevel} levels with 0 earned`,
  );

  // ------------------------------------------------------------ anonymous client
  const anonClient = createClient(url, anon, { auth: { persistSession: false } });

  const noAuthCalls: [string, Record<string, unknown>][] = [
    ['get_profile', {}],
    ['start_run', { p_floor: 1 }],
    ['finish_run', { p_token: crypto.randomUUID(), p_result: {} }],
    ['buy_upgrade', { p_item_id: 'edge' }],
    ['buy_item', { p_item_id: 'abyss' }],
    ['equip', { p_item_id: 'arc_chain' }],
    ['flag_tamper', { p_reason: 'test' }],
    ['get_run_history', { p_limit: 5 }],
    ['claim_name', { p_name: 'SECTEST' }],
  ];
  for (const [fn, args] of noAuthCalls) {
    const { data, error } = await anonClient.rpc(fn, args);
    check(
      `no-auth ${fn}`,
      denied(error) || (!error && payload(data).status === 'auth'),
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

  // ------------------------------------------------------------ direct table access
  const directRead = await guest.from('profiles').select('*');
  check('direct profiles read denied', denied(directRead.error), directRead.error?.message ?? 'returned rows');

  const directWrite = await guest.from('upgrades').insert({ kind: 'arrow', item_id: 'edge', level: 99 });
  check('direct upgrades write denied', denied(directWrite.error), directWrite.error?.message ?? 'accepted');

  const directRuns = await guest.from('runs').select('*');
  check('direct runs read denied', denied(directRuns.error), directRuns.error?.message ?? 'returned rows');

  // ------------------------------------------------------------ profile
  const profile = await guest.rpc('get_profile', { p_device_secret: secret });
  const p0 = payload(profile.data);
  const p0profile = (p0.profile ?? {}) as Record<string, unknown>;
  const p0upgrades = (p0.upgrades ?? {}) as Record<string, number>;
  check('get_profile returns the server profile', !profile.error && p0.status === 'ok', profile.error?.message ?? String(p0.status));
  check('new profile starts at floor 1 with 0 shards', Number(p0profile.unlockedFloor) === 1 && Number(p0profile.shards) === 0, `${p0profile.unlockedFloor}/${p0profile.shards}`);
  check('profile carries an HMAC cache key', typeof p0.cacheKey === 'string' && (p0.cacheKey as string).length >= 32, String(p0.cacheKey).length);

  // ------------------------------------------------------------ run validation
  const earlyFloor = await guest.rpc('start_run', { p_floor: 50, p_device_secret: secret });
  check('start_run on a locked floor rejected', !earlyFloor.error && payload(earlyFloor.data).status === 'invalid', earlyFloor.error?.message ?? String(payload(earlyFloor.data).status));

  const start = await guest.rpc('start_run', { p_floor: 1, p_device_secret: secret });
  const started = payload(start.data);
  const token = typeof started.token === 'string' ? started.token : '';
  check('start_run floor 1 returns a token', !start.error && started.status === 'ok' && token.length > 0, start.error?.message ?? String(started.status));

  const fake = await guest.rpc('finish_run', {
    p_token: crypto.randomUUID(),
    p_result: { cleared: true, kills: 10 },
    p_device_secret: secret,
  });
  check('forged run token rejected', !fake.error && payload(fake.data).status === 'invalid', fake.error?.message ?? String(payload(fake.data).status));

  const instant = await guest.rpc('finish_run', {
    p_token: token,
    p_result: { cleared: true, kills: 10, motes: 10, bestChain: 10 },
    p_device_secret: secret,
  });
  check('instant clear rejected by minimum duration', !instant.error && payload(instant.data).status === 'invalid', instant.error?.message ?? String(payload(instant.data).status));

  const wrongSecret = await guest.rpc('finish_run', {
    p_token: token,
    p_result: { cleared: false, kills: 1 },
    p_device_secret: crypto.randomUUID(),
  });
  check('wrong guest device secret rejected', !wrongSecret.error && payload(wrongSecret.data).status === 'auth', wrongSecret.error?.message ?? String(payload(wrongSecret.data).status));

  // Wait past the floor-1 minimum, then submit a result that also tries to send
  // its own reward. The server must ignore the client payout.
  await new Promise((resolve) => setTimeout(resolve, 9000));
  const finish = await guest.rpc('finish_run', {
    p_token: token,
    p_device_secret: secret,
    p_result: {
      cleared: false,
      flawless: false,
      wasBoss: false,
      wasMiniBoss: false,
      kills: 5,
      motes: 0,
      slicedBullets: 0,
      bestChain: 0,
      maxMult: 1,
      score: 500,
      damageTaken: 0,
      bossDamage: 0,
      reward: 99999999,
      shards: 99999999,
      totalShardsEarned: 99999999,
    },
  });
  const fin = payload(finish.data);
  const finProfile = (fin.profile ?? {}) as Record<string, unknown>;
  const reward = Number(fin.reward ?? -1);
  const shards = Number(finProfile.shards ?? -1);
  check('finish_run accepts a real timed run', !finish.error && fin.status === 'ok', finish.error?.message ?? String(fin.status));
  check('server computes the reward, ignoring the client', reward >= 1 && reward < 1000, String(reward));
  check('server wallet matches the computed reward', shards === reward, `${shards} vs ${reward}`);

  const history = await guest.rpc('get_run_history', { p_limit: 5 });
  const hist = payload(history.data);
  const histRuns = Array.isArray(hist.runs) ? hist.runs : [];
  check(
    'run history lists only the validated run',
    !history.error && hist.status === 'ok' && histRuns.length === 1 && (histRuns[0] as { floor?: number }).floor === 1,
    history.error?.message ?? `${histRuns.length} runs`,
  );

  const replay = await guest.rpc('finish_run', {
    p_token: token,
    p_result: { cleared: false, kills: 1 },
    p_device_secret: secret,
  });
  check('run token is single use', !replay.error && payload(replay.data).status === 'invalid', replay.error?.message ?? String(payload(replay.data).status));

  const jump = await guest.rpc('start_run', { p_floor: 2, p_device_secret: secret });
  check('floor 2 stays locked after a failed floor 1', !jump.error && payload(jump.data).status === 'invalid', jump.error?.message ?? String(payload(jump.data).status));

  // ------------------------------------------------------------ purchases
  const tooPricey = await guest.rpc('buy_upgrade', { p_item_id: 'edge', p_device_secret: secret });
  check('buy_upgrade without enough shards rejected', !tooPricey.error && payload(tooPricey.data).status === 'invalid', tooPricey.error?.message ?? String(payload(tooPricey.data).status));

  const freeSkill = await guest.rpc('buy_upgrade', { p_item_id: 'arc_chain', p_device_secret: secret });
  check('unearned skill cannot be bought', !freeSkill.error && payload(freeSkill.data).status === 'invalid', freeSkill.error?.message ?? String(payload(freeSkill.data).status));

  const freeSkin = await guest.rpc('buy_item', { p_item_id: 'abyss', p_device_secret: secret });
  check('skin without cores or boss clears rejected', !freeSkin.error && payload(freeSkin.data).status === 'invalid', freeSkin.error?.message ?? String(payload(freeSkin.data).status));

  const badEquip = await guest.rpc('equip', { p_item_id: 'ult_omega', p_device_secret: secret });
  check('uneared ultimate cannot be equipped', !badEquip.error && payload(badEquip.data).status === 'invalid', badEquip.error?.message ?? String(payload(badEquip.data).status));

  // ------------------------------------------------------------ removed write path
  const pushed = await guest.rpc('push_save', {
    p_name: 'SECTEST',
    p_save: { shards: 1e8, totalShardsEarned: 1e8 },
    p_device_secret: secret,
  });
  check('generic push_save is gone', !!pushed.error, pushed.error?.message ?? 'still callable');

  const tamper = await guest.rpc('flag_tamper', { p_reason: 'security test' });
  check('tamper flag is recorded server-side', !tamper.error && typeof payload(tamper.data).tamperFlag === 'number', tamper.error?.message ?? String(payload(tamper.data).tamperFlag));

  print();
  process.exit(results.every((r) => r.pass) ? 0 : 1);
}

function print() {
  console.log('\nGLINT server-authoritative economy checks');
  for (const r of results) console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}  (${r.detail})`);
  console.log(`\n${results.filter((r) => r.pass).length}/${results.length} passed`);
  console.log('\nCHECKLIST');
  console.log(`${results.every((r) => r.pass) ? 'PASS' : 'FAIL'}  server wallet, upgrades, runs and leaderboard writes`);
  console.log('ACTION  Supabase Auth: enable sign-in rate limits and CAPTCHA/Turnstile');
  console.log('ACTION  Cloudflare Pages: add a per-IP rate-limit rule for /rest/v1/rpc/*');
  console.log('ACTION  Confirm RAM, MANOJREDDY, JAYESH, SAI, SIDDI, CHINTHAN, KEERTHAN, KAUSHIK before any further data edits');
  console.log('ACTION  Rotate the Supabase service_role key if it was ever placed in client code or a public env var');
  console.log('ACTION  Set VITE_SUPABASE_URL_DEV / VITE_SUPABASE_ANON_KEY_DEV to a separate test project for local dev');
}

void main();
