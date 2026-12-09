-- GLINT fix: push_save rejected every save that owned a real skin.
-- The ownedSkins whitelist listed retired skin ids (ember, cyan, violet, ...),
-- so after buying ABYSS, SINGULARITY, CATHEDRAL, JUDGEMENT, OMEGA, PHASE or
-- TELEPORT every push returned 'invalid' and the cloud save stopped updating.
-- Signing in elsewhere then restored that stale save. Idempotent: safe to re-run.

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

revoke all on function public.push_save(text, jsonb, text) from public, anon, authenticated;
grant execute on function public.push_save(text, jsonb, text) to authenticated;
