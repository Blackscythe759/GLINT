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
