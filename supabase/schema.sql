-- GLINT complete schema (generated from supabase/migrations).
-- New projects may paste this file once; existing projects should run the numbered migrations in order.
-- Security model: RLS, RPC-only writes, server-authoritative economy, run tokens,
-- guest device secrets, HMAC local cache, tamper flags.

-- GLINT security hardening, part 1: tables, RLS, helper functions.
-- Run with the Supabase CLI or paste into the SQL editor in order.
-- Idempotent: safe to re-run.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- leaderboard
create table if not exists public.leaderboard (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  floor integer not null default 0,
  save jsonb,
  device_secret_hash text,
  link_code_hash text,
  link_code_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.leaderboard add column if not exists save jsonb;
alter table public.leaderboard add column if not exists device_secret_hash text;
alter table public.leaderboard add column if not exists link_code_hash text;
alter table public.leaderboard add column if not exists link_code_expires_at timestamptz;

alter table public.leaderboard drop constraint if exists leaderboard_name_len;
alter table public.leaderboard add constraint leaderboard_name_len check (char_length(name) between 1 and 16);
alter table public.leaderboard drop constraint if exists leaderboard_floor_range;
alter table public.leaderboard add constraint leaderboard_floor_range check (floor between 0 and 200);

create unique index if not exists leaderboard_name_unique on public.leaderboard (name);
create index if not exists leaderboard_floor_idx on public.leaderboard (floor desc, name asc);
create index if not exists leaderboard_user_idx on public.leaderboard (user_id, updated_at desc);

alter table public.leaderboard enable row level security;
revoke all on table public.leaderboard from anon, authenticated;
revoke all on table public.leaderboard from public;

-- ---------------------------------------------------------------- play analysis
create table if not exists public.play_analyses (
  user_id uuid primary key references auth.users (id) on delete cascade,
  analysis jsonb not null default '{}'::jsonb,
  device_secret_hash text,
  updated_at timestamptz not null default now()
);

alter table public.play_analyses add column if not exists device_secret_hash text;

alter table public.play_analyses enable row level security;
revoke all on table public.play_analyses from anon, authenticated;
revoke all on table public.play_analyses from public;

-- ---------------------------------------------------------------- run tokens
create table if not exists public.run_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  floor integer not null check (floor between 1 and 200),
  started_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '15 minutes',
  used_at timestamptz
);

create index if not exists run_tokens_user_idx on public.run_tokens (user_id, started_at desc);
create index if not exists run_tokens_expiry_idx on public.run_tokens (expires_at);

alter table public.run_tokens enable row level security;
revoke all on table public.run_tokens from anon, authenticated;
revoke all on table public.run_tokens from public;

-- ---------------------------------------------------------------- rate limits
create table if not exists public.rate_limits (
  key text primary key,
  window_start timestamptz not null default now(),
  count integer not null default 0
);

alter table public.rate_limits enable row level security;
revoke all on table public.rate_limits from anon, authenticated;
revoke all on table public.rate_limits from public;

-- ---------------------------------------------------------------- helpers
create or replace function public.is_guest()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(((auth.jwt() ->> 'is_anonymous')::boolean), false);
$$;

create or replace function public.sha256_hex(p_value text)
returns text
language sql
immutable
security definer
set search_path = ''
as $$
  select encode(sha256(convert_to(coalesce(p_value, ''), 'UTF8')), 'hex');
$$;

create or replace function public.device_ok(p_user_id uuid, p_hash text, p_secret text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user_id = auth.uid()
    and (
      not public.is_guest()
      or (
        p_secret is not null
        and char_length(p_secret) >= 16
        and (p_hash is null or p_hash = public.sha256_hex(p_secret))
      )
    );
$$;

create or replace function public.check_rate_limit(p_key text, p_limit integer, p_window interval)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_count integer;
begin
  insert into public.rate_limits (key, window_start, count)
    values (p_key, now(), 1)
    on conflict (key) do update
      set count = case
            when public.rate_limits.window_start < now() - p_window then 1
            else public.rate_limits.count + 1
          end,
          window_start = case
            when public.rate_limits.window_start < now() - p_window then now()
            else public.rate_limits.window_start
          end
    returning count into current_count;
  return current_count <= p_limit;
end;
$$;

revoke all on function public.is_guest() from public, anon, authenticated;
revoke all on function public.sha256_hex(text) from public, anon, authenticated;
revoke all on function public.device_ok(uuid, text, text) from public, anon, authenticated;
revoke all on function public.check_rate_limit(text, integer, interval) from public, anon, authenticated;

revoke all on schema public from anon, authenticated;
grant usage on schema public to anon, authenticated;
-- GLINT security hardening, part 2: hardened RPCs.
-- Every function identifies the player from auth.uid(), never from a client-supplied user id.
-- SECURITY DEFINER functions use search_path = '' and fully qualified objects.

drop function if exists public.claim_name(text);
drop function if exists public.submit_clear(text, integer);
drop function if exists public.push_save(text, jsonb);
drop function if exists public.pull_save(text);
drop function if exists public.push_play_analysis(jsonb);
drop function if exists public.pull_play_analysis();
drop function if exists public.generate_link_code(text);
drop function if exists public.claim_via_code(text);
drop function if exists public.start_run(integer, text);

-- ---------------------------------------------------------------- claim_name
create or replace function public.claim_name(p_name text, p_device_secret text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  clean text := upper(btrim(coalesce(p_name, '')));
  existing public.leaderboard%rowtype;
  total integer;
begin
  if uid is null then return jsonb_build_object('status', 'auth'); end if;
  if clean !~ '^[A-Z0-9_]{3,16}$' then return jsonb_build_object('status', 'invalid'); end if;
  if clean ~ '^(ADMIN|OWNER|GLINT|NOOB|MOD|MODERATOR|SUPPORT|SYSTEM|ANONYMOUS|GUEST)$' then
    return jsonb_build_object('status', 'invalid');
  end if;

  select * into existing from public.leaderboard where name = clean;
  if found then
    if existing.user_id = uid then
      if not public.device_ok(existing.user_id, existing.device_secret_hash, p_device_secret) then
        return jsonb_build_object('status', 'auth');
      end if;
      if public.is_guest() and existing.device_secret_hash is null then
        update public.leaderboard
          set device_secret_hash = public.sha256_hex(p_device_secret)
          where id = existing.id;
      end if;
      return jsonb_build_object('status', 'ok', 'name', existing.name, 'floor', existing.floor, 'save', existing.save);
    end if;
    return jsonb_build_object('status', 'taken');
  end if;

  if not public.check_rate_limit('name:' || uid::text, 5, interval '1 hour') then
    return jsonb_build_object('status', 'rate');
  end if;
  select count(*) into total from public.leaderboard;
  if total >= 1000 then return jsonb_build_object('status', 'full'); end if;

  insert into public.leaderboard (user_id, name, floor, device_secret_hash)
    values (uid, clean, 0, case when public.is_guest() then public.sha256_hex(p_device_secret) else null end);
  return jsonb_build_object('status', 'ok', 'name', clean, 'floor', 0);
exception
  when unique_violation then return jsonb_build_object('status', 'taken');
end;
$$;

-- ---------------------------------------------------------------- start_run
create or replace function public.start_run(p_floor integer, p_device_secret text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  f integer := least(200, greatest(1, coalesce(p_floor, 1)));
  existing public.leaderboard%rowtype;
  token_id uuid;
  min_seconds numeric;
begin
  if uid is null then return jsonb_build_object('status', 'auth'); end if;
  if f <> p_floor then return jsonb_build_object('status', 'invalid'); end if;

  select * into existing from public.leaderboard
    where user_id = uid
    order by updated_at desc
    limit 1;
  if found then
    if not public.device_ok(existing.user_id, existing.device_secret_hash, p_device_secret) then
      return jsonb_build_object('status', 'auth');
    end if;
    if f > existing.floor + 1 then return jsonb_build_object('status', 'invalid'); end if;
  elsif f > 1 then
    return jsonb_build_object('status', 'invalid');
  end if;

  if not public.check_rate_limit('start:' || uid::text, 30, interval '1 minute') then
    return jsonb_build_object('status', 'rate');
  end if;

  min_seconds := greatest(8, least(20, 8 + f * 0.06));
  insert into public.run_tokens (user_id, floor, started_at, expires_at)
    values (uid, f, now(), now() + interval '15 minutes')
    returning id into token_id;

  return jsonb_build_object(
    'status', 'ok',
    'token', token_id,
    'floor', f,
    'min_seconds', min_seconds,
    'expires_in', 900
  );
end;
$$;

-- ---------------------------------------------------------------- submit_clear
create or replace function public.submit_clear(
  p_name text,
  p_floor integer,
  p_run_token uuid,
  p_device_secret text default null,
  p_stats jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  clean text := upper(btrim(coalesce(p_name, '')));
  f integer := coalesce(p_floor, 0);
  existing public.leaderboard%rowtype;
  run public.run_tokens%rowtype;
  elapsed numeric;
  min_seconds numeric;
  kills numeric := 0;
  score numeric := 0;
  damage numeric := 0;
begin
  if uid is null then return jsonb_build_object('status', 'auth'); end if;
  if clean !~ '^[A-Z0-9_]{3,16}$' then return jsonb_build_object('status', 'invalid'); end if;
  if f < 1 or f > 200 or p_run_token is null then return jsonb_build_object('status', 'invalid'); end if;

  select * into existing from public.leaderboard where name = clean;
  if not found then return jsonb_build_object('status', 'invalid'); end if;
  if existing.user_id <> uid then return jsonb_build_object('status', 'taken'); end if;
  if not public.device_ok(existing.user_id, existing.device_secret_hash, p_device_secret) then
    return jsonb_build_object('status', 'auth');
  end if;
  if public.is_guest() and existing.device_secret_hash is null then
    update public.leaderboard set device_secret_hash = public.sha256_hex(p_device_secret) where id = existing.id;
  end if;

  select * into run from public.run_tokens where id = p_run_token and user_id = uid;
  if not found or run.used_at is not null or run.floor <> f or run.expires_at <= now() then
    return jsonb_build_object('status', 'invalid');
  end if;

  -- Floors must be sequential: only the next floor (or an already-cleared replay) is allowed.
  if f > 1 and existing.floor < f - 1 then return jsonb_build_object('status', 'invalid'); end if;

  min_seconds := greatest(8, least(20, 8 + f * 0.06));
  elapsed := extract(epoch from (now() - run.started_at));
  if elapsed < min_seconds then return jsonb_build_object('status', 'invalid'); end if;

  if p_stats is not null and jsonb_typeof(p_stats) = 'object' then
    if jsonb_typeof(p_stats->'kills') = 'number' then kills := (p_stats->>'kills')::numeric; end if;
    if jsonb_typeof(p_stats->'score') = 'number' then score := (p_stats->>'score')::numeric; end if;
    if jsonb_typeof(p_stats->'damageTaken') = 'number' then damage := (p_stats->>'damageTaken')::numeric; end if;
  end if;
  if kills < 0 or kills > 5000 or score < 0 or score > 50000000 or damage < 0 or damage > 100000 then
    return jsonb_build_object('status', 'invalid');
  end if;

  if not public.check_rate_limit('clear:' || uid::text, 8, interval '1 minute') then
    return jsonb_build_object('status', 'rate');
  end if;

  update public.run_tokens set used_at = now() where id = run.id and used_at is null;
  if not found then return jsonb_build_object('status', 'invalid'); end if;

  update public.leaderboard
    set floor = greatest(floor, f), updated_at = now()
    where id = existing.id;
  return jsonb_build_object('status', 'ok', 'floor', greatest(existing.floor, f));
end;
$$;

-- ---------------------------------------------------------------- push_save
create or replace function public.push_save(
  p_name text,
  p_save jsonb,
  p_device_secret text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  clean text := upper(btrim(coalesce(p_name, '')));
  existing public.leaderboard%rowtype;
  old_wallet numeric := 0;
  new_wallet numeric := 0;
  shards numeric := 0;
  earned numeric := 0;
  cores numeric := 0;
  unlocked integer := 1;
  cleared jsonb := '[]'::jsonb;
  sanitized jsonb;
begin
  if uid is null then return jsonb_build_object('status', 'auth'); end if;
  if clean !~ '^[A-Z0-9_]{3,16}$' then return jsonb_build_object('status', 'invalid'); end if;
  if p_save is null or jsonb_typeof(p_save) <> 'object' then return jsonb_build_object('status', 'invalid'); end if;

  select * into existing from public.leaderboard where name = clean;
  if not found then return jsonb_build_object('status', 'invalid'); end if;
  if existing.user_id <> uid then return jsonb_build_object('status', 'taken'); end if;
  if not public.device_ok(existing.user_id, existing.device_secret_hash, p_device_secret) then
    return jsonb_build_object('status', 'auth');
  end if;
  if public.is_guest() and existing.device_secret_hash is null then
    update public.leaderboard set device_secret_hash = public.sha256_hex(p_device_secret) where id = existing.id;
  end if;

  if jsonb_typeof(existing.save->'walletUpdatedAt') = 'number' then
    old_wallet := (existing.save->>'walletUpdatedAt')::numeric;
  end if;
  if jsonb_typeof(p_save->'walletUpdatedAt') = 'number' then
    new_wallet := (p_save->>'walletUpdatedAt')::numeric;
  end if;
  new_wallet := least(9007199254740991, greatest(0, new_wallet));
  if new_wallet < old_wallet then return jsonb_build_object('status', 'stale'); end if;

  if jsonb_typeof(p_save->'shards') = 'number' then shards := (p_save->>'shards')::numeric; end if;
  if jsonb_typeof(p_save->'totalShardsEarned') = 'number' then earned := (p_save->>'totalShardsEarned')::numeric; end if;
  if jsonb_typeof(p_save->'shopCurrency') = 'number' then cores := (p_save->>'shopCurrency')::numeric; end if;
  if jsonb_typeof(p_save->'unlockedFloor') = 'number' then unlocked := (p_save->>'unlockedFloor')::int; end if;

  shards := least(100000000, greatest(0, shards));
  earned := least(100000000, greatest(0, earned));
  if shards > earned then shards := earned; end if;
  cores := least(100000, greatest(0, cores));
  unlocked := least(200, greatest(1, least(existing.floor + 1, unlocked)));

  -- Reject impossible nested levels rather than silently trusting the client.
  if exists (
    select 1 from jsonb_each_text(coalesce(p_save->'arrow', '{}'::jsonb)) e
    where e.key not in ('edge','thruster','hull','wings','magnet','breaker','force','precision','overcharge','overdrive','capacitor','aegis','aerodynamics','siphon','shred')
      or (case when e.value ~ '^[0-9]+$' then e.value::int else 999 end) > 12
  ) then return jsonb_build_object('status', 'invalid'); end if;
  if exists (
    select 1 from jsonb_each_text(coalesce(p_save->'arrow', '{}'::jsonb)) e
    where e.key in ('hull','aegis')
      and (case when e.value ~ '^[0-9]+$' then e.value::int else 999 end) > 8
  ) then return jsonb_build_object('status', 'invalid'); end if;
  if exists (
    select 1 from jsonb_each_text(coalesce(p_save->'skills', '{}'::jsonb)) e
    where e.key not in ('arc_chain','seeker_wisps','afterburn','shadow_step','time_dilation','molten_heart','tidal_guard','phoenix_rebirth','railstorm','eclipse_heart','rift_step','quantum_guard','iron_will','void_siphon','storm_call','frost_aura','blood_pact','crystal_shield','shadow_cloak','abyss_heart')
      or (case when e.value ~ '^[0-9]+$' then e.value::int else 999 end) > 10
  ) then return jsonb_build_object('status', 'invalid'); end if;
  if exists (
    select 1 from jsonb_each_text(coalesce(p_save->'ultimates', '{}'::jsonb)) e
    where e.key not in ('ult_starfall','ult_singularity','ult_cathedral','ult_judgement','ult_rift','ult_chronos','ult_apocalypse','ult_omega','ult_phase','ult_teleport')
      or (case when e.value ~ '^[0-9]+$' then e.value::int else 999 end) > 7
  ) then return jsonb_build_object('status', 'invalid'); end if;
  if jsonb_typeof(p_save->'ownedSkins') = 'array' then
    if exists (
      select 1 from jsonb_array_elements_text(p_save->'ownedSkins') s
      where s.value not in ('default','ember','cyan','violet','jade','rose','solar','frost','void','aurum')
    ) then return jsonb_build_object('status', 'invalid'); end if;
  end if;

  if jsonb_typeof(p_save->'clearedFloors') = 'array' then
    select coalesce(jsonb_agg(f), '[]'::jsonb) into cleared
    from (
      select distinct value::int as f
      from jsonb_array_elements_text(p_save->'clearedFloors')
      where value ~ '^[0-9]{1,3}$' and value::int between 1 and existing.floor
    ) x;
  end if;

  sanitized := p_save || jsonb_build_object(
    'walletUpdatedAt', new_wallet,
    'shards', shards,
    'totalShardsEarned', earned,
    'shopCurrency', cores,
    'unlockedFloor', unlocked,
    'selectedFloor', least(200, greatest(1, coalesce((p_save->>'selectedFloor')::int, 1))),
    'bestFloor', least(200, greatest(1, least(existing.floor, coalesce((p_save->>'bestFloor')::int, 1)))),
    'bestScore', least(50000000, greatest(0, coalesce((p_save->>'bestScore')::numeric, 0))),
    'clearedFloors', cleared
  );

  update public.leaderboard
    set save = sanitized, updated_at = now()
    where id = existing.id;
  return jsonb_build_object('status', 'ok');
exception
  when invalid_text_representation or numeric_value_out_of_range then
    return jsonb_build_object('status', 'invalid');
end;
$$;

-- ---------------------------------------------------------------- pulls
create or replace function public.pull_my_save()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  existing public.leaderboard%rowtype;
begin
  if uid is null then return jsonb_build_object('status', 'auth'); end if;
  select * into existing from public.leaderboard
    where user_id = uid
    order by updated_at desc
    limit 1;
  if not found then return jsonb_build_object('status', 'empty'); end if;
  return jsonb_build_object('status', 'ok', 'name', existing.name, 'floor', existing.floor, 'save', existing.save);
end;
$$;

create or replace function public.pull_save(p_name text, p_device_secret text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  clean text := upper(btrim(coalesce(p_name, '')));
  existing public.leaderboard%rowtype;
begin
  if uid is null then return jsonb_build_object('status', 'auth'); end if;
  if clean !~ '^[A-Z0-9_]{3,16}$' then return jsonb_build_object('status', 'invalid'); end if;
  select * into existing from public.leaderboard where name = clean;
  if not found then return jsonb_build_object('status', 'invalid'); end if;
  if existing.user_id <> uid then return jsonb_build_object('status', 'taken'); end if;
  if not public.device_ok(existing.user_id, existing.device_secret_hash, p_device_secret) then
    return jsonb_build_object('status', 'auth');
  end if;
  return jsonb_build_object('status', 'ok', 'save', existing.save, 'floor', existing.floor);
end;
$$;

-- ---------------------------------------------------------------- play analysis
create or replace function public.push_play_analysis(p_analysis jsonb, p_device_secret text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  existing public.play_analyses%rowtype;
  hash text;
begin
  if uid is null then return jsonb_build_object('status', 'auth'); end if;
  if p_analysis is null or jsonb_typeof(p_analysis) <> 'object' or pg_column_size(p_analysis) > 65536 then
    return jsonb_build_object('status', 'invalid');
  end if;
  hash := public.sha256_hex(p_device_secret);

  select * into existing from public.play_analyses where user_id = uid;
  if found and public.is_guest() and existing.device_secret_hash is not null
    and existing.device_secret_hash <> hash then
    return jsonb_build_object('status', 'auth');
  end if;

  insert into public.play_analyses (user_id, analysis, device_secret_hash, updated_at)
    values (uid, p_analysis, case when public.is_guest() then hash else null end, now())
    on conflict (user_id) do update
      set analysis = excluded.analysis,
          device_secret_hash = coalesce(public.play_analyses.device_secret_hash, excluded.device_secret_hash),
          updated_at = now();
  return jsonb_build_object('status', 'ok');
end;
$$;

create or replace function public.pull_play_analysis(p_device_secret text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  existing public.play_analyses%rowtype;
begin
  if uid is null then return jsonb_build_object('status', 'auth'); end if;
  select * into existing from public.play_analyses where user_id = uid;
  if not found then return jsonb_build_object('status', 'empty'); end if;
  if public.is_guest() and existing.device_secret_hash is not null
    and existing.device_secret_hash <> public.sha256_hex(p_device_secret) then
    return jsonb_build_object('status', 'auth');
  end if;
  return jsonb_build_object('status', 'ok', 'analysis', existing.analysis);
end;
$$;

-- ---------------------------------------------------------------- link codes
create or replace function public.generate_link_code(p_name text, p_device_secret text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  clean text := upper(btrim(coalesce(p_name, '')));
  existing public.leaderboard%rowtype;
  code text;
begin
  if uid is null then return jsonb_build_object('status', 'auth'); end if;
  if clean !~ '^[A-Z0-9_]{3,16}$' then return jsonb_build_object('status', 'invalid'); end if;
  select * into existing from public.leaderboard where name = clean;
  if not found then return jsonb_build_object('status', 'invalid'); end if;
  if existing.user_id <> uid then return jsonb_build_object('status', 'taken'); end if;
  if not public.device_ok(existing.user_id, existing.device_secret_hash, p_device_secret) then
    return jsonb_build_object('status', 'auth');
  end if;
  if not public.check_rate_limit('linkgen:' || uid::text, 5, interval '1 hour') then
    return jsonb_build_object('status', 'rate');
  end if;

  code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 16));
  update public.leaderboard
    set link_code_hash = public.sha256_hex(code),
        link_code_expires_at = now() + interval '5 minutes',
        updated_at = now()
    where id = existing.id;
  return jsonb_build_object('status', 'ok', 'code', code, 'expires_in', 300);
end;
$$;

create or replace function public.claim_via_code(p_code text, p_device_secret text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  code text := upper(btrim(coalesce(p_code, '')));
  existing public.leaderboard%rowtype;
begin
  if uid is null then return jsonb_build_object('status', 'auth'); end if;
  if code !~ '^[A-F0-9]{16}$' then return jsonb_build_object('status', 'invalid'); end if;

  select * into existing from public.leaderboard
    where link_code_hash = public.sha256_hex(code)
      and link_code_expires_at is not null
      and link_code_expires_at > now();
  if not found then
    perform public.check_rate_limit('linkfail:' || uid::text, 5, interval '1 hour');
    return jsonb_build_object('status', 'invalid');
  end if;
  if not public.check_rate_limit('linkclaim:' || uid::text, 5, interval '1 hour') then
    return jsonb_build_object('status', 'rate');
  end if;

  update public.leaderboard
    set user_id = uid,
        link_code_hash = null,
        link_code_expires_at = null,
        device_secret_hash = case when public.is_guest() then public.sha256_hex(p_device_secret) else device_secret_hash end,
        updated_at = now()
    where id = existing.id;
  return jsonb_build_object('status', 'ok', 'name', existing.name, 'floor', existing.floor, 'save', existing.save);
end;
$$;

-- ---------------------------------------------------------------- public board
create or replace function public.get_board()
returns table (name text, floor integer)
language sql
stable
security definer
set search_path = ''
as $$
  select l.name, l.floor
  from public.leaderboard l
  where l.floor > 0
  order by l.floor desc, l.name asc
  limit 1000;
$$;

-- ---------------------------------------------------------------- permissions
revoke all on function public.claim_name(text, text) from public, anon, authenticated;
revoke all on function public.start_run(integer, text) from public, anon, authenticated;
revoke all on function public.submit_clear(text, integer, uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.push_save(text, jsonb, text) from public, anon, authenticated;
revoke all on function public.pull_my_save() from public, anon, authenticated;
revoke all on function public.pull_save(text, text) from public, anon, authenticated;
revoke all on function public.push_play_analysis(jsonb, text) from public, anon, authenticated;
revoke all on function public.pull_play_analysis(text) from public, anon, authenticated;
revoke all on function public.generate_link_code(text, text) from public, anon, authenticated;
revoke all on function public.claim_via_code(text, text) from public, anon, authenticated;
revoke all on function public.get_board() from public, anon, authenticated;

grant execute on function public.claim_name(text, text) to authenticated;
grant execute on function public.start_run(integer, text) to authenticated;
grant execute on function public.submit_clear(text, integer, uuid, text, jsonb) to authenticated;
grant execute on function public.push_save(text, jsonb, text) to authenticated;
grant execute on function public.pull_my_save() to authenticated;
grant execute on function public.pull_save(text, text) to authenticated;
grant execute on function public.push_play_analysis(jsonb, text) to authenticated;
grant execute on function public.pull_play_analysis(text) to authenticated;
grant execute on function public.generate_link_code(text, text) to authenticated;
grant execute on function public.claim_via_code(text, text) to authenticated;
grant execute on function public.get_board() to anon, authenticated;
-- Remove the known fake leaderboard entry.
-- Other historical rows are intentionally left untouched for owner confirmation.
-- Review them with the query at the bottom of this file before deleting anything.

delete from public.leaderboard
where upper(btrim(name)) = 'NOOB';

-- Optional audit: rows that deserve a manual look. This does not delete anything.
-- select name, floor, updated_at,
--        save->>'walletUpdatedAt' as wallet_updated,
--        save->>'shards' as shards,
--        save->>'totalShardsEarned' as total_earned,
--        save->>'shopCurrency' as cores
-- from public.leaderboard
-- where floor >= 190 or name in ('RAM','MANOJREDDY','JAYESH','SAI','SIDDI','CHINTHAN','KEERTHAN','KAUSHIK')
-- order by floor desc, name;
-- GLINT server-authoritative economy.
-- The wallet, upgrades, unlocks and leaderboard floor are written only here.
-- Clients may read their profile through get_profile() and mutate it only
-- through validated RPCs. auth.uid() identifies the player; no RPC accepts a
-- client-supplied user id.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- config
create table if not exists public.server_config (
  key text primary key,
  value text not null
);
alter table public.server_config enable row level security;
revoke all on table public.server_config from public, anon, authenticated;

insert into public.server_config (key, value)
values ('cache_pepper', replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''))
on conflict (key) do nothing;

-- ---------------------------------------------------------------- profiles
create table if not exists public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  name text,
  shards bigint not null default 0 check (shards between 0 and 100000000),
  total_shards_earned bigint not null default 0 check (total_shards_earned between 0 and 100000000),
  shop_currency integer not null default 0 check (shop_currency between 0 and 100000),
  unlocked_floor integer not null default 1 check (unlocked_floor between 1 and 200),
  cleared_floors integer[] not null default '{}',
  best_score bigint not null default 0 check (best_score between 0 and 50000000),
  stats jsonb not null default '{}'::jsonb,
  equipped_skills text[] not null default '{}',
  equipped_ultimate text,
  skin text not null default 'default',
  owned_skins text[] not null default '{default}',
  achievements text[] not null default '{}',
  device_secret_hash text,
  tamper_flag integer not null default 0,
  hidden boolean not null default false,
  wallet_updated_at bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles add column if not exists hidden boolean not null default false;
alter table public.profiles add column if not exists tamper_flag integer not null default 0;

alter table public.profiles enable row level security;
revoke all on table public.profiles from public, anon, authenticated;

-- ---------------------------------------------------------------- upgrades
create table if not exists public.upgrades (
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('arrow', 'skill', 'ultimate')),
  item_id text not null,
  level integer not null default 0 check (level between 0 and 12),
  primary key (user_id, kind, item_id)
);

alter table public.upgrades enable row level security;
revoke all on table public.upgrades from public, anon, authenticated;

-- ---------------------------------------------------------------- run history
create table if not exists public.runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  floor integer not null check (floor between 1 and 200),
  started_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 minutes',
  finished_at timestamptz,
  cleared boolean,
  result jsonb,
  reward integer,
  status text not null default 'open' check (status in ('open', 'finished', 'expired'))
);

create index if not exists runs_user_idx on public.runs (user_id, started_at desc);
create index if not exists runs_open_idx on public.runs (user_id, floor) where status = 'open';
alter table public.runs enable row level security;
revoke all on table public.runs from public, anon, authenticated;

-- ---------------------------------------------------------------- catalogs
create table if not exists public.upgrade_catalog (
  kind text not null check (kind in ('arrow', 'skill', 'ultimate')),
  item_id text not null,
  max_level integer not null,
  costs integer[] not null,
  unlock_floor integer not null default 0,
  primary key (kind, item_id)
);
create unique index if not exists upgrade_catalog_item_unique on public.upgrade_catalog (item_id);
alter table public.upgrade_catalog enable row level security;
revoke all on table public.upgrade_catalog from public, anon, authenticated;

insert into public.upgrade_catalog (kind, item_id, max_level, costs, unlock_floor) values
  ('arrow','edge',12,'{65,110,185,280,410,575,800,1090}',0),
  ('arrow','thruster',12,'{70,130,215,310,455,640,895,1200}',0),
  ('arrow','hull',8,'{105,210,370,590,895}',0),
  ('arrow','wings',12,'{55,105,170,255,375,530,735,1010}',0),
  ('arrow','magnet',12,'{55,95,160,240,350,495,690,945}',0),
  ('arrow','breaker',12,'{80,150,255,400,600,865}',0),
  ('arrow','force',12,'{75,135,220,320,465,660,920,1250}',0),
  ('arrow','precision',12,'{60,115,190,285,420,595,830,1140}',0),
  ('arrow','overcharge',12,'{55,100,170,250,365,515,720,990}',0),
  ('arrow','overdrive',12,'{70,120,190,280,400,560,760,1000,1300,1650,2050,2500}',0),
  ('arrow','capacitor',12,'{75,125,195,290,410,575,785,1030,1330,1680,2080,2530}',0),
  ('arrow','aegis',8,'{80,135,205,300,425,590,800,1045,1345,1700,2105,2560}',0),
  ('arrow','aerodynamics',12,'{65,110,175,260,375,530,725,960,1245,1580,1965,2400}',0),
  ('arrow','siphon',12,'{60,105,170,250,360,510,700,930,1210,1540,1920,2350}',0),
  ('arrow','shred',12,'{85,145,215,315,445,615,825,1075,1375,1725,2125,2575}',0),
  ('skill','arc_chain',10,'{0,145,240,385,575}',10),
  ('skill','seeker_wisps',10,'{0,175,290,450,655}',20),
  ('skill','afterburn',10,'{0,210,335,510,735}',30),
  ('skill','shadow_step',10,'{0,240,385,575,815}',40),
  ('skill','time_dilation',10,'{0,270,430,640,895}',0),
  ('skill','molten_heart',10,'{0,305,480,705,975}',60),
  ('skill','tidal_guard',10,'{0,335,530,770,1055}',70),
  ('skill','phoenix_rebirth',10,'{0,370,575,830,1135}',80),
  ('skill','railstorm',10,'{0,400,625,895,1215}',90),
  ('skill','eclipse_heart',10,'{0,575,865,1185,1535}',0),
  ('skill','rift_step',10,'{0,420,650,900,1200}',110),
  ('skill','quantum_guard',10,'{0,450,690,950,1280}',120),
  ('skill','iron_will',10,'{0,480,730,1000,1350}',130),
  ('skill','void_siphon',10,'{0,510,770,1050,1420}',140),
  ('skill','storm_call',10,'{0,540,810,1100,1490}',150),
  ('skill','frost_aura',10,'{0,570,850,1150,1560}',160),
  ('skill','blood_pact',10,'{0,600,900,1220,1650}',170),
  ('skill','crystal_shield',10,'{0,630,940,1280,1720}',180),
  ('skill','shadow_cloak',10,'{0,660,980,1340,1800}',190),
  ('skill','abyss_heart',10,'{0,700,1040,1420,1900}',200),
  ('ultimate','ult_starfall',7,'{0,350,545,770,1040}',0),
  ('ultimate','ult_singularity',7,'{0,415,640,895,1200}',0),
  ('ultimate','ult_cathedral',7,'{0,480,735,1025,1360}',0),
  ('ultimate','ult_judgement',7,'{0,545,830,1150,1520}',0),
  ('ultimate','ult_rift',7,'{0,600,900,1250,1650}',0),
  ('ultimate','ult_chronos',7,'{0,660,980,1350,1800}',0),
  ('ultimate','ult_apocalypse',7,'{0,720,1080,1480,1950}',0),
  ('ultimate','ult_omega',7,'{0,780,1180,1600,2100}',0),
  ('ultimate','ult_phase',7,'{0,620,920,1280,1700}',0),
  ('ultimate','ult_teleport',7,'{0,700,1040,1420,1900}',0)
on conflict (kind, item_id) do update
  set max_level = excluded.max_level, costs = excluded.costs, unlock_floor = excluded.unlock_floor;

create table if not exists public.skin_catalog (
  item_id text primary key,
  cost integer not null,
  unlock_bosses integer not null default 0,
  ultimate_id text not null
);
alter table public.skin_catalog enable row level security;
revoke all on table public.skin_catalog from public, anon, authenticated;

insert into public.skin_catalog (item_id, cost, unlock_bosses, ultimate_id) values
  ('default',0,0,'ult_starfall'),
  ('abyss',8,4,'ult_rift'),
  ('singularity',16,8,'ult_singularity'),
  ('cathedral',24,12,'ult_cathedral'),
  ('solar',32,16,'ult_chronos'),
  ('judgement',40,20,'ult_judgement'),
  ('void',48,24,'ult_apocalypse'),
  ('omega',56,28,'ult_omega'),
  ('phase',64,32,'ult_phase'),
  ('teleport',72,36,'ult_teleport')
on conflict (item_id) do update
  set cost = excluded.cost, unlock_bosses = excluded.unlock_bosses, ultimate_id = excluded.ultimate_id;

create table if not exists public.tome_catalog (
  item_id text primary key,
  cost integer not null
);
alter table public.tome_catalog enable row level security;
revoke all on table public.tome_catalog from public, anon, authenticated;

insert into public.tome_catalog (item_id, cost) values
  ('rift_step',10),('quantum_guard',12),('iron_will',14),('abyss_heart',20)
on conflict (item_id) do update set cost = excluded.cost;

-- ---------------------------------------------------------------- helpers
create or replace function public.safe_num(p_value text, p_default numeric default 0)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select case
    when coalesce(p_value, '') ~ '^-?[0-9]+(\.[0-9]+)?$' then p_value::numeric
    else p_default
  end;
$$;

create or replace function public.next_cost(p_costs integer[], p_level integer)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case
    when p_level < coalesce(array_length(p_costs, 1), 0)
      then p_costs[p_level + 1]
    else round(
      p_costs[array_length(p_costs, 1)]::numeric *
      power(1.35, p_level - array_length(p_costs, 1) + 1)
    )::integer
  end;
$$;

-- Creates the caller's profile on first use and binds the guest device secret.
create or replace function public.ensure_profile(p_device_secret text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then return null; end if;

  insert into public.profiles (user_id, device_secret_hash)
    values (uid, case when public.is_guest() then public.sha256_hex(p_device_secret) else null end)
    on conflict (user_id) do nothing;

  update public.profiles
    set device_secret_hash = public.sha256_hex(p_device_secret), updated_at = now()
    where user_id = uid and public.is_guest() and device_secret_hash is null;

  -- Every career starts with the basic ultimate, exactly like the client default.
  insert into public.upgrades (user_id, kind, item_id, level)
    values (uid, 'ultimate', 'ult_starfall', 1)
    on conflict (user_id, kind, item_id) do nothing;

  return uid;
end;
$$;

-- Serializes the caller's authoritative profile plus an HMAC cache key.
create or replace function public.profile_json(p_uid uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  p public.profiles%rowtype;
  pepper text;
  cache_key text;
begin
  select * into p from public.profiles where user_id = p_uid;
  if not found then return jsonb_build_object('status', 'empty'); end if;

  select value into pepper from public.server_config where key = 'cache_pepper';
  cache_key := public.sha256_hex(
    coalesce(pepper, '') || p_uid::text || coalesce(p.device_secret_hash, '') || p.updated_at::text
  );

  return jsonb_build_object(
    'status', 'ok',
    'name', p.name,
    'profile', jsonb_build_object(
      'shards', p.shards,
      'totalShardsEarned', p.total_shards_earned,
      'shopCurrency', p.shop_currency,
      'unlockedFloor', p.unlocked_floor,
      'clearedFloors', to_jsonb(p.cleared_floors),
      'bestScore', p.best_score,
      'stats', p.stats,
      'equippedSkills', to_jsonb(p.equipped_skills),
      'equippedUltimate', p.equipped_ultimate,
      'skin', p.skin,
      'ownedSkins', to_jsonb(p.owned_skins),
      'achievements', to_jsonb(p.achievements),
      'walletUpdatedAt', p.wallet_updated_at
    ),
    'upgrades', coalesce(
      (select jsonb_object_agg(u.kind || ':' || u.item_id, u.level)
       from public.upgrades u where u.user_id = p_uid),
      '{}'::jsonb
    ),
    'cacheKey', cache_key,
    'tamperFlag', p.tamper_flag
  );
end;
$$;

-- Awards achievements that the server can verify from profile state.
create or replace function public.grant_achievements(p_uid uuid, p_ctx jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.profiles%rowtype;
  newly text[] := '{}';
  total_reward integer := 0;
  max_arrow integer := 0;
  total_arrow integer := 0;
  skill_count integer := 0;
  r record;
  cleared boolean := coalesce((p_ctx->>'cleared')::boolean, false);
  flawless boolean := coalesce((p_ctx->>'flawless')::boolean, false);
  boss boolean := coalesce((p_ctx->>'wasBoss')::boolean, false) or coalesce((p_ctx->>'wasMiniBoss')::boolean, false);
  best_chain integer := coalesce((p_ctx->>'bestChain')::integer, 0);
  max_mult integer := coalesce((p_ctx->>'maxMult')::integer, 1);
begin
  select * into p from public.profiles where user_id = p_uid;
  if not found then return 0; end if;

  select coalesce(max(level), 0), coalesce(sum(level), 0)
    into max_arrow, total_arrow
    from public.upgrades where user_id = p_uid and kind = 'arrow';
  select count(*) into skill_count
    from public.upgrades where user_id = p_uid and kind = 'skill' and level > 0;

  for r in
    select * from (values
      ('first_clear', 40, 1 = any(p.cleared_floors)),
      ('mini_slayer', 90, 5 = any(p.cleared_floors)),
      ('boss_10', 160, 10 = any(p.cleared_floors)),
      ('floor_25', 240, 25 = any(p.cleared_floors)),
      ('floor_50', 400, 50 = any(p.cleared_floors)),
      ('floor_75', 600, 75 = any(p.cleared_floors)),
      ('floor_125', 900, 125 = any(p.cleared_floors)),
      ('floor_150', 1100, 150 = any(p.cleared_floors)),
      ('floor_175', 1300, 175 = any(p.cleared_floors)),
      ('floor_100', 1200, 200 = any(p.cleared_floors)),
      ('flawless', 75, coalesce((p.stats->>'flawlessFloors')::integer, 0) >= 1),
      ('flawless_boss', 200, cleared and flawless and boss),
      ('chain_5', 110, greatest(coalesce((p.stats->>'bestChain')::integer, 0), best_chain) >= 5),
      ('mult_10', 130, greatest(coalesce((p.stats->>'maxMult')::integer, 1), max_mult) >= 10),
      ('bullet_slicer', 100, coalesce((p.stats->>'slicedBullets')::integer, 0) >= 25),
      ('arrow_smith', 120, max_arrow >= 4),
      ('master_forged', 220, total_arrow >= 15),
      ('skill_collector', 150, skill_count >= 5),
      ('slayer_200', 140, coalesce((p.stats->>'totalKills')::integer, 0) >= 200)
    ) v(id, reward, ok)
  loop
    if r.ok and not (r.id = any(p.achievements)) then
      newly := newly || r.id;
      total_reward := total_reward + r.reward;
    end if;
  end loop;

  if array_length(newly, 1) > 0 then
    update public.profiles
      set achievements = achievements || newly,
          shards = least(100000000, shards + total_reward),
          total_shards_earned = least(100000000, total_shards_earned + total_reward),
          updated_at = now()
      where user_id = p_uid;
  end if;

  return total_reward;
end;
$$;

-- ---------------------------------------------------------------- claim_name
create or replace function public.claim_name(p_name text, p_device_secret text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := public.ensure_profile(p_device_secret);
  clean text := upper(btrim(coalesce(p_name, '')));
  existing public.leaderboard%rowtype;
  total integer;
begin
  if uid is null then return jsonb_build_object('status', 'auth'); end if;
  if clean !~ '^[A-Z0-9_]{3,16}$' then return jsonb_build_object('status', 'invalid'); end if;
  if clean ~ '^(ADMIN|OWNER|GLINT|NOOB|MOD|MODERATOR|SUPPORT|SYSTEM|ANONYMOUS|GUEST)$' then
    return jsonb_build_object('status', 'invalid');
  end if;

  select * into existing from public.leaderboard where name = clean;
  if found then
    if existing.user_id = uid then
      if not public.device_ok(existing.user_id, existing.device_secret_hash, p_device_secret) then
        return jsonb_build_object('status', 'auth');
      end if;
      update public.profiles set name = clean, updated_at = now() where user_id = uid;
      return public.profile_json(uid) || jsonb_build_object('name', clean);
    end if;
    return jsonb_build_object('status', 'taken');
  end if;

  if not public.check_rate_limit('name:' || uid::text, 5, interval '1 hour') then
    return jsonb_build_object('status', 'rate');
  end if;
  select count(*) into total from public.leaderboard;
  if total >= 1000 then return jsonb_build_object('status', 'full'); end if;

  insert into public.leaderboard (user_id, name, floor, device_secret_hash)
    values (uid, clean, 0, case when public.is_guest() then public.sha256_hex(p_device_secret) else null end);
  update public.profiles set name = clean, updated_at = now() where user_id = uid;
  return public.profile_json(uid) || jsonb_build_object('name', clean);
exception
  when unique_violation then return jsonb_build_object('status', 'taken');
end;
$$;

-- ---------------------------------------------------------------- get_profile
drop function if exists public.get_profile();
create or replace function public.get_profile(p_device_secret text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := public.ensure_profile(p_device_secret);
begin
  if uid is null then return jsonb_build_object('status', 'auth'); end if;
  return public.profile_json(uid);
end;
$$;

-- ---------------------------------------------------------------- start_run
create or replace function public.start_run(p_floor integer, p_device_secret text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := public.ensure_profile(p_device_secret);
  p public.profiles%rowtype;
  f integer := least(200, greatest(1, coalesce(p_floor, 1)));
  token uuid;
  min_seconds numeric;
begin
  if uid is null then return jsonb_build_object('status', 'auth'); end if;
  select * into p from public.profiles where user_id = uid;
  if not public.device_ok(uid, p.device_secret_hash, p_device_secret) then
    return jsonb_build_object('status', 'auth');
  end if;
  if p.tamper_flag >= 3
     and not public.check_rate_limit('flagged:' || uid::text, 3, interval '1 minute') then
    return jsonb_build_object('status', 'rate');
  end if;
  if f <> p_floor or f > p.unlocked_floor then return jsonb_build_object('status', 'invalid'); end if;
  if not public.check_rate_limit('start:' || uid::text, 30, interval '1 minute') then
    return jsonb_build_object('status', 'rate');
  end if;

  min_seconds := greatest(8, least(20, 8 + f * 0.06));
  insert into public.runs (user_id, floor, started_at, expires_at)
    values (uid, f, now(), now() + interval '30 minutes')
    returning id into token;

  return jsonb_build_object(
    'status', 'ok',
    'token', token,
    'floor', f,
    'min_seconds', min_seconds,
    'expires_in', 1800
  );
end;
$$;

-- ---------------------------------------------------------------- finish_run
-- The client sends what happened, never a reward. The server recomputes the
-- payout from the floor and validated result fields.
create or replace function public.finish_run(
  p_token uuid,
  p_result jsonb default '{}'::jsonb,
  p_device_secret text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := public.ensure_profile(p_device_secret);
  p public.profiles%rowtype;
  run public.runs%rowtype;
  f integer;
  did_clear boolean := false;
  flawless boolean := false;
  was_boss boolean := false;
  was_mini boolean := false;
  kills numeric := 0;
  motes numeric := 0;
  boss_damage numeric := 0;
  score numeric := 0;
  best_chain integer := 0;
  max_mult integer := 1;
  sliced numeric := 0;
  elapsed numeric;
  min_seconds numeric;
  first_clear boolean := false;
  combat numeric := 0;
  payout numeric := 0;
  boss_bounty numeric := 0;
  clear_shards numeric := 0;
  first_shards numeric := 0;
  flawless_shards numeric := 0;
  ach_reward integer := 0;
  cores integer := 0;
  new_stats jsonb;
begin
  if uid is null then return jsonb_build_object('status', 'auth'); end if;
  select * into p from public.profiles where user_id = uid;
  if not public.device_ok(uid, p.device_secret_hash, p_device_secret) then
    return jsonb_build_object('status', 'auth');
  end if;
  if p_token is null or p_result is null or jsonb_typeof(p_result) <> 'object' then
    return jsonb_build_object('status', 'invalid');
  end if;

  select * into run from public.runs
    where id = p_token and user_id = uid
    for update;
  if not found or run.status <> 'open' or run.expires_at <= now() then
    return jsonb_build_object('status', 'invalid');
  end if;
  f := run.floor;
  if f > p.unlocked_floor then return jsonb_build_object('status', 'invalid'); end if;

  min_seconds := greatest(8, least(20, 8 + f * 0.06));
  elapsed := extract(epoch from (now() - run.started_at));
  if elapsed < min_seconds then return jsonb_build_object('status', 'invalid'); end if;

  if jsonb_typeof(p_result->'cleared') = 'boolean' then did_clear := (p_result->>'cleared')::boolean; end if;
  if jsonb_typeof(p_result->'flawless') = 'boolean' then flawless := (p_result->>'flawless')::boolean; end if;
  if jsonb_typeof(p_result->'wasBoss') = 'boolean' then was_boss := (p_result->>'wasBoss')::boolean; end if;
  if jsonb_typeof(p_result->'wasMiniBoss') = 'boolean' then was_mini := (p_result->>'wasMiniBoss')::boolean; end if;
  kills := public.safe_num(p_result->>'kills', 0);
  motes := public.safe_num(p_result->>'motes', 0);
  boss_damage := public.safe_num(p_result->>'bossDamage', 0);
  score := public.safe_num(p_result->>'score', 0);
  sliced := public.safe_num(p_result->>'slicedBullets', 0);
  best_chain := least(500, greatest(0, public.safe_num(p_result->>'bestChain', 0)::integer));
  max_mult := least(10, greatest(1, public.safe_num(p_result->>'maxMult', 1)::integer));

  if kills < 0 or kills > 5000 or motes < 0 or motes > 5000
     or boss_damage < 0 or boss_damage > 1000000
     or score < 0 or score > 50000000
     or sliced < 0 or sliced > 5000 then
    return jsonb_build_object('status', 'invalid');
  end if;

  -- Activity cannot exceed what the elapsed wall-clock time allows, so a
  -- client cannot claim a full arena's worth of kills in an 8-second run.
  kills := least(kills, ceil(elapsed * 8));
  motes := least(motes, kills * 3);
  sliced := least(sliced, ceil(elapsed * 4));
  boss_damage := least(boss_damage, 1000 + f * 60);
  best_chain := least(best_chain, greatest(1, ceil(elapsed * 2)::integer));

  if p.tamper_flag >= 3
     and not public.check_rate_limit('flagged:' || uid::text, 3, interval '1 minute') then
    return jsonb_build_object('status', 'rate');
  end if;
  if not public.check_rate_limit('finish:' || uid::text, 40, interval '1 minute') then
    return jsonb_build_object('status', 'rate');
  end if;

  -- Consume the token exactly once.
  update public.runs
    set finished_at = now(), status = 'finished', cleared = did_clear, result = p_result
    where id = run.id and status = 'open';

  first_clear := did_clear and not (f = any(p.cleared_floors));

  combat := greatest(
    case when did_clear then 6 else 0 end,
    round(kills * 0.9 + motes * 0.6 + case when best_chain >= 3 then best_chain * 1.5 else 0 end)
      + round(boss_damage * (0.75 + f * 0.075))
  );

  if did_clear then
    boss_bounty := case when was_boss then 220 + f * 6 when was_mini then 110 + f * 4 else 0 end;
    clear_shards := 24 + f * 5;
    -- Matches the client: the clear bonus is paid on retries too.
    first_shards := 22 + f * 3 + case when was_boss then 60 when was_mini then 30 else 0 end;
    flawless_shards := case when flawless then 16 + f * 2 + case when was_boss then 45 when was_mini then 22 else 0 end else 0 end;
    cores := case when was_boss then 3 when was_mini then 2 else 0 end;
    payout := clear_shards + boss_bounty + first_shards + flawless_shards + combat;
  else
    payout := combat;
  end if;
  payout := least(1000000, greatest(0, round(payout)));

  new_stats := coalesce(p.stats, '{}'::jsonb) || jsonb_build_object(
    'totalKills', coalesce((p.stats->>'totalKills')::integer, 0) + kills::integer,
    'totalMotes', coalesce((p.stats->>'totalMotes')::integer, 0) + motes::integer,
    'slicedBullets', coalesce((p.stats->>'slicedBullets')::integer, 0) + sliced::integer,
    'bestChain', greatest(coalesce((p.stats->>'bestChain')::integer, 0), best_chain),
    'maxMult', greatest(coalesce((p.stats->>'maxMult')::integer, 1), max_mult),
    'flawlessFloors', coalesce((p.stats->>'flawlessFloors')::integer, 0) + case when did_clear and flawless then 1 else 0 end,
    'bossKills', coalesce((p.stats->>'bossKills')::integer, 0) + case when did_clear and (was_boss or was_mini) then 1 else 0 end
  );

  update public.profiles
    set shards = least(100000000, shards + payout),
        total_shards_earned = least(100000000, total_shards_earned + payout),
        shop_currency = least(100000, shop_currency + cores),
        unlocked_floor = case when did_clear then greatest(unlocked_floor, least(200, f + 1)) else unlocked_floor end,
        cleared_floors = case
          when did_clear and not (f = any(cleared_floors)) then array_append(cleared_floors, f)
          else cleared_floors
        end,
        best_score = greatest(best_score, least(50000000, score::bigint)),
        stats = new_stats,
        wallet_updated_at = (extract(epoch from now()) * 1000)::bigint,
        updated_at = now()
    where user_id = uid
    returning * into p;

  -- A floor boss clear reveals its skill at level 1, exactly like the client.
  if did_clear then
    insert into public.upgrades (user_id, kind, item_id, level)
      select uid, 'skill', c.item_id, 1
      from public.upgrade_catalog c
      where c.kind = 'skill' and c.unlock_floor = f
      on conflict (user_id, kind, item_id) do update
        set level = greatest(public.upgrades.level, 1);
  end if;

  update public.leaderboard
    set floor = greatest(floor, case when did_clear then f else 0 end), updated_at = now()
    where user_id = uid;

  ach_reward := public.grant_achievements(uid, jsonb_build_object(
    'cleared', did_clear,
    'flawless', flawless,
    'wasBoss', was_boss,
    'wasMiniBoss', was_mini,
    'bestChain', best_chain,
    'maxMult', max_mult
  ));

  update public.runs set reward = payout::integer where id = run.id;

  return public.profile_json(uid) || jsonb_build_object(
    'reward', payout::integer,
    'achievementReward', ach_reward,
    'firstClear', first_clear,
    'breakdown', jsonb_build_object(
      'clearShards', clear_shards::integer,
      'firstClearShards', first_shards::integer,
      'flawlessShards', flawless_shards::integer,
      'bossBounty', boss_bounty::integer,
      'combatShards', combat::integer,
      'achievementShards', ach_reward,
      'total', (payout + ach_reward)::integer
    )
  );
end;
$$;

-- ---------------------------------------------------------------- buy_upgrade
create or replace function public.buy_upgrade(p_item_id text, p_device_secret text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := public.ensure_profile(p_device_secret);
  p public.profiles%rowtype;
  c public.upgrade_catalog%rowtype;
  lv integer := 0;
  cost integer;
begin
  if uid is null then return jsonb_build_object('status', 'auth'); end if;
  select * into p from public.profiles where user_id = uid;
  if not public.device_ok(uid, p.device_secret_hash, p_device_secret) then
    return jsonb_build_object('status', 'auth');
  end if;
  if p.tamper_flag >= 3
     and not public.check_rate_limit('flagged:' || uid::text, 3, interval '1 minute') then
    return jsonb_build_object('status', 'rate');
  end if;

  select * into c from public.upgrade_catalog where item_id = p_item_id;
  if not found then return jsonb_build_object('status', 'invalid'); end if;

  select level into lv from public.upgrades
    where user_id = uid and kind = c.kind and item_id = c.item_id;
  lv := coalesce(lv, 0);
  if lv >= c.max_level then return jsonb_build_object('status', 'invalid'); end if;
  -- Skills and ultimates must be earned first; their level 1 is free.
  if c.kind in ('skill', 'ultimate') and lv < 1 then return jsonb_build_object('status', 'invalid'); end if;

  cost := public.next_cost(c.costs, lv);
  if p.shards < cost then return jsonb_build_object('status', 'invalid'); end if;

  update public.profiles
    set shards = shards - cost, wallet_updated_at = (extract(epoch from now()) * 1000)::bigint, updated_at = now()
    where user_id = uid;

  insert into public.upgrades (user_id, kind, item_id, level)
    values (uid, c.kind, c.item_id, lv + 1)
    on conflict (user_id, kind, item_id) do update set level = excluded.level;

  return public.profile_json(uid) || jsonb_build_object('cost', cost);
end;
$$;

-- ---------------------------------------------------------------- buy_item
-- Skins (cores + boss unlock) and skill tomes (cores). Buying something the
-- player already owns equips it, so a client "equip" call is safe either way.
create or replace function public.buy_item(p_item_id text, p_device_secret text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := public.ensure_profile(p_device_secret);
  p public.profiles%rowtype;
  skin public.skin_catalog%rowtype;
  tome public.tome_catalog%rowtype;
  lv integer := 0;
begin
  if uid is null then return jsonb_build_object('status', 'auth'); end if;
  select * into p from public.profiles where user_id = uid;
  if not public.device_ok(uid, p.device_secret_hash, p_device_secret) then
    return jsonb_build_object('status', 'auth');
  end if;

  select * into skin from public.skin_catalog where item_id = p_item_id;
  if found then
    if p_item_id = any(p.owned_skins) then
      update public.profiles set skin = p_item_id, equipped_ultimate = skin.ultimate_id, updated_at = now()
        where user_id = uid;
      return public.profile_json(uid);
    end if;
    if p.shop_currency < skin.cost then return jsonb_build_object('status', 'invalid'); end if;
    if coalesce((p.stats->>'bossKills')::integer, 0) < skin.unlock_bosses then
      return jsonb_build_object('status', 'invalid');
    end if;

    update public.profiles
      set shop_currency = shop_currency - skin.cost,
          owned_skins = array_append(owned_skins, p_item_id),
          skin = p_item_id,
          equipped_ultimate = skin.ultimate_id,
          wallet_updated_at = (extract(epoch from now()) * 1000)::bigint,
          updated_at = now()
      where user_id = uid;
    insert into public.upgrades (user_id, kind, item_id, level)
      values (uid, 'ultimate', skin.ultimate_id, 1)
      on conflict (user_id, kind, item_id) do update set level = greatest(public.upgrades.level, 1);
    return public.profile_json(uid);
  end if;

  select * into tome from public.tome_catalog where item_id = p_item_id;
  if found then
    select level into lv from public.upgrades where user_id = uid and kind = 'skill' and item_id = p_item_id;
    if coalesce(lv, 0) > 0 then return jsonb_build_object('status', 'invalid'); end if;
    if p.shop_currency < tome.cost then return jsonb_build_object('status', 'invalid'); end if;

    update public.profiles
      set shop_currency = shop_currency - tome.cost,
          wallet_updated_at = (extract(epoch from now()) * 1000)::bigint,
          updated_at = now()
      where user_id = uid;
    insert into public.upgrades (user_id, kind, item_id, level)
      values (uid, 'skill', p_item_id, 1)
      on conflict (user_id, kind, item_id) do update set level = greatest(public.upgrades.level, 1);
    return public.profile_json(uid);
  end if;

  return jsonb_build_object('status', 'invalid');
end;
$$;

-- ---------------------------------------------------------------- equip
create or replace function public.equip(p_item_id text, p_device_secret text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := public.ensure_profile(p_device_secret);
  p public.profiles%rowtype;
  lv integer := 0;
  u_kind text;
  skin public.skin_catalog%rowtype;
  next_skills text[];
begin
  if uid is null then return jsonb_build_object('status', 'auth'); end if;
  select * into p from public.profiles where user_id = uid;
  if not public.device_ok(uid, p.device_secret_hash, p_device_secret) then
    return jsonb_build_object('status', 'auth');
  end if;

  select kind, level into u_kind, lv from public.upgrades where user_id = uid and item_id = p_item_id;
  if u_kind = 'skill' and coalesce(lv, 0) > 0 then
    if p_item_id = any(p.equipped_skills) then
      next_skills := array_remove(p.equipped_skills, p_item_id);
    else
      next_skills := p.equipped_skills;
      if coalesce(array_length(next_skills, 1), 0) >= 3 then
        next_skills := next_skills[2:array_length(next_skills, 1)];
      end if;
      next_skills := array_append(next_skills, p_item_id);
    end if;
    update public.profiles set equipped_skills = next_skills, updated_at = now() where user_id = uid;
    return public.profile_json(uid);
  end if;

  if u_kind = 'ultimate' and coalesce(lv, 0) > 0 then
    update public.profiles set equipped_ultimate = p_item_id, updated_at = now() where user_id = uid;
    return public.profile_json(uid);
  end if;

  select * into skin from public.skin_catalog where item_id = p_item_id;
  if found then
    if not (p_item_id = any(p.owned_skins)) then return jsonb_build_object('status', 'invalid'); end if;
    update public.profiles
      set skin = p_item_id, equipped_ultimate = skin.ultimate_id, updated_at = now()
      where user_id = uid;
    return public.profile_json(uid);
  end if;

  return jsonb_build_object('status', 'invalid');
end;
$$;

-- ---------------------------------------------------------------- tamper flag
create or replace function public.flag_tamper(p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  count integer;
begin
  if uid is null then return jsonb_build_object('status', 'auth'); end if;
  if not public.check_rate_limit('tamper:' || uid::text, 10, interval '1 hour') then
    return jsonb_build_object('status', 'rate');
  end if;

  update public.profiles
    set tamper_flag = tamper_flag + 1,
        hidden = (tamper_flag + 1) >= 3,
        updated_at = now()
    where user_id = uid
    returning tamper_flag into count;

  -- Rate-limit flagged players' economy writes too.
  if coalesce(count, 0) >= 3 then
    perform public.check_rate_limit('flagged:' || uid::text, 1, interval '1 minute');
  end if;
  return jsonb_build_object('status', 'ok', 'tamperFlag', coalesce(count, 0));
end;
$$;

-- ---------------------------------------------------------------- board
create or replace function public.get_board()
returns table (name text, floor integer)
language sql
stable
security definer
set search_path = ''
as $$
  select l.name, l.floor
  from public.leaderboard l
  left join public.profiles p on p.user_id = l.user_id
  where l.floor > 0
    and coalesce(p.hidden, false) = false
    and coalesce(p.tamper_flag, 0) < 3
  order by l.floor desc, l.name asc
  limit 1000;
$$;

-- ---------------------------------------------------------------- legacy import
-- One-time import of the previously server-clamped leaderboard snapshot so
-- existing players keep their progress. Idempotent.
insert into public.profiles (
  user_id, name, shards, total_shards_earned, shop_currency, unlocked_floor,
  cleared_floors, best_score, stats, equipped_skills, equipped_ultimate,
  skin, owned_skins, achievements, device_secret_hash, wallet_updated_at
)
select
  l.user_id,
  l.name,
  least(100000000, greatest(0, public.safe_num(l.save->>'shards', 0)))::bigint,
  least(100000000, greatest(0, public.safe_num(l.save->>'totalShardsEarned', 0)))::bigint,
  least(100000, greatest(0, public.safe_num(l.save->>'shopCurrency', 0)))::integer,
  least(200, greatest(1, public.safe_num(l.save->>'unlockedFloor', 1)::integer)),
  coalesce((
    select array_agg(distinct v::integer order by v::integer)
    from jsonb_array_elements_text(coalesce(l.save->'clearedFloors', '[]'::jsonb)) v
    where v ~ '^[0-9]{1,3}$' and v::integer between 1 and 200
  ), '{}'),
  least(50000000, greatest(1, public.safe_num(l.save->>'bestScore', 0)))::bigint,
  coalesce(l.save->'stats', '{}'::jsonb),
  coalesce((
    select array_agg(distinct v) from jsonb_array_elements_text(coalesce(l.save->'equippedSkills', '[]'::jsonb)) v
  ), '{}'),
  nullif(l.save->>'equippedUltimate', ''),
  coalesce(nullif(l.save->>'skin', ''), 'default'),
  coalesce((
    select array_agg(distinct v) from jsonb_array_elements_text(coalesce(l.save->'ownedSkins', '["default"]'::jsonb)) v
  ), '{default}'),
  coalesce((
    select array_agg(distinct v) from jsonb_array_elements_text(coalesce(l.save->'achievements', '[]'::jsonb)) v
  ), '{}'),
  l.device_secret_hash,
  greatest(0, public.safe_num(l.save->>'walletUpdatedAt', 0))::bigint
from public.leaderboard l
where l.save is not null
on conflict (user_id) do nothing;

insert into public.upgrades (user_id, kind, item_id, level)
select l.user_id, 'arrow', e.key, least(12, greatest(0, e.value::integer))
from public.leaderboard l
cross join lateral jsonb_each_text(coalesce(l.save->'arrow', '{}'::jsonb)) e
where e.value ~ '^[0-9]+$'
on conflict (user_id, kind, item_id) do nothing;

insert into public.upgrades (user_id, kind, item_id, level)
select l.user_id, 'skill', e.key, least(10, greatest(0, e.value::integer))
from public.leaderboard l
cross join lateral jsonb_each_text(coalesce(l.save->'skills', '{}'::jsonb)) e
where e.value ~ '^[0-9]+$'
on conflict (user_id, kind, item_id) do nothing;

insert into public.upgrades (user_id, kind, item_id, level)
select l.user_id, 'ultimate', e.key, least(7, greatest(0, e.value::integer))
from public.leaderboard l
cross join lateral jsonb_each_text(coalesce(l.save->'ultimates', '{}'::jsonb)) e
where e.value ~ '^[0-9]+$'
on conflict (user_id, kind, item_id) do nothing;

-- ---------------------------------------------------------------- link transfer
-- Consuming a link code now moves the server profile and upgrades, not just
-- the legacy snapshot, so the new device really owns the same economy.
create or replace function public.claim_via_code(p_code text, p_device_secret text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  code text := upper(btrim(coalesce(p_code, '')));
  existing public.leaderboard%rowtype;
  old_uid uuid;
begin
  if uid is null then return jsonb_build_object('status', 'auth'); end if;
  if code !~ '^[A-F0-9]{16}$' then return jsonb_build_object('status', 'invalid'); end if;

  select * into existing from public.leaderboard
    where link_code_hash = public.sha256_hex(code)
      and link_code_expires_at is not null
      and link_code_expires_at > now()
    for update;
  if not found then
    perform public.check_rate_limit('linkfail:' || uid::text, 5, interval '1 hour');
    return jsonb_build_object('status', 'invalid');
  end if;
  if not public.check_rate_limit('linkclaim:' || uid::text, 5, interval '1 hour') then
    return jsonb_build_object('status', 'rate');
  end if;

  old_uid := existing.user_id;

  -- The receiving device starts with a fresh profile; replace it with the
  -- transferred server profile instead of merging local progress.
  delete from public.upgrades where user_id = uid;
  delete from public.profiles where user_id = uid and uid <> old_uid;
  if old_uid <> uid then
    update public.profiles
      set user_id = uid,
          device_secret_hash = case when public.is_guest() then public.sha256_hex(p_device_secret) else null end,
          updated_at = now()
      where user_id = old_uid;
    update public.upgrades set user_id = uid where user_id = old_uid;
    update public.runs set user_id = uid where user_id = old_uid;
  end if;

  update public.leaderboard
    set user_id = uid,
        link_code_hash = null,
        link_code_expires_at = null,
        device_secret_hash = case when public.is_guest() then public.sha256_hex(p_device_secret) else device_secret_hash end,
        updated_at = now()
    where id = existing.id;

  return public.profile_json(uid) || jsonb_build_object('name', existing.name, 'floor', existing.floor);
end;
$$;

-- ---------------------------------------------------------------- run history
-- Read-only summary of this player's validated runs. There is no table grant.
create or replace function public.get_run_history(p_limit integer default 10)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  lim integer := least(25, greatest(1, coalesce(p_limit, 10)));
begin
  if uid is null then return jsonb_build_object('status', 'auth'); end if;
  return jsonb_build_object(
    'status', 'ok',
    'runs', coalesce((
      select jsonb_agg(jsonb_build_object(
        'floor', r.floor,
        'cleared', r.cleared,
        'reward', coalesce(r.reward, 0),
        'at', (extract(epoch from r.finished_at) * 1000)::bigint
      ) order by r.finished_at desc)
      from (
        select floor, cleared, reward, finished_at
        from public.runs
        where user_id = uid and status = 'finished'
        order by finished_at desc
        limit lim
      ) r
    ), '[]'::jsonb)
  );
end;
$$;

-- ---------------------------------------------------------------- permissions
-- Every economy write is a validated RPC. There is no table-level write path
-- and no generic push_save/submit_clear anymore.
drop function if exists public.push_save(text, jsonb, text);
drop function if exists public.submit_clear(text, integer, uuid, text, jsonb);

revoke all on function public.safe_num(text, numeric) from public, anon, authenticated;
revoke all on function public.next_cost(integer[], integer) from public, anon, authenticated;
revoke all on function public.ensure_profile(text) from public, anon, authenticated;
revoke all on function public.profile_json(uuid) from public, anon, authenticated;
revoke all on function public.grant_achievements(uuid, jsonb) from public, anon, authenticated;

revoke all on function public.claim_name(text, text) from public, anon, authenticated;
revoke all on function public.get_profile(text) from public, anon, authenticated;
revoke all on function public.start_run(integer, text) from public, anon, authenticated;
revoke all on function public.finish_run(uuid, jsonb, text) from public, anon, authenticated;
revoke all on function public.buy_upgrade(text, text) from public, anon, authenticated;
revoke all on function public.buy_item(text, text) from public, anon, authenticated;
revoke all on function public.equip(text, text) from public, anon, authenticated;
revoke all on function public.flag_tamper(text) from public, anon, authenticated;
revoke all on function public.get_run_history(integer) from public, anon, authenticated;
revoke all on function public.get_board() from public, anon, authenticated;

grant execute on function public.claim_name(text, text) to authenticated;
grant execute on function public.get_profile(text) to authenticated;
grant execute on function public.start_run(integer, text) to authenticated;
grant execute on function public.finish_run(uuid, jsonb, text) to authenticated;
grant execute on function public.buy_upgrade(text, text) to authenticated;
grant execute on function public.buy_item(text, text) to authenticated;
grant execute on function public.equip(text, text) to authenticated;
grant execute on function public.flag_tamper(text) to authenticated;
grant execute on function public.get_run_history(integer) to authenticated;
grant execute on function public.get_board() to anon, authenticated;
-- 005: instant achievement rewards on purchases.
--
-- Previously grant_achievements() was only called from finish_run(), so
-- achievements earned purely by spending (arrow_smith: any arrow at level 4,
-- master_forged: 15 total arrow levels, skill_collector: 5 owned skills)
-- were credited a whole run later, and a player who bought upgrades then
-- stopped playing never received them server-side at all.
--
-- buy_upgrade()/buy_item() now call grant_achievements() in the SAME
-- transaction as the purchase and return `achievementReward`, mirroring
-- finish_run(). Everything else about these functions is unchanged from
-- 004_server_economy.sql; keep the two in sync when editing.

-- ---------------------------------------------------------------- buy_upgrade
create or replace function public.buy_upgrade(p_item_id text, p_device_secret text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := public.ensure_profile(p_device_secret);
  p public.profiles%rowtype;
  c public.upgrade_catalog%rowtype;
  lv integer := 0;
  cost integer;
  ach_reward integer := 0;
begin
  if uid is null then return jsonb_build_object('status', 'auth'); end if;
  select * into p from public.profiles where user_id = uid;
  if not public.device_ok(uid, p.device_secret_hash, p_device_secret) then
    return jsonb_build_object('status', 'auth');
  end if;
  if p.tamper_flag >= 3
     and not public.check_rate_limit('flagged:' || uid::text, 3, interval '1 minute') then
    return jsonb_build_object('status', 'rate');
  end if;

  select * into c from public.upgrade_catalog where item_id = p_item_id;
  if not found then return jsonb_build_object('status', 'invalid'); end if;

  select level into lv from public.upgrades
    where user_id = uid and kind = c.kind and item_id = c.item_id;
  lv := coalesce(lv, 0);
  if lv >= c.max_level then return jsonb_build_object('status', 'invalid'); end if;
  -- Skills and ultimates must be earned first; their level 1 is free.
  if c.kind in ('skill', 'ultimate') and lv < 1 then return jsonb_build_object('status', 'invalid'); end if;

  cost := public.next_cost(c.costs, lv);
  if p.shards < cost then return jsonb_build_object('status', 'invalid'); end if;

  update public.profiles
    set shards = shards - cost, wallet_updated_at = (extract(epoch from now()) * 1000)::bigint, updated_at = now()
    where user_id = uid;

  insert into public.upgrades (user_id, kind, item_id, level)
    values (uid, c.kind, c.item_id, lv + 1)
    on conflict (user_id, kind, item_id) do update set level = excluded.level;

  -- Buying can itself unlock achievements (arrow_smith / master_forged /
  -- skill_collector). Credit them now, in the same transaction, instead of
  -- waiting for the next finished run.
  ach_reward := public.grant_achievements(uid, '{}'::jsonb);

  return public.profile_json(uid) || jsonb_build_object('cost', cost, 'achievementReward', ach_reward);
end;
$$;

-- ---------------------------------------------------------------- buy_item
-- Skins (cores + boss unlock) and skill tomes (cores). Buying something the
-- player already owns equips it, so a client "equip" call is safe either way.
create or replace function public.buy_item(p_item_id text, p_device_secret text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := public.ensure_profile(p_device_secret);
  p public.profiles%rowtype;
  skin public.skin_catalog%rowtype;
  tome public.tome_catalog%rowtype;
  lv integer := 0;
  ach_reward integer := 0;
begin
  if uid is null then return jsonb_build_object('status', 'auth'); end if;
  select * into p from public.profiles where user_id = uid;
  if not public.device_ok(uid, p.device_secret_hash, p_device_secret) then
    return jsonb_build_object('status', 'auth');
  end if;

  select * into skin from public.skin_catalog where item_id = p_item_id;
  if found then
    if p_item_id = any(p.owned_skins) then
      update public.profiles set skin = p_item_id, equipped_ultimate = skin.ultimate_id, updated_at = now()
        where user_id = uid;
      return public.profile_json(uid) || jsonb_build_object('achievementReward', 0);
    end if;
    if p.shop_currency < skin.cost then return jsonb_build_object('status', 'invalid'); end if;
    if coalesce((p.stats->>'bossKills')::integer, 0) < skin.unlock_bosses then
      return jsonb_build_object('status', 'invalid');
    end if;

    update public.profiles
      set shop_currency = shop_currency - skin.cost,
          owned_skins = array_append(owned_skins, p_item_id),
          skin = p_item_id,
          equipped_ultimate = skin.ultimate_id,
          wallet_updated_at = (extract(epoch from now()) * 1000)::bigint,
          updated_at = now()
      where user_id = uid;
    insert into public.upgrades (user_id, kind, item_id, level)
      values (uid, 'ultimate', skin.ultimate_id, 1)
      on conflict (user_id, kind, item_id) do update set level = greatest(public.upgrades.level, 1);

    -- A tome/skin purchase can complete skill_collector; credit instantly.
    ach_reward := public.grant_achievements(uid, '{}'::jsonb);
    return public.profile_json(uid) || jsonb_build_object('achievementReward', ach_reward);
  end if;

  select * into tome from public.tome_catalog where item_id = p_item_id;
  if found then
    select level into lv from public.upgrades where user_id = uid and kind = 'skill' and item_id = p_item_id;
    if coalesce(lv, 0) > 0 then return jsonb_build_object('status', 'invalid'); end if;
    if p.shop_currency < tome.cost then return jsonb_build_object('status', 'invalid'); end if;

    update public.profiles
      set shop_currency = shop_currency - tome.cost,
          wallet_updated_at = (extract(epoch from now()) * 1000)::bigint,
          updated_at = now()
      where user_id = uid;
    insert into public.upgrades (user_id, kind, item_id, level)
      values (uid, 'skill', p_item_id, 1)
      on conflict (user_id, kind, item_id) do update set level = greatest(public.upgrades.level, 1);

    -- A tome purchase can complete skill_collector; credit instantly.
    ach_reward := public.grant_achievements(uid, '{}'::jsonb);
    return public.profile_json(uid) || jsonb_build_object('achievementReward', ach_reward);
  end if;

  return jsonb_build_object('status', 'invalid');
end;
$$;

-- Function signatures are unchanged, so the execute grants from 004 stand.
-- Re-assert them anyway so this migration is safe to run standalone.
grant execute on function public.buy_upgrade(text, text) to authenticated;
grant execute on function public.buy_item(text, text) to authenticated;
