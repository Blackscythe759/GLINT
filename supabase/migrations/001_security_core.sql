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
