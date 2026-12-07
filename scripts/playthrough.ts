// Full 100-floor headless playthrough: climbs every floor with a bot, checks
// world invariants, floor transitions, rewards and the victory cap.
//
//   npx tsx scripts/playthrough.ts            (full climb)
//   npx tsx scripts/playthrough.ts --portrait (phone-sized arenas)

import { makeHarness } from './harness';
import { BOSS_ENCOUNTERS } from '../src/game/bosses';
import { MAX_FLOOR, SECTORS } from '../src/game/config';
import { SKILLS, ULTIMATES } from '../src/game/progression';
import * as store from '../src/game/storage';

const h = await makeHarness();
const { game, win } = h;

const problems: string[] = [];
let checks = 0;
function expect(cond: boolean, msg: string) {
  checks++;
  if (!cond) problems.push(msg);
}

// Maxed Arrow, but no skills/ultimates yet: boss floors must grant them as we climb.
{
  const p = store.loadProfile();
  p.shards = 0;
  for (const k of Object.keys(p.arrow) as (keyof typeof p.arrow)[]) p.arrow[k] = 8;
  for (const k of Object.keys(p.skills) as (keyof typeof p.skills)[]) p.skills[k] = 0;
  for (const k of Object.keys(p.ultimates) as (keyof typeof p.ultimates)[]) p.ultimates[k] = 0;
  p.equippedSkills = [];
  p.equippedUltimate = null;
  p.clearedFloors = [];
  p.unlockedFloor = 1;
  store.saveProfile(p);
}
game.syncProfile();

const held = new Set<string>();
function key(type: 'keydown' | 'keyup', code: string) {
  win.emit(type, {
    code,
    repeat: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    target: { tagName: 'BODY' },
    preventDefault() {},
  });
}

interface Cleared {
  floor: number;
  wave: number;
  kills: number;
  time: number;
  score: number;
  foesTotal: number;
  bossName?: string;
}
let cleared: Cleared | null = null;
let over: any = null;
game.onFloorClear = (r) => {
  cleared = { ...r } as Cleared;
};
game.onGameOver = (r) => {
  over = r;
};

function steer(want: Set<string>) {
  for (const k of [...held])
    if (!want.has(k)) {
      key('keyup', k);
      held.delete(k);
    }
  for (const k of want)
    if (!held.has(k)) {
      key('keydown', k);
      held.add(k);
    }
}

function decide() {
  const w = game.world;
  const p = w.player;
  let tx = w.w / 2;
  let ty = w.h / 2;
  let best = 1e9;
  for (const m of w.motes) {
    const d = Math.hypot(m.x - p.x, m.y - p.y);
    if (d < best) {
      best = d;
      tx = m.x;
      ty = m.y;
    }
  }
  let ex = 0;
  let ey = 0;
  let ed = 1e9;
  for (const e of w.enemies) {
    if (!e.alive || e.state === 0) continue;
    const d = Math.hypot(e.x - p.x, e.y - p.y);
    if (d < ed) {
      ed = d;
      ex = e.x - p.x;
      ey = e.y - p.y;
    }
  }
  if (best > 900 && ed < 1e8) {
    tx = p.x + ex;
    ty = p.y + ey;
  }
  let dx = tx - p.x;
  let dy = ty - p.y;
  for (const e of w.enemies) {
    if (!e.alive) continue;
    const ax = p.x - e.x;
    const ay = p.y - e.y;
    const d = Math.hypot(ax, ay) || 1;
    const R = e.type === 3 ? 190 : 115;
    if (d < R) {
      const f = ((R - d) / R) * 260;
      dx += (ax / d) * f;
      dy += (ay / d) * f;
    }
  }
  return { dx, dy, ex, ey, ed };
}

function invariant(floor: number, frame: number) {
  const w = game.world;
  const p = w.player;
  const tag = `F${floor} f${frame}`;
  if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) problems.push(`${tag}: player position not finite`);
  if (!Number.isFinite(w.score) || w.score < 0) problems.push(`${tag}: bad score ${w.score}`);
  if (!Number.isFinite(w.mult) || w.mult < 1 || w.mult > 10) problems.push(`${tag}: bad mult ${w.mult}`);
  if (p.x < 0 || p.x > w.w || p.y < 0 || p.y > w.h) problems.push(`${tag}: player escaped arena`);
  if (w.bullets.length > 96) problems.push(`${tag}: bullets over cap (${w.bullets.length})`);
  if (w.hazards.length > 32) problems.push(`${tag}: hazards over cap (${w.hazards.length})`);
  if (w.wakes.length > 48) problems.push(`${tag}: wakes over cap (${w.wakes.length})`);
  if (w.blades.length > 36) problems.push(`${tag}: blades over cap (${w.blades.length})`);
  if (w.motes.length > 33) problems.push(`${tag}: motes over cap (${w.motes.length})`);
  if (w.enemies.length > 90) problems.push(`${tag}: enemies over cap (${w.enemies.length})`);
  for (const e of w.enemies) {
    if (!Number.isFinite(e.x) || !Number.isFinite(e.y)) problems.push(`${tag}: enemy ${e.name} position not finite`);
    if (e.x < -2 || e.x > w.w + 2 || e.y < -2 || e.y > w.h + 2) problems.push(`${tag}: ${e.name} escaped arena`);
    if (!Number.isFinite(e.hp)) problems.push(`${tag}: ${e.name} hp not finite`);
  }
  for (const b of w.bullets) {
    if (!Number.isFinite(b.x) || !Number.isFinite(b.y)) problems.push(`${tag}: bullet position not finite`);
  }
}

function fieldBoss() {
  return game.world.enemies.find((e) => e.bossKind !== 'none') ?? null;
}

function playFloor(floor: number, budgetSec: number) {
  cleared = null;
  over = null;
  game.startGame(floor);
  if (game.screen === 'briefing') game.beginBossFight();
  if (game.screen !== 'playing') {
    problems.push(`F${floor}: did not enter play (screen=${game.screen})`);
    return;
  }
  const t0 = game.world.time;
  const frames = Math.round(budgetSec * 60);
  let dashCd = 0;
  // launchFloor leaves wave at floor-1 until the intro timer fires; the first transition is expected.
  let lastFloor = game.wave;
  let waveSettled = false;
  for (let i = 0; i < frames; i++) {
    if (game.screen !== 'playing') break;
    const w = game.world;
    // god mode: this run tests floor machinery, not player death
    w.player.hp = w.player.maxHp;
    w.player.invuln = Math.max(w.player.invuln, 0.05);
    const { dx, dy, ex, ey, ed } = decide();
    const want = new Set<string>();
    dashCd -= 1000 / 60;
    const dash = ed < 200 && dashCd <= 0;
    const ux = dash ? ex : dx;
    const uy = dash ? ey : dy;
    if (ux > 12) want.add('KeyD');
    else if (ux < -12) want.add('KeyA');
    if (uy > 12) want.add('KeyS');
    else if (uy < -12) want.add('KeyW');
    steer(want);
    if (dash) {
      key('keydown', 'Space');
      key('keyup', 'Space');
      dashCd = 420;
    }
    if (w.player.skillCd <= 0 && (ed < 420 || fieldBoss())) {
      key('keydown', 'KeyE');
      key('keyup', 'KeyE');
    }
    h.frame();
    if (i % 30 === 0) invariant(floor, i);
    if (game.wave !== lastFloor) {
      if (waveSettled) problems.push(`F${floor}: wave changed mid-floor to ${game.wave}`);
      else waveSettled = game.wave === floor;
      lastFloor = game.wave;
    }
  }
  steer(new Set());
  // Floor 100 routes a victory through onGameOver (Tower Conquered), not onFloorClear.
  const victory = !cleared && over?.victory === true && over.wave === floor;
  if (!cleared && !victory) {
    const w = game.world;
    problems.push(
      `F${floor}: NOT CLEARED after ${budgetSec}s (screen=${game.screen}, enemies=${w.enemies.length}, spawns=${w.spawns.length}, boss=${fieldBoss()?.name ?? '-'})`,
    );
    return;
  }
  const r = (cleared ?? over) as Cleared;
  expect(r.wave === floor, `F${floor}: clear reported wave ${r.wave}`);
  expect(game.wave === floor, `F${floor}: game.wave is ${game.wave} after clear`);
  expect(r.kills > 0, `F${floor}: cleared with 0 kills`);
  expect(
    game.screen === (victory ? 'gameover' : 'floorclear'),
    `F${floor}: screen is ${game.screen} after clear`,
  );
  const elapsed = Math.round(game.world.time - t0);
  expect(elapsed <= budgetSec, `F${floor}: cleared within budget (${elapsed}s)`);
}

console.log('=== FULL 100-FLOOR CLIMB ===');
const climbStart = Date.now();
const report = store.commitFloorOutcome({
  floor: 0, cleared: false, flawless: false, wasBoss: false, wasMiniBoss: false,
  kills: 0, motes: 0, slicedBullets: 0, bestChain: 0, maxMult: 1,
});
void report;

for (let floor = 1; floor <= MAX_FLOOR; floor++) {
  playFloor(floor, floor % 10 === 0 ? 150 : 90);
  const r = (cleared ?? (over?.victory ? over : null)) as Cleared | null;
  if (!r) break;
  const outcome = store.commitFloorOutcome({
    floor,
    cleared: true,
    flawless: false,
    wasBoss: floor % 10 === 0,
    wasMiniBoss: floor % 5 === 0 && floor % 10 !== 0,
    kills: r.kills,
    motes: 0,
    slicedBullets: 0,
    bestChain: 1,
    maxMult: 1,
  });
  expect(outcome.profile.unlockedFloor === Math.min(MAX_FLOOR, floor + 1), `F${floor}: unlock advanced to ${outcome.profile.unlockedFloor}`);
  // A real player equips the skills and ultimate they just earned; do the same so the climb mirrors play.
  {
    const p = outcome.profile;
    const owned = (Object.keys(p.skills) as (keyof typeof p.skills)[]).filter((id) => p.skills[id] > 0);
    p.equippedSkills = owned.slice(-3);
    if (!p.equippedUltimate) {
      const ults = (Object.keys(p.ultimates) as (keyof typeof p.ultimates)[]).filter((id) => p.ultimates[id] > 0);
      if (ults.length) p.equippedUltimate = ults[ults.length - 1];
    }
    store.saveProfile(p);
    game.syncProfile(p);
  }
  if (floor % 10 === 0) {
    expect(outcome.newSkills.length > 0 || floor === 100, `F${floor}: boss granted a skill/ultimate`);
    expect(!!r.bossName, `F${floor}: clear reports the boss name`);
  }
  const nextScreenBefore = game.screen;
  if (floor < MAX_FLOOR) {
    game.nextFloor();
    expect(game.screen === 'playing' || game.screen === 'briefing', `F${floor}: NEXT does not dead-end (was ${nextScreenBefore}, now ${game.screen})`);
    const expectedNext = floor + 1;
    if (game.screen === 'briefing') {
      expect(game.briefingFloor === expectedNext, `F${floor}: next briefing is ${expectedNext} (got ${game.briefingFloor})`);
      game.beginBossFight();
    } else {
      for (let i = 0; i < 40 && game.wave !== expectedNext; i++) h.frame();
      expect(game.wave === expectedNext, `F${floor}: next floor is ${expectedNext} (got ${game.wave})`);
    }
  }
  console.log(
    `  F${String(floor).padStart(3)} clear  ${String(r.kills).padStart(3)} kills  ${String(Math.round(r.time)).padStart(3)}s  score ${r.score}  shards ${outcome.totalShardsGained}  sector ${SECTORS[Math.floor((floor - 1) / 10)].name}`,
  );
}

console.log('=== VICTORY CAP ===');
{
  const p = store.loadProfile();
  expect(p.clearedFloors.length === 100, `all 100 floors recorded (${p.clearedFloors.length})`);
  expect(p.clearedFloors.includes(100), 'floor 100 recorded');
  expect(game.wave === 100 || over === null, 'wave stayed at 100');
  expect(game.screen === 'gameover' || p.clearedFloors.length < 100, `final state is gameover (got ${game.screen})`);
  expect(!!over && over.victory === true, 'victory result emitted on floor 100');
  const unlocked = SKILLS.length + ULTIMATES.length;
  expect(Object.values(p.skills).filter((v) => v > 0).length + Object.values(p.ultimates).filter((v) => v > 0).length === unlocked, `all ${unlocked} unlocks earned`);
  expect(BOSS_ENCOUNTERS.length === 20, 'all 20 boss encounters exist');
}

console.log('=== PORTRAIT BOSS PASS ===');
{
      win.innerWidth = 390;
    win.innerHeight = 844;
    game.resize();
    h.frame();
  for (const floor of [5, 55, 100]) {
    cleared = null;
    over = null;
    game.startGame(floor);
    if (game.screen === 'briefing') game.beginBossFight();
    const w = game.world;
    expect(w.w < w.h, `F${floor} portrait: arena is tall (${Math.round(w.w)}x${Math.round(w.h)})`);
    const frames = Math.round((floor === 100 ? 150 : 100) * 60);
    let dashCd = 0;
    for (let i = 0; i < frames && game.screen === 'playing'; i++) {
      const { dx, dy, ex, ey, ed } = decide();
      w.player.hp = w.player.maxHp;
      w.player.invuln = Math.max(w.player.invuln, 0.05);
      const want = new Set<string>();
      dashCd -= 1000 / 60;
      const dash = ed < 200 && dashCd <= 0;
      const ux = dash ? ex : dx;
      const uy = dash ? ey : dy;
      if (ux > 12) want.add('KeyD');
      else if (ux < -12) want.add('KeyA');
      if (uy > 12) want.add('KeyS');
      else if (uy < -12) want.add('KeyW');
      steer(want);
      if (dash) {
        key('keydown', 'Space');
        key('keyup', 'Space');
        dashCd = 420;
      }
      if (w.player.skillCd <= 0) {
        key('keydown', 'KeyE');
        key('keyup', 'KeyE');
      }
      h.frame();
      if (i % 30 === 0) invariant(floor, i);
    }
    steer(new Set());
    const portraitClear = cleared ?? (over?.victory ? over : null);
    expect(!!portraitClear, `F${floor} portrait: boss cleared (screen=${game.screen})`);
    if (portraitClear) console.log(`  F${floor} portrait clear: ${portraitClear.bossName} in ${Math.round(portraitClear.time)}s`);
  }
  win.innerWidth = 1280;
  win.innerHeight = 720;
  game.resize();
  h.frame();
}

console.log('=== RESTART / QUIT SAFETY ===');
{
  game.startGame(3);
  h.frame(40);
  const snap = game.takeQuitSnapshot();
  expect(!!snap && snap.wave === 3, 'mid-floor quit snapshot works after a full climb');
  expect(game.takeQuitSnapshot() === null, 'quit snapshot only saves once');
  game.restart();
  expect(game.screen === 'playing' && game.world.score === 0, 'restart from a fresh floor resets the run score');
}

const seconds = ((Date.now() - climbStart) / 1000).toFixed(1);
console.log(`\n${checks} checks, ${problems.length} problem(s), ${seconds}s wall clock`);
if (problems.length) {
  for (const p of problems.slice(0, 60)) console.log(' -', p);
  h.close();
  process.exit(1);
}
console.log('ALL 100 FLOORS PLAYED CLEAN');
h.close();
process.exit(0);
