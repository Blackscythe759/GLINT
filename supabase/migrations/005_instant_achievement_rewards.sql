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
