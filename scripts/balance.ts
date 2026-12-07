// npx tsx scripts/balance.ts
// A bot plays the real game loop without cheats: first a full 1-100 campaign that
// buys upgrades with the Shards it earns, then a fresh profile on the boss floors.
import { ST, MAX_FLOOR } from '../src/game/config';
import { ARROW_UPGRADES, SKILLS, ULTIMATES, createDefaultProfile, type ProfileData, type SkillId, type UltimateId } from '../src/game/progression';
import * as store from '../src/game/storage';
import { makeHarness } from './harness';

const h = await makeHarness();
const { game, frame, win } = h;
const held = new Set<string>();
const key = (type: 'keydown' | 'keyup', code: string) =>
  win.emit(type, { code, repeat: false, ctrlKey: false, metaKey: false, altKey: false, target: { tagName: 'BODY' }, preventDefault() {} });
const hypot = Math.hypot;
let dashCd = 0;
const REACTION_FRAMES = 15; // ~250 ms: a human-like reaction time, not frame-perfect dodging
const memory: { ax: number; ay: number; tx: number; ty: number; has: boolean; boss: boolean }[] = [];

function think(): void {
  if (game.screen === 'briefing') {
    game.beginBossFight();
    return;
  }
  if (game.screen !== 'playing') return;
  const w = game.world;
  const p = w.player;
  let ax = 0;
  let ay = 0;
  for (const e of w.enemies) {
    if (!e.alive || e.phased) continue;
    const dx = p.x - e.x;
    const dy = p.y - e.y;
    const d = hypot(dx, dy) || 1;
    const lunging = e.bossKind !== 'none' && (e.state === ST.AIM || e.state === ST.CHARGE);
    const R = lunging ? 0 : e.bossKind !== 'none' ? 90 : 105;
    if (d < R) {
      const f = (R - d) / R;
      ax += (dx / d) * f;
      ay += (dy / d) * f;
    }
  }
  for (const e of w.enemies) {
    // step out of a lunging boss's corridor
    if (!e.alive || e.bossKind === 'none' || (e.state !== ST.AIM && e.state !== ST.CHARGE)) continue;
    const lx = e.state === ST.CHARGE ? e.aimX : Math.cos(e.rot);
    const ly = e.state === ST.CHARGE ? e.aimY : Math.sin(e.rot);
    const t = Math.max(0, (p.x - e.x) * lx + (p.y - e.y) * ly);
    const dx = p.x - (e.x + lx * t);
    const dy = p.y - (e.y + ly * t);
    const d = hypot(dx, dy) || 1;
    if (d < e.r + 70) {
      ax += (dx / d) * 2.4;
      ay += (dy / d) * 2.4;
    }
  }
  for (const b of w.bullets) {
    if (!b.alive || (b.delay ?? 0) > 0) continue;
    const dx = p.x - b.x;
    const dy = p.y - b.y;
    const d = hypot(dx, dy) || 1;
    if (d < 130) {
      const f = ((130 - d) / 130) * 1.6;
      ax += (dx / d) * f;
      ay += (dy / d) * f;
    }
  }
  for (const z of w.hazards) {
    if (z.shape === 'slow') continue;
    let dx: number;
    let dy: number;
    if (z.shape === 'line') {
      const vx = z.x2 - z.x;
      const vy = z.y2 - z.y;
      const L2 = vx * vx + vy * vy || 1;
      const t = Math.max(0, Math.min(1, ((p.x - z.x) * vx + (p.y - z.y) * vy) / L2));
      dx = p.x - (z.x + vx * t);
      dy = p.y - (z.y + vy * t);
    } else {
      dx = p.x - z.x;
      dy = p.y - z.y;
    }
    const d = hypot(dx, dy) || 1;
    const reach = z.r + (z.shape === 'line' ? 60 : 50);
    if (d < reach) {
      ax += (dx / d) * 1.8;
      ay += (dy / d) * 1.8;
    }
  }
  let mote: { x: number; y: number } | null = null;
  let md = 1e9;
  for (const m of w.motes) {
    if (!m.alive) continue;
    const d = hypot(m.x - p.x, m.y - p.y);
    if (d < md) {
      md = d;
      mote = m;
    }
  }
  let tgt: (typeof w.enemies)[number] | null = null;
  let td = 1e9;
  let alive = 0;
  for (const e of w.enemies) {
    if (!e.alive || e.state === ST.SPAWN) continue;
    alive++;
    const d = hypot(e.x - p.x, e.y - p.y);
    if (d < td) {
      td = d;
      tgt = e;
    }
  }
  // threats are reacted to late (human-like); movement goals are tracked continuously
  memory.push({ ax, ay, tx: 0, ty: 0, has: false, boss: false });
  if (memory.length > 120) memory.shift();
  const seen = memory[Math.max(0, memory.length - 1 - REACTION_FRAMES)];
  let mx = 0;
  let my = 0;
  if (mote && (md < 380 || !tgt)) {
    mx = mote.x - p.x;
    my = mote.y - p.y;
  } else if (tgt) {
    mx = tgt.x - p.x;
    my = tgt.y - p.y;
  }
  const ml = hypot(mx, my) || 1;
  let ix = mx / ml + seen.ax * 2.2;
  let iy = my / ml + seen.ay * 2.2;
  dashCd--;
  const lunging = !!tgt && tgt.bossKind !== 'none' && (tgt.state === ST.AIM || tgt.state === ST.CHARGE);
  if (tgt && td < 190 && p.charges >= 1 && p.dashT <= 0 && dashCd <= 0 && !lunging) {
    ix = (tgt.x - p.x) / td;
    iy = (tgt.y - p.y) / td;
    dashCd = 30;
    game.dash();
  }
  if (p.skillCd <= 0 && tgt && td < 320 && (tgt.bossKind !== 'none' || alive >= 5)) game.castSkill();
  const want = new Set<string>();
  if (ix > 0.3) want.add('KeyD');
  else if (ix < -0.3) want.add('KeyA');
  if (iy > 0.3) want.add('KeyS');
  else if (iy < -0.3) want.add('KeyW');
  for (const k of [...held]) {
    if (!want.has(k)) {
      key('keyup', k);
      held.delete(k);
    }
  }
  for (const k of want) {
    if (!held.has(k)) {
      key('keydown', k);
      held.add(k);
    }
  }
}

let last: ReturnType<typeof Object> | null = null;
game.onFloorClear = (r) => {
  last = r;
};
game.onGameOver = (r) => {
  last = r;
};

function playFloor(floor: number, maxSeconds = 150): boolean {
  last = null;
  game.startGame(floor);
  for (let i = 0; i < 60 * maxSeconds && (game.screen === 'playing' || game.screen === 'briefing'); i++) {
    think();
    frame();
  }
  for (const k of [...held]) {
    key('keyup', k);
    held.delete(k);
  }
  for (let i = 0; i < 500 && (game.screen === 'dying' || game.screen === 'floorclear'); i++) frame();
  return !!last && (last as { cleared: boolean }).cleared;
}

function commit(): void {
  const r = last as null | { wave: number; cleared: boolean; damageTaken: number; wasBoss: boolean; wasMiniBoss: boolean; kills: number; motes: number; slicedBullets: number; bestChain: number; maxMult: number };
  if (!r) return;
  store.commitFloorOutcome({
    floor: r.wave, cleared: r.cleared, flawless: r.cleared && r.damageTaken === 0, wasBoss: r.wasBoss,
    wasMiniBoss: r.wasMiniBoss, kills: r.kills, motes: r.motes, slicedBullets: r.slicedBullets,
    bestChain: r.bestChain, maxMult: r.maxMult,
  });
}

/** Spends every affordable Shard, cheapest first, like a player would. */
function spend(p: ProfileData): void {
  for (let guard = 0; guard < 400; guard++) {
    let best: { cost: number; run: () => void } | null = null;
    const consider = (cost: number, run: () => void) => {
      if (cost <= p.shards && (!best || cost < best.cost)) best = { cost, run };
    };
    for (const u of ARROW_UPGRADES) {
      const lv = p.arrow[u.id];
      if (lv < u.maxLevel) consider(u.costs[lv], () => void store.upgradeArrowStat(u.id));
    }
    for (const s of SKILLS) {
      const lv = p.skills[s.id as SkillId];
      if (lv > 0 && lv < s.maxLevel) consider(s.costs[lv], () => void store.upgradeSkill(s.id as SkillId));
    }
    for (const s of ULTIMATES) {
      const lv = p.ultimates[s.id as UltimateId];
      if (lv > 0 && lv < s.maxLevel) consider(s.costs[lv], () => void store.upgradeUltimate(s.id as UltimateId));
    }
    if (!best) break;
    const run = (best as { run: () => void }).run;
    run();
    const now = store.loadProfile();
    p.shards = now.shards;
  }
  const now = store.loadProfile();
  const order: SkillId[] = ['arc_chain', 'seeker_wisps', 'afterburn', 'shadow_step', 'time_dilation', 'molten_heart', 'tidal_guard', 'phoenix_rebirth', 'railstorm', 'eclipse_heart'];
  now.equippedSkills = order.filter((id) => now.skills[id] > 0).slice(-3);
  const ults = ULTIMATES.filter((u) => now.ultimates[u.id as UltimateId] > 0);
  now.equippedUltimate = ults.length ? (ults[ults.length - 1].id as UltimateId) : null;
  store.saveProfile(now);
}

const freshProfile = () => {
  store.saveProfile(createDefaultProfile());
};

try {
  console.log('Campaign: bot buys upgrades from its own rewards and climbs all 100 floors');
  freshProfile();
  const tries: number[] = [];
  let stuck = 0;
  for (let floor = 1; floor <= MAX_FLOOR; floor++) {
    let attempts = 0;
    let cleared = false;
    while (!cleared && attempts < 8) {
      attempts++;
      cleared = playFloor(floor);
      if (!cleared || attempts > 1) {
        const r = last as null | { time: number; damageTaken: number };
        const boss = (game as unknown as { activeBoss: () => { hp: number; maxHp: number } | null }).activeBoss();
        console.log(`    F${floor} try ${attempts}: ${cleared ? 'cleared' : 'failed'} after ${r ? r.time.toFixed(0) : '?'}s, hits taken ${r ? r.damageTaken : '?'}${boss ? `, boss ${Math.round((boss.hp / boss.maxHp) * 100)}% left` : ''}, screen ${game.screen}`);
      }
      commit();
      spend(store.loadProfile());
    }
    tries.push(attempts);
    if (!cleared) {
      stuck = floor;
      console.log(`  STUCK on floor ${floor} after 8 attempts`);
      break;
    }
    if (floor % 5 === 0 || attempts > 1) {
      const p = store.loadProfile();
      console.log(`  F${String(floor).padStart(3)} cleared in ${attempts} attempt(s) | arrow ${Object.values(p.arrow).reduce((a, b) => a + b, 0)} | skills ${p.equippedSkills.join(',') || '-'} | ult ${p.equippedUltimate ?? '-'} | shards ${p.shards}`);
    }
  }
  const p = store.loadProfile();
  console.log(`  total attempts ${tries.reduce((a, b) => a + b, 0)}; floors needing a retry: ${tries.filter((n) => n > 1).length}; highest floor ${p.unlockedFloor}`);
  console.log(`  skills earned ${Object.values(p.skills).filter((v) => v > 0).length}/10, ultimates earned ${Object.values(p.ultimates).filter((v) => v > 0).length}/4`);
  const campaignOk = stuck === 0 && p.clearedFloors.length === MAX_FLOOR;

  console.log('Fresh profile (no upgrades) on the boss floors');
  const freshCleared: number[] = [];
  for (const floor of [5, 10, 25, 50, 75, 100]) {
    freshProfile();
    const cleared = playFloor(floor, 180);
    if (cleared) freshCleared.push(floor);
    console.log(`  F${floor}: ${cleared ? 'CLEARED unupgraded' : 'defeated (needs upgrades)'}`);
  }
  const firstTryOk = freshCleared.length === 0;
  console.log(campaignOk && firstTryOk
    ? 'BALANCE CHECK PASSED: every floor is clearable after upgrading; no boss floor is clearable unupgraded.'
    : `BALANCE CHECK FAILED: campaign ${campaignOk ? 'ok' : 'stuck'}, unupgraded clears: ${freshCleared.join() || 'none'}`);
  if (!campaignOk || !firstTryOk) process.exitCode = 1;
} finally {
  h.close();
}
