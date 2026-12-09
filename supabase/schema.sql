-- GLINT complete schema (generated from supabase/migrations).
-- New projects may paste this file once; existing projects should run the numbered migrations in order.
-- Security model: RLS, RPC-only writes, run tokens, guest device secrets, server-side save clamps.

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
      where s.value not in ('default','abyss','singularity','cathedral','solar','judgement','void','omega','phase','teleport')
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
