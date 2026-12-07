-- GLINT shared floor-clears board
-- Paste this whole file into the Supabase SQL Editor and run it once.
--
-- Security model:
--   * anonymous sign-in gives every device a uid, but players get no direct table access
--   * names are locked to the device that first claims them
--   * floors can only move upward, and only on the caller's own row
--   * a name cannot be claimed twice; the board stops at 1,000 names
--   * the public board RPC returns only name + floor (never user ids)
--   * the service_role key is never used by or shipped to the game
--
-- One-time dashboard setting: Authentication -> Sign In / Providers -> Anonymous
-- Sign-Ins -> Enable. Then paste the Project URL and anon/publishable key into .env.local.

create table if not exists public.leaderboard (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  floor integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint leaderboard_name_len check (char_length(name) between 1 and 10),
  constraint leaderboard_floor_range check (floor between 0 and 100)
);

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
      return jsonb_build_object('status', 'ok', 'name', existing.name, 'floor', existing.floor);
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
  next_floor integer := least(100, greatest(1, coalesce(p_floor, 1)));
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

-- Public projection: names and floors only, never user ids or timestamps.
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
revoke all on function public.get_board() from public;
grant execute on function public.claim_name(text) to anon, authenticated;
grant execute on function public.submit_clear(text, integer) to anon, authenticated;
grant execute on function public.get_board() to anon, authenticated;
