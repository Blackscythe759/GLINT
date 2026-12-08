-- GLINT shared floor-clears board + Tier-1 cloud save
-- Paste this whole file into the Supabase SQL Editor and run it once.
-- Re-running is safe (idempotent): columns/functions use IF NOT EXISTS / OR REPLACE.
--
-- Security model:
--   * anonymous sign-in gives every device a uid, but players get no direct table access
--   * names are locked to the device that first claims them (transferable via a short-lived link code)
--   * floors can only move upward, and only on the caller's own row
--   * a name cannot be claimed twice; the board stops at 1,000 names
--   * the public board RPC returns only name + floor (never user ids or saves)
--   * saves/profiles are owner-only; the service_role key is never used by or shipped to the game

create extension if not exists pgcrypto;

create table if not exists public.leaderboard (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  floor integer not null default 0,
  save jsonb,
  link_code_hash text,
  link_code_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint leaderboard_name_len check (char_length(name) between 1 and 10),
  constraint leaderboard_floor_range check (floor between 0 and 200)
);

-- Idempotent upgrades for projects created before cloud save existed.
alter table public.leaderboard add column if not exists save jsonb;
alter table public.leaderboard add column if not exists link_code_hash text;
alter table public.leaderboard add column if not exists link_code_expires_at timestamptz;

-- The tower grew from 100 to 200 floors.
alter table public.leaderboard drop constraint if exists leaderboard_floor_range;
alter table public.leaderboard add constraint leaderboard_floor_range check (floor between 0 and 200);

create unique index if not exists leaderboard_name_unique on public.leaderboard (name);
create index if not exists leaderboard_floor_idx on public.leaderboard (floor desc, name asc);

alter table public.leaderboard enable row level security;
revoke all on table public.leaderboard from anon, authenticated;
revoke all on table public.leaderboard from public;

-- Reserves a name for this device. A 0-floor reservation is hidden from the board.
create or replace function public.claim_name(p_name text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  clean text := upper(btrim(regexp_replace(coalesce(p_name, ''), '[[:space:]]+', ' ', 'g')));
  existing public.leaderboard%rowtype;
  total integer;
begin
  if uid is null then
    return jsonb_build_object('status', 'auth');
  end if;
  if clean = '' or char_length(clean) > 10 or clean ~ '[[:cntrl:]]' then
    return jsonb_build_object('status', 'invalid');
  end if;

  select * into existing from public.leaderboard where name = clean;
  if found then
    if existing.user_id = uid then
      return jsonb_build_object('status', 'ok', 'name', existing.name, 'floor', existing.floor, 'save', existing.save);
    end if;
    return jsonb_build_object('status', 'taken');
  end if;

  select count(*) into total from public.leaderboard;
  if total >= 1000 then
    return jsonb_build_object('status', 'full');
  end if;

  insert into public.leaderboard (user_id, name, floor) values (uid, clean, 0);
  return jsonb_build_object('status', 'ok', 'name', clean, 'floor', 0);
exception
  when unique_violation then
    return jsonb_build_object('status', 'taken');
end;
$$;

-- Records a clear. Only the owning device can raise its own floor; floors never go down.
create or replace function public.submit_clear(p_name text, p_floor integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  clean text := upper(btrim(regexp_replace(coalesce(p_name, ''), '[[:space:]]+', ' ', 'g')));
  existing public.leaderboard%rowtype;
  total integer;
  next_floor integer := least(200, greatest(1, coalesce(p_floor, 1)));
begin
  if uid is null then
    return jsonb_build_object('status', 'auth');
  end if;
  if clean = '' or char_length(clean) > 10 or clean ~ '[[:cntrl:]]' then
    return jsonb_build_object('status', 'invalid');
  end if;

  select * into existing from public.leaderboard where name = clean;
  if found then
    if existing.user_id <> uid then
      return jsonb_build_object('status', 'taken');
    end if;
    update public.leaderboard
      set floor = greatest(floor, next_floor), updated_at = now()
      where id = existing.id;
    return jsonb_build_object('status', 'ok', 'floor', greatest(existing.floor, next_floor));
  end if;

  select count(*) into total from public.leaderboard;
  if total >= 1000 then
    return jsonb_build_object('status', 'full');
  end if;

  insert into public.leaderboard (user_id, name, floor) values (uid, clean, next_floor);
  return jsonb_build_object('status', 'ok', 'floor', next_floor);
exception
  when unique_violation then
    return jsonb_build_object('status', 'taken');
end;
$$;

-- Pushes the owning device's cloud save (profile + best scores). Owner-only.
create or replace function public.push_save(p_name text, p_save jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  clean text := upper(btrim(regexp_replace(coalesce(p_name, ''), '[[:space:]]+', ' ', 'g')));
  existing public.leaderboard%rowtype;
begin
  if uid is null then
    return jsonb_build_object('status', 'auth');
  end if;
  if clean = '' or char_length(clean) > 10 or clean ~ '[[:cntrl:]]' then
    return jsonb_build_object('status', 'invalid');
  end if;
  select * into existing from public.leaderboard where name = clean;
  if not found then
    return jsonb_build_object('status', 'invalid');
  end if;
  if existing.user_id <> uid then
    return jsonb_build_object('status', 'taken');
  end if;
  update public.leaderboard
    set save = p_save, updated_at = now()
    where id = existing.id;
  return jsonb_build_object('status', 'ok');
end;
$$;

-- Pulls the signed-in account's save by user id, so Google sign-in on a new
-- device can restore progress without knowing the claimed name first.
create or replace function public.pull_my_save()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  existing public.leaderboard%rowtype;
begin
  if uid is null then
    return jsonb_build_object('status', 'auth');
  end if;
  select * into existing from public.leaderboard
    where user_id = uid
    order by updated_at desc
    limit 1;
  if not found then
    return jsonb_build_object('status', 'empty');
  end if;
  return jsonb_build_object('status', 'ok', 'name', existing.name, 'floor', existing.floor, 'save', existing.save);
end;
$$;

-- Pulls the owning device's cloud save. Owner-only.
create or replace function public.pull_save(p_name text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  clean text := upper(btrim(regexp_replace(coalesce(p_name, ''), '[[:space:]]+', ' ', 'g')));
  existing public.leaderboard%rowtype;
begin
  if uid is null then
    return jsonb_build_object('status', 'auth');
  end if;
  if clean = '' or char_length(clean) > 10 or clean ~ '[[:cntrl:]]' then
    return jsonb_build_object('status', 'invalid');
  end if;
  select * into existing from public.leaderboard where name = clean;
  if not found then
    return jsonb_build_object('status', 'invalid');
  end if;
  if existing.user_id <> uid then
    return jsonb_build_object('status', 'taken');
  end if;
  return jsonb_build_object('status', 'ok', 'save', existing.save, 'floor', existing.floor);
end;
$$;

-- Learned play profile: one row per account (guest or Google). Owner-only.
create table if not exists public.play_analyses (
  user_id uuid primary key references auth.users (id) on delete cascade,
  analysis jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.play_analyses enable row level security;
revoke all on table public.play_analyses from anon, authenticated;
revoke all on table public.play_analyses from public;

create or replace function public.push_play_analysis(p_analysis jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    return jsonb_build_object('status', 'auth');
  end if;
  if p_analysis is null or jsonb_typeof(p_analysis) <> 'object' then
    return jsonb_build_object('status', 'invalid');
  end if;
  insert into public.play_analyses (user_id, analysis, updated_at)
    values (uid, p_analysis, now())
    on conflict (user_id) do update
      set analysis = excluded.analysis, updated_at = now();
  return jsonb_build_object('status', 'ok');
end;
$$;

create or replace function public.pull_play_analysis()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  existing public.play_analyses%rowtype;
begin
  if uid is null then
    return jsonb_build_object('status', 'auth');
  end if;
  select * into existing from public.play_analyses where user_id = uid;
  if not found then
    return jsonb_build_object('status', 'empty');
  end if;
  return jsonb_build_object('status', 'ok', 'analysis', existing.analysis);
end;
$$;

-- Mints a short-lived (10 min) single-use link code. Owner-only. Returns plaintext code once.
create or replace function public.generate_link_code(p_name text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  clean text := upper(btrim(regexp_replace(coalesce(p_name, ''), '[[:space:]]+', ' ', 'g')));
  existing public.leaderboard%rowtype;
  code text;
begin
  if uid is null then
    return jsonb_build_object('status', 'auth');
  end if;
  if clean = '' or char_length(clean) > 10 or clean ~ '[[:cntrl:]]' then
    return jsonb_build_object('status', 'invalid');
  end if;
  select * into existing from public.leaderboard where name = clean;
  if not found then
    return jsonb_build_object('status', 'invalid');
  end if;
  if existing.user_id <> uid then
    return jsonb_build_object('status', 'taken');
  end if;
  code := lpad((floor(random() * 1000000))::int::text, 6, '0');
  update public.leaderboard
    set link_code_hash = md5(code),
        link_code_expires_at = now() + interval '10 minutes',
        updated_at = now()
    where id = existing.id;
  return jsonb_build_object('status', 'ok', 'code', code, 'expires_in', 600);
end;
$$;

-- Consumes a link code on a new device: transfers ownership and returns the save. Single-use.
create or replace function public.claim_via_code(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  code text := btrim(coalesce(p_code, ''));
  code_hash text;
  existing public.leaderboard%rowtype;
begin
  if uid is null then
    return jsonb_build_object('status', 'auth');
  end if;
  if code !~ '^[0-9]{6}$' then
    return jsonb_build_object('status', 'invalid');
  end if;
  code_hash := md5(code);
  select * into existing from public.leaderboard
    where link_code_hash = code_hash
      and link_code_expires_at is not null
      and link_code_expires_at > now();
  if not found then
    return jsonb_build_object('status', 'invalid');
  end if;
  update public.leaderboard
    set user_id = uid,
        link_code_hash = null,
        link_code_expires_at = null,
        updated_at = now()
    where id = existing.id;
  return jsonb_build_object('status', 'ok', 'name', existing.name, 'floor', existing.floor, 'save', existing.save);
end;
$$;

-- Public projection: names and floors only, never user ids, saves or link codes.
create or replace function public.get_board()
returns table (name text, floor integer)
language sql
security definer
set search_path = public
stable
as $$
  select l.name, l.floor
  from public.leaderboard l
  where l.floor > 0
  order by l.floor desc, l.name asc
  limit 1000;
$$;

revoke all on function public.claim_name(text) from public;
revoke all on function public.submit_clear(text, integer) from public;
revoke all on function public.push_save(text, jsonb) from public;
revoke all on function public.pull_save(text) from public;
revoke all on function public.pull_my_save() from public;
revoke all on function public.push_play_analysis(jsonb) from public;
revoke all on function public.pull_play_analysis() from public;
revoke all on function public.generate_link_code(text) from public;
revoke all on function public.claim_via_code(text) from public;
revoke all on function public.get_board() from public;

grant execute on function public.claim_name(text) to anon, authenticated;
grant execute on function public.submit_clear(text, integer) to anon, authenticated;
grant execute on function public.push_save(text, jsonb) to anon, authenticated;
grant execute on function public.pull_save(text) to anon, authenticated;
grant execute on function public.pull_my_save() to anon, authenticated;
grant execute on function public.push_play_analysis(jsonb) to anon, authenticated;
grant execute on function public.pull_play_analysis() to anon, authenticated;
grant execute on function public.generate_link_code(text) to anon, authenticated;
grant execute on function public.claim_via_code(text) to anon, authenticated;
grant execute on function public.get_board() to anon, authenticated;
