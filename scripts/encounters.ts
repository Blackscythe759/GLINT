// npx tsx scripts/encounters.ts
import assert from 'node:assert/strict';
import { makeHarness } from './harness';
import { BOSS_ARENAS } from '../src/game/arenas';
import { BOSS_ENCOUNTERS, bossOutline, getBossEncounter } from '../src/game/bosses';
import { ENEMY, ENEMY_INFO, POWER, ROSTER_COUNT, ROSTER_UNLOCK_FLOOR, ST, STORAGE_KEYS, floorBudget } from '../src/game/config';
import {
  SKILLS,
  ULTIMATES,
  countAffordableActions,
  createDefaultProfile,
  unlockForFloor,
  type ProfileData,
  type SkillId,
  type UltimateId,
} from '../src/game/progression';
import * as store from '../src/game/storage';

const h = await makeHarness();
const { game, frame } = h;
let assertions = 0;
function ok(condition: unknown, message: string) {
  assert.ok(condition, message);
  assertions++;
}
function complete(result: { wave: number; cleared: boolean; damageTaken: number; wasBoss: boolean; wasMiniBoss: boolean; kills: number; motes: number; slicedBullets: number; bestChain: number; maxMult: number }) {
  return store.commitFloorOutcome({
    floor: result.wave, cleared: result.cleared, flawless: result.damageTaken === 0,
    wasBoss: result.wasBoss, wasMiniBoss: result.wasMiniBoss, kills: result.kills, motes: result.motes,
    slicedBullets: result.slicedBullets, bestChain: result.bestChain, maxMult: result.maxMult,
  });
}
const levelOf = (p: ProfileData, def: (typeof SKILLS)[number] | (typeof ULTIMATES)[number]) =>
  def.slot === 'skill' ? p.skills[def.id as SkillId] : p.ultimates[def.id as UltimateId];

try {
  console.log('Roster: 40 bosses, 40 arenas, 40 unique signatures and silhouettes');
  ok(BOSS_ENCOUNTERS.length === 40, 'Exactly 40 guardians');
  for (const values of [
    BOSS_ENCOUNTERS.map((b) => b.floor),
    BOSS_ENCOUNTERS.map((b) => b.id),
    BOSS_ENCOUNTERS.map((b) => b.name),
    BOSS_ENCOUNTERS.map((b) => b.abilities.map((a) => a.name).join('|')),
    BOSS_ENCOUNTERS.map((b) => JSON.stringify(bossOutline(b.silhouette))),
    BOSS_ARENAS.map((a) => `${a.pattern}|${a.floor}|${a.border}`),
    BOSS_ARENAS.map((a) => a.name),
  ]) {
    ok(new Set(values).size === 40, 'No duplicated identity, signature, ability set, sprite or arena');
  }
  ok(!getBossEncounter(0) && !getBossEncounter(201) && !getBossEncounter(205) && !getBossEncounter(6), 'Only the 40 scheduled boss floors resolve');

  console.log('Skills and ultimates are hidden until their boss falls');
  const fresh = createDefaultProfile();
  fresh.shards = 50000;
  store.saveProfile(fresh);
  ok(countAffordableActions(fresh) === 16, 'fifteen arrow upgrades plus the default skin ultimate are purchasable on a fresh save');
  for (const def of SKILLS) {
    const id = def.id;
    const res = def.slot === 'skill' ? store.upgradeSkill(id as SkillId) : store.upgradeUltimate(id as UltimateId);
    ok(!res.ok, `${def.name} cannot be bought before its boss is defeated`);
  }
  ok(store.toggleEquipSkill('arc_chain').equippedSkills.length === 0, 'a hidden skill cannot be equipped');
  ok(store.equipUltimate('ult_rift').equippedUltimate === 'ult_starfall', 'a hidden ultimate cannot be equipped');
  ok(SKILLS.length === 20 && SKILLS.every((s) => s.unlockFloor % 10 === 0), 'one skill per level boss, floors 10-200');
  ok(ULTIMATES.map((u) => u.unlockFloor).join() === '0,0,0,0,0,0,0,0,0,0', 'ultimates are granted by skins, not boss floors');
  ok(new Set([...SKILLS, ...ULTIMATES].map((s) => s.name)).size === 30, 'every unlock has its own name');

  let result: { wave: number; cleared: boolean; damageTaken: number; wasBoss: boolean; wasMiniBoss: boolean; kills: number; motes: number; slicedBullets: number; bestChain: number; maxMult: number; bossName?: string; bossTip?: string } | null = null;
  game.onFloorClear = (r) => {
    result = r;
  };
  game.onGameOver = (r) => {
    result = r;
  };
  for (const encounter of BOSS_ENCOUNTERS) {
    result = null;
    game.startGame(encounter.floor);
    ok(game.screen === 'briefing' && game.briefingFloor === encounter.floor, `F${encounter.floor}: briefing precedes entry`);
    ok(game.world.arena === -1 && game.world.enemies.length === 0, 'no fight and no arena change before confirmation');
    const clock = game.world.time;
    const hp = game.world.player.hp;
    frame(180);
    ok(game.screen === 'briefing' && game.world.time === clock && game.world.player.hp === hp && !game.input.enabled, 'reading the briefing never starts combat');
    game.beginBossFight();
    ok(game.world.arena === encounter.ordinal - 1, `F${encounter.floor}: its own arena design is applied`);
    game.world.player.invuln = 1000; // attack coverage only
    frame(115);
    const boss = game.world.enemies.find((e) => e.bossKind !== 'none')!;
    ok(boss && boss.name === encounter.name && boss.maxHp === encounter.hp, 'the briefed boss and HP are the ones spawned');
    let sawAttack = false;
    for (let i = 0; i < 720; i++) {
      frame();
      sawAttack ||= boss.lastAttack === encounter.id;
      ok(game.world.bullets.length <= 96 && game.world.hazards.length <= 32, 'projectile and hazard caps respected');
    }
    ok(sawAttack, `${encounter.name} executes ${encounter.id}`);
    for (let pass = 0; pass < 3; pass++) {
      for (const e of [...game.world.enemies]) {
        (e as unknown as { phased: boolean; armor: boolean }).phased = false;
        (e as unknown as { phased: boolean; armor: boolean }).armor = false;
        if ((e as { alive: boolean }).alive) {
          (e as { hp: number }).hp = 0;
          (game as unknown as { killEnemy: (e: unknown, credit: boolean) => void }).killEnemy(e, true);
        }
      }
    }
    game.world.spawns.length = 0;
    frame(360);
    ok(result?.cleared && result.wave === encounter.floor, 'the boss must be defeated before a successful clear');
    ok(result.bossName === encounter.name && result.bossTip === encounter.tip, 'debrief matches the encounter');
    const report = complete(result);
    const unlock = unlockForFloor(encounter.floor);
    const expected = [...SKILLS, ...ULTIMATES].filter((d) => d.unlockFloor === encounter.floor).map((d) => d.id).sort();
    if (unlock) {
      ok(report.newSkills.map((d) => d.id).sort().join() === expected.join(), `F${encounter.floor} grants ${expected.join(' + ')}`);
      for (const def of [...SKILLS, ...ULTIMATES].filter((d) => d.unlockFloor === encounter.floor)) {
        ok(levelOf(store.loadProfile(), def) === 1, `${def.name} is Level 1 and saved immediately`);
        const up = def.slot === 'skill' ? store.upgradeSkill(def.id as SkillId) : store.upgradeUltimate(def.id as UltimateId);
        ok(up.ok, 'an earned unlock can be upgraded');
        const after = levelOf(up.profile, def);
        const again = complete(result);
        ok(again.newSkills.length === 0 && levelOf(again.profile, def) === after, 'replays never duplicate a grant or reset a level');
      }
    } else {
      ok(report.newSkills.length === 0, 'mini-bosses grant no unlock');
    }
    console.log(`  F${encounter.floor}: ${encounter.name} / ${encounter.id} / ${BOSS_ARENAS[encounter.ordinal - 1].name} / ${unlock?.name ?? 'bounty'}`);
    frame(180);
    ok(game.wave === encounter.floor && game.screen !== 'playing', 'no automatic floor advance');
  }

  console.log('Existing saves: retired skills are refunded, earned unlocks are granted');
  const previous = createDefaultProfile();
  previous.shards = 777;
  previous.arrow.edge = 3;
  previous.clearedFloors = [1, 2, 10, 30];
  previous.unlockedFloor = 31;
  const old = { ...previous, skills: { nova: 3, blades: 2, arc_chain: 2, soul_harvest: 1, prism_lance: 1 }, equippedActive: 'blades', equippedPassives: ['arc_chain'] };
  localStorage.setItem(STORAGE_KEYS.profile, JSON.stringify(old));
  const migrated = store.loadProfile();
  const refund = 215 + 145 + 55 + 0; // nova Lv3 (75+140), blades Lv2 (55+90), soul_harvest Lv1; prism_lance Lv1 was a free boss grant
  ok(migrated.shards === 777 + refund, `Shards spent on retired skills are refunded (+${refund})`);
  ok(migrated.arrow.edge === 3 && migrated.clearedFloors.length === 4, 'arrow upgrades and cleared floors are untouched');
  ok(migrated.skills.arc_chain === 2 && migrated.skills.afterburn === 1 && migrated.skills.seeker_wisps === 0, 'earned skills are kept; only defeated bosses add new ones');
  ok(migrated.equippedSkills.join() === 'arc_chain', 'a still-valid loadout is carried over');
  ok(migrated.ultimates.ult_starfall === 1, 'the default skin carries its ultimate');
  ok(JSON.parse(localStorage.getItem(STORAGE_KEYS.profile)!).skills.afterburn === 1, 'the migration is saved');

  console.log('Loadout: three skills, one ultimate');
  const all = createDefaultProfile();
  all.shards = 20000;
  all.clearedFloors = [...SKILLS, ...ULTIMATES].map((s) => s.unlockFloor);
  all.ownedSkins = ['default', 'judgement'];
  all.ultimates.ult_judgement = 1;
  store.saveProfile(all);
  for (const s of SKILLS) store.toggleEquipSkill(s.id as SkillId);
  const capped = store.loadProfile();
  ok(capped.equippedSkills.length === 3, 'never more than three skills');
  ok(store.equipUltimate('ult_starfall').equippedUltimate === 'ult_starfall', 'ultimate equipped');
  ok(store.equipUltimate('ult_judgement').equippedUltimate === 'ult_judgement', 'choosing another ultimate swaps it');

  console.log('Every skill and ultimate has a real effect');
  const setup = (id: SkillId | UltimateId, slot: 'skill' | 'ultimate') => {
    const p = structuredClone(all);
    if (slot === 'skill') {
      p.skills[id as SkillId] = 2;
      p.equippedSkills = [id as SkillId];
    } else {
      p.ultimates[id as UltimateId] = 2;
      p.equippedUltimate = id as UltimateId;
    }
    store.saveProfile(p);
    game.startGame(2);
    frame(30);
    const g = game as unknown as { packQueue: unknown[]; waveState: number };
    g.packQueue = [];
    g.waveState = 1;
    const w = game.world;
    w.enemies.length = 0;
    w.spawns.length = 0;
    w.bullets.length = 0;
    w.hazards.length = 0;
    const pl = w.player;
    pl.x = w.w / 2;
    pl.y = w.h / 2;
    pl.invuln = 20;
    w.spawns.push({ type: ENEMY.ANCHOR, x: 60, y: 60, t: 0, dur: 0, floor: 2 });
    frame(25);
    const decoy = w.enemies[0];
    decoy.hp = decoy.maxHp = 1e7;
    decoy.shootT = 1e9;
    return { w, pl, decoy };
  };
  const add = (type: number, dx: number, dy: number, hp = 50) => {
    const w = game.world;
    w.spawns.push({ type, x: w.player.x + dx, y: w.player.y + dy, t: 0, dur: 0, floor: 2 });
    frame(22);
    const e = w.enemies[w.enemies.length - 1];
    e.hp = e.maxHp = hp;
    return e;
  };
  {
    const { w, pl } = setup('arc_chain', 'skill');
    const a = add(ENEMY.MITE, 0, 70);
    const b = add(ENEMY.MITE, 0, 150);
    a.vx = a.vy = b.vx = b.vy = 0;
    const before = b.hp;
    (game as unknown as { slashEnemy: (e: unknown) => void }).slashEnemy(a);
    ok(b.hp < before, 'Arc Lightning chains to a second enemy');
    ok(w.arcs.length > 0, 'the chain is drawn');
    void pl;
  }
  {
    const { w, pl } = setup('seeker_wisps', 'skill');
    ok(w.wisps.length === 1, 'Seeker Wisps Lv 2 orbits one wisp');
    const e = add(ENEMY.MITE, 0, 0);
    e.x = w.wisps[0].x;
    e.y = w.wisps[0].y;
    e.vx = 0;
    e.vy = 0;
    pl.vx = 300;
    frame(2);
    ok(e.hp < e.maxHp, 'the wisp zaps while the arrow flies');
  }
  for (const id of ['afterburn', 'molten_heart', 'shadow_step'] as SkillId[]) {
    const { w, pl } = setup(id, 'skill');
    const e = add(ENEMY.MITE, 60, 0);
    pl.angle = -Math.PI / 2;
    game.dash();
    if (id === 'shadow_step') {
      // stand a target where the dash will end
      for (let i = 0; i < 20 && pl.dashT > 0.04; i++) frame();
      e.x = pl.x + 20;
      e.y = pl.y;
      e.vx = 0;
      e.vy = 0;
      frame(4);
      ok(e.hp < e.maxHp, 'Umbral Echo bursts at the end of the dash');
    } else {
      frame(14);
      ok(w.wakes.some((n) => (id === 'molten_heart' ? n.r >= 72 : n.r < 40)), `${id} leaves its burning trail`);
    }
  }
  {
    const { w } = setup('time_dilation', 'skill');
    const e = add(ENEMY.MITE, 60, 0);
    (game as unknown as { slashEnemy: (e: unknown) => void }).slashEnemy(e);
    ok(w.pw[POWER.CHRONO] > 0 && w.player.dilationCd > 0, 'Time Dilation slows the field on a slash');
  }
  {
    const { w, pl } = setup('tidal_guard', 'skill');
    pl.dashGrace = 1;
    for (let i = 0; i < 6; i++) (game as unknown as { fireBullet: (x: number, y: number, a: number, s: number, c: string) => void }).fireBullet(pl.x, pl.y, 0, 0, '#fff');
    (game as unknown as { updateBullets: (dt: number, active: boolean) => void }).updateBullets(0.01, true);
    ok(pl.shield, 'Tidal Guard recycles sliced plasma into a shield');
    void w;
  }
  {
    const { pl } = setup('phoenix_rebirth', 'skill');
    pl.hp = 1;
    (game as unknown as { hurtPlayer: (x: number, y: number) => void }).hurtPlayer(0, 0);
    ok(pl.alive && pl.reborn && pl.hp === 3, 'Phoenix Rebirth saves one lethal hit');
    pl.hp = 1;
    (game as unknown as { hurtPlayer: (x: number, y: number) => void }).hurtPlayer(0, 0);
    ok(!pl.alive, 'and only once per floor');
  }
  {
    const { w } = setup('eclipse_heart', 'skill');
    w.mult = 2;
    w.comboT = 0;
    (game as unknown as { timers: (dt: number) => void }).timers(1);
    ok(w.mult === 2, 'Eclipse Heart stops the multiplier decaying below its floor');
  }
  {
    const { w } = setup('railstorm', 'skill');
    add(ENEMY.MITE, 220, 0);
    frame(60);
    ok(w.blades.length > 0 || w.player.railT > 0, 'Railstorm fires on its own');
  }
  for (const ult of ULTIMATES) {
    const { w, pl } = setup(ult.id as UltimateId, 'ultimate');
    const e = add(ENEMY.BRUTE, 150, 0, 500);
    e.armor = false;
    // Teleport ultimates land randomly; hold the destination near the target for this effect check.
    const random = Math.random;
    if (ult.id === 'ult_phase' || ult.id === 'ult_teleport') Math.random = () => 0.5;
    (game as unknown as { tryActivateSkill: () => void }).tryActivateSkill();
    Math.random = random;
    frame(340);
    ok(e.hp < 500, `${ult.name} damages enemies`);
    ok(pl.skillCd > 0 && pl.skillMaxCd > 0, `${ult.name} starts its long cooldown`);
    if (ult.id === 'ult_singularity') ok(w.bullets.length === 0, 'Chrono Singularity clears plasma');
    if (ult.id === 'ult_cathedral' || ult.id === 'ult_judgement') ok(pl.shield, `${ult.name} grants a shield`);
    void w;
  }

  console.log('Enemy count and roster introduction');
  const g = game as unknown as { buildFloorPackQueue: (n: number, budget: number) => { type: number; count: number }[] };
  const total = (n: number) => g.buildFloorPackQueue(n, floorBudget(n)).reduce((sum, p) => sum + p.count, 0);
  ok(total(1) === 8 && total(2) === 12, `enemy count rises 1.5x after Floor 1 (${total(1)} -> ${total(2)})`);
  for (let k = 0; k < ROSTER_COUNT; k++) {
    const floor = ROSTER_UNLOCK_FLOOR[k];
    const types = new Set<number>();
    for (let i = 0; i < 60; i++) for (const pack of g.buildFloorPackQueue(floor, 400)) types.add(pack.type);
    const before = new Set<number>();
    for (let i = 0; i < 60; i++) for (const pack of g.buildFloorPackQueue(floor - 1, 400)) before.add(pack.type);
    ok(types.has(k), `Floor ${floor} introduces ${ENEMY_INFO[k].name}`);
    ok(!before.has(k), `${ENEMY_INFO[k].name} never appears before Floor ${floor}`);
    ok([...before].every((t) => types.has(t)), 'older enemies stay in the pool');
  }
  ok(new Set(ENEMY_INFO.slice(0, ROSTER_COUNT).map((e) => e.name)).size === ROSTER_COUNT, 'every roster enemy is unique');

  console.log(`ALL ENCOUNTER CHECKS PASSED (${assertions} assertions)`);
} finally {
  h.close();
}
