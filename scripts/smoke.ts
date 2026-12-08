// Headless smoke test: runs the real game loop with a stubbed DOM/canvas and
// bot-driven input. Not part of the app bundle.
//
//   npx tsx scripts/smoke.ts

/* eslint-disable @typescript-eslint/no-explicit-any */

class Target {
  listeners: Record<string, ((e: any) => void)[]> = {};
  addEventListener(type: string, fn: (e: any) => void) {
    (this.listeners[type] ||= []).push(fn);
  }
  removeEventListener(type: string, fn: (e: any) => void) {
    const l = this.listeners[type];
    if (!l) return;
    const i = l.indexOf(fn);
    if (i >= 0) l.splice(i, 1);
  }
  emit(type: string, ev: any) {
    for (const fn of [...(this.listeners[type] || [])]) fn(ev);
  }
}

function makeCtx() {
  const gradient = { addColorStop() {} };
  const storeObj: Record<string, unknown> = {
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    measureText: () => ({ width: 10 }),
  };
  return new Proxy(storeObj, {
    get(t, k) {
      if (k in t) return t[k];
      return () => undefined;
    },
    set(t, k, v) {
      t[k as string] = v;
      return true;
    },
  });
}

function makeEl() {
  const classes = new Set<string>();
  const el: any = {
    children: [] as any[],
    style: {
      setProperty(k: string, v: string) {
        (this as any)[k] = v;
      },
    },
    classList: {
      toggle(c: string, on: boolean) {
        if (on) classes.add(c);
        else classes.delete(c);
      },
    },
    textContent: '',
    classes,
    querySelector: () => makeEl(),
    animate: () => undefined,
    blur: () => undefined,
  };
  return el;
}

const ctx = makeCtx();
const canvas: any = Object.assign(new Target(), {
  width: 0,
  height: 0,
  style: {},
  getContext: () => ctx,
  setPointerCapture: () => undefined,
});

const win: any = Object.assign(new Target(), {
  innerWidth: 1280,
  innerHeight: 720,
  devicePixelRatio: 1,
});
const doc: any = Object.assign(new Target(), {
  hidden: false,
  createElement: () => Object.assign(new Target(), { width: 0, height: 0, style: {}, getContext: () => ctx }),
  fonts: { load: async () => [] },
});

let now = 1000;
let rafCb: ((t: number) => void) | null = null;
const g = globalThis as any;
g.window = win;
g.document = doc;
g.performance = { now: () => now };
g.requestAnimationFrame = (cb: (t: number) => void) => {
  rafCb = cb;
  return 1;
};
g.cancelAnimationFrame = () => {
  rafCb = null;
};

const { Game, isLevelBossFloor, isMiniBossFloor } = await import('../src/game/game');
const cfg = await import('../src/game/config');
const { audio } = await import('../src/game/audio');
const { Hud } = await import('../src/game/hud');
const store = await import('../src/game/storage');

const hud = new Hud();
const lives = makeEl();
lives.children = Array.from({ length: 8 }, () => makeEl());
const dash = makeEl();
dash.children = Array.from({ length: 5 }, () => makeEl());
const pw = makeEl();
pw.children = [makeEl(), makeEl(), makeEl()];
const els: Record<string, any> = {};
for (const k of [
  'score',
  'best',
  'shards',
  'wave',
  'sector',
  'floorProg',
  'floorFill',
  'foes',
  'mult',
  'multWrap',
  'multBar',
  'heatBar',
  'shield',
  'hint',
  'dashBtn',
  'dashBtnCount',
  'skillHud',
  'skillName',
  'skillState',
  'skillFill',
  'skillBtn',
  'skillBtnText',
  'bossWrap',
  'bossTag',
  'bossName',
  'bossFill',
])
  els[k] = makeEl();
els.lives = lives;
els.dash = dash;
els.pw = pw;
hud.bind(els);

const game = new Game(canvas, audio, hud, true);
const screens: string[] = [];
let lastClear: any = null;
let lastOver: any = null;
game.onScreen = (s) => screens.push(s);
game.onFloorClear = (r) => {
  lastClear = r;
};
game.onGameOver = (r) => {
  lastOver = r;
};
game.start();

const problems: string[] = [];
const stats = { frames: 0, ms: 0, maxEnemies: 0, maxSparks: 0, maxRings: 0, maxTexts: 0, maxMotes: 0 };

function expect(cond: boolean, msg: string) {
  if (!cond) problems.push(msg);
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${msg}`);
}

function check(tag: string) {
  const w = game.world;
  const p = w.player;
  const all = [p, ...w.enemies, ...w.motes, ...w.pickups];
  for (const o of all) {
    if (!Number.isFinite(o.x) || !Number.isFinite(o.y)) {
      problems.push(`${tag}: non-finite position`);
      return;
    }
  }
  if (p.x < 0 || p.x > w.w || p.y < 0 || p.y > w.h) problems.push(`${tag}: player out of arena`);
  if (!Number.isFinite(w.score)) problems.push(`${tag}: score NaN`);
  if (w.mult < 1 || w.mult > 10) problems.push(`${tag}: mult out of range ${w.mult}`);
  if (w.enemies.length > 80) problems.push(`${tag}: too many enemies ${w.enemies.length}`);
  if (w.spawns.length > 40) problems.push(`${tag}: too many spawns`);
  if (w.motes.length > 40) problems.push(`${tag}: too many motes`);
}

function frame(dtMs = 1000 / 60) {
  now += dtMs;
  const cb = rafCb;
  if (!cb) throw new Error('no animation frame scheduled');
  const t0 = process.hrtime.bigint();
  cb(now);
  stats.ms += Number(process.hrtime.bigint() - t0) / 1e6;
  stats.frames++;
  const w = game.world;
  stats.maxEnemies = Math.max(stats.maxEnemies, w.enemies.length);
  stats.maxSparks = Math.max(stats.maxSparks, game.fx.sparks.length);
  stats.maxRings = Math.max(stats.maxRings, game.fx.rings.length);
  stats.maxTexts = Math.max(stats.maxTexts, game.fx.texts.length);
  stats.maxMotes = Math.max(stats.maxMotes, w.motes.length);
}

function settle() {
  let guard = 0;
  while ((game.screen === 'dying' || game.screen === 'paused') && guard++ < 600) frame();
}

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

function pointer(type: string, id: number, x: number, y: number, ptype = 'touch') {
  canvas.emit(type, {
    pointerId: id,
    clientX: x,
    clientY: y,
    pointerType: ptype,
    button: 0,
    preventDefault() {},
  });
}

function steerKeys(want: Set<string>, held: Set<string>) {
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
  let near = false;
  let ex = 0;
  let ey = 0;
  let ed = 1e9;
  for (const e of w.enemies) {
    const d = Math.hypot(e.x - p.x, e.y - p.y);
    if (d < ed) {
      ed = d;
      ex = e.x - p.x;
      ey = e.y - p.y;
    }
  }
  // If no motes are nearby, stalk toward the nearest enemy so discrete floors clear briskly
  if (best > 900 && ed < 1e8) {
    tx = p.x + ex;
    ty = p.y + ey;
  }
  let dx = tx - p.x;
  let dy = ty - p.y;
  for (const e of w.enemies) {
    const ax = p.x - e.x;
    const ay = p.y - e.y;
    const d = Math.hypot(ax, ay) || 1;
    const R = e.type === 3 ? 190 : 115;
    if (d < R && p.charges < 1) {
      const f = ((R - d) / R) * 260;
      dx += (ax / d) * f;
      dy += (ay / d) * f;
    }
  }
  if (ed < 165) near = true;
  return { dx, dy, near, ex, ey, ed };
}

function runKeyboard(seconds: number, tag: string, dtMs = 1000 / 60, useSkill = true) {
  const held = new Set<string>();
  let dashCd = 0;
  const frames = Math.round((seconds * 1000) / dtMs);
  for (let i = 0; i < frames; i++) {
    if (game.screen !== 'playing') break;
    const { dx, dy, near, ex, ey, ed } = decide();
    const want = new Set<string>();
    if (dx > 12) want.add('KeyD');
    else if (dx < -12) want.add('KeyA');
    if (dy > 12) want.add('KeyS');
    else if (dy < -12) want.add('KeyW');
    dashCd -= dtMs;
    const dash = near && dashCd <= 0 && game.world.player.charges >= 1;
    if (dash) {
      want.clear();
      if (ex > 4) want.add('KeyD');
      else if (ex < -4) want.add('KeyA');
      if (ey > 4) want.add('KeyS');
      else if (ey < -4) want.add('KeyW');
    }
    steerKeys(want, held);
    if (dash) {
      key('keydown', 'Space');
      key('keyup', 'Space');
      dashCd = 450;
    }
    if (useSkill && ed < 260 && game.world.player.skillCd <= 0) {
      key('keydown', 'KeyE');
      key('keyup', 'KeyE');
    }
    frame(dtMs);
    check(tag);
  }
  steerKeys(new Set(), held);
}

function runTouch(seconds: number, tag: string) {
  let fx = 200;
  let fy = 300;
  let down = false;
  let dashCd = 0;
  let useSecondFinger = true;
  const frames = Math.round(seconds * 60);
  for (let i = 0; i < frames; i++) {
    if (game.screen !== 'playing') break;
    const { dx, dy, near, ex, ey } = decide();
    dashCd -= 16.7;
    const dash = near && dashCd <= 0 && game.world.player.charges >= 1;
    const ux = dash ? ex : dx;
    const uy = dash ? ey : dy;
    const l = Math.hypot(ux, uy) || 1;
    const step = Math.min(9, l / 6);
    const nx = fx + (ux / l) * step;
    const ny = fy + (uy / l) * step;
    if (down && (nx < 20 || nx > win.innerWidth - 20 || ny < 20 || ny > win.innerHeight - 20)) {
      pointer('pointerup', 1, fx, fy);
      down = false;
      fx = win.innerWidth / 2;
      fy = win.innerHeight / 2;
    }
    if (!down) {
      pointer('pointerdown', 1, fx, fy);
      down = true;
    }
    fx = Math.max(20, Math.min(win.innerWidth - 20, nx));
    fy = Math.max(20, Math.min(win.innerHeight - 20, ny));
    pointer('pointermove', 1, fx, fy);
    if (dash) {
      if (useSecondFinger) {
        pointer('pointerdown', 2, 320, 600);
        pointer('pointerup', 2, 320, 600);
      } else {
        pointer('pointerup', 1, fx, fy);
        pointer('pointerdown', 1, fx, fy);
        pointer('pointerup', 1, fx, fy);
        down = false;
      }
      useSecondFinger = !useSecondFinger;
      dashCd = 480;
    }
    frame();
    check(tag);
  }
  if (down) pointer('pointerup', 1, fx, fy);
}

// ---------------------------------------------------------------- scenarios

console.log('--- attract mode');
for (let i = 0; i < 60 * 20; i++) {
  frame();
  check('demo');
}
expect(game.screen === 'title', 'stays on the title screen');
expect(game.world.demo, 'world is in demo mode');
expect(game.world.player.moved > 200, `demo autopilot moves (${Math.round(game.world.player.moved)}u)`);
expect(game.world.kills > 0, `demo autopilot slashes enemies (${game.world.kills})`);

console.log('--- discrete Floor 1 play -> stops on Floor Clear screen & grants Shards + Achievements');
lastClear = null;
game.startGame(1);
expect(game.screen === 'playing', 'startGame(1) enters play');
expect(game.world.motes.length === 6, 'six motes greet the player');
for (let i = 0; i < 40; i++) frame();
expect((game as any).foesTotal === 8, `Floor 1 has 8 enemies (${(game as any).foesTotal})`);
runKeyboard(10, 'first10');
expect(game.world.score > 0 && game.world.kills > 0, `action & kills within first 10s (kills=${game.world.kills})`);

// Finish clearing Floor 1
for (let i = 0; i < 120 && game.screen === 'playing'; i++) {
  game.world.player.hp = game.world.player.maxHp;
  runKeyboard(0.5, 'floor1');
}
expect(game.screen === 'floorclear', `clearing Floor 1 stops on floorclear screen (got ${game.screen})`);
expect(!!lastClear && lastClear.wave === 1 && lastClear.cleared === true, 'onFloorClear emitted for Floor 1');

// Verify Floor 1 stays paused on floorclear (does NOT auto-start Floor 2!)
for (let i = 0; i < 120; i++) frame();
expect(
  game.screen === 'floorclear' && game.wave === 1,
  'game does NOT auto-advance to Floor 2 until player chooses Next Floor',
);

const rep1 = store.commitFloorOutcome({
  floor: lastClear.wave,
  cleared: true,
  flawless: true,
  wasBoss: false,
  wasMiniBoss: false,
  kills: lastClear.kills,
  motes: lastClear.motes,
  slicedBullets: lastClear.slicedBullets,
  bestChain: lastClear.bestChain,
  maxMult: lastClear.maxMult,
});
console.log(
  `    Floor 1 rewards: +${rep1.totalShardsGained} shards, achievements: ${rep1.newlyUnlocked.map((a) => a.name).join(', ')}`,
);
expect(rep1.totalShardsGained >= 100, `Floor 1 awards useful Starlight Shards (+${rep1.totalShardsGained})`);
expect(rep1.profile.unlockedFloor === 2, 'clearing Floor 1 unlocks Floor 2');
expect(
  rep1.newlyUnlocked.some((a) => a.id === 'first_clear'),
  'unlocks FIRST SPARK achievement on Floor 1 clear',
);

console.log('--- Arrow Forge upgrades, three skill slots, one ultimate slot');
{
  // A save that has cleared the level bosses on floors 10-50, so their skills are already revealed.
  const prof = store.loadProfile();
  prof.shards += 3500;
  prof.clearedFloors = [1, 2, 3, 4, 5, 10, 20, 25, 30, 40];
  store.saveProfile(prof);
  const granted = store.loadProfile();
  expect(granted.skills.arc_chain === 1 && granted.skills.shadow_step === 1 && granted.skills.time_dilation === 0, 'cleared level bosses reveal their skills at Level 1');
  expect(granted.ultimates.ult_starfall === 1 && granted.ultimates.ult_singularity === 0, 'only Floor 25 ultimate is revealed so far');
  expect(!store.upgradeSkill('railstorm').ok, 'a skill from an undefeated boss cannot be upgraded');

  for (let i = 0; i < 4; i++) store.upgradeArrowStat('edge');
  for (let i = 0; i < 3; i++) store.upgradeArrowStat('thruster');
  for (let i = 0; i < 2; i++) store.upgradeArrowStat('hull');
  for (let i = 0; i < 3; i++) store.upgradeArrowStat('wings');
  for (let i = 0; i < 2; i++) store.upgradeArrowStat('breaker');
  store.upgradeSkill('arc_chain');
  store.upgradeSkill('arc_chain');
  for (let i = 0; i < 3; i++) store.upgradeSkill('seeker_wisps');
  store.upgradeSkill('afterburn');

  store.toggleEquipSkill('arc_chain');
  store.toggleEquipSkill('seeker_wisps');
  store.toggleEquipSkill('afterburn');
  let updated = store.loadProfile();
  expect(updated.arrow.edge === 4, 'Arrow Blade Edge upgraded to Lv 4');
  expect(updated.achievements.includes('arrow_smith'), 'ARROWSMITH achievement unlocked from upgrading arrow');
  expect(updated.equippedSkills.length === 3, `three skills equipped (${updated.equippedSkills.join(', ')})`);
  updated = store.toggleEquipSkill('shadow_step');
  expect(
    updated.equippedSkills.length === 3 && updated.equippedSkills.includes('shadow_step') && !updated.equippedSkills.includes('arc_chain'),
    'a fourth skill replaces the oldest; the cap stays at three',
  );
  updated = store.toggleEquipSkill('arc_chain');
  updated = store.toggleEquipSkill('seeker_wisps');
  updated = store.toggleEquipSkill('afterburn');
  updated = store.equipUltimate('ult_starfall');
  expect(updated.equippedUltimate === 'ult_starfall', 'Floor 25 ultimate equipped');
  updated = store.equipUltimate('ult_singularity');
  expect(updated.equippedUltimate === 'ult_starfall', 'an unearned ultimate cannot replace the equipped one');

  game.nextFloor();
  expect(game.screen === 'playing', 'nextFloor() launches Floor 2');
  expect(game.world.player.maxHp === 5, `Hull Plating applies +2 lives (maxHp=${game.world.player.maxHp})`);
  expect(game.world.player.maxCharges === 4, `Thruster Core Lv 3 applies +1 dash (maxCharges=${game.world.player.maxCharges})`);
  expect(game.world.player.visualTier >= 2, `Upgraded Arrow evolves visual tier (${game.world.player.visualTier})`);
  expect(game.world.wisps.length === 2, `two orbiting wisps from Seeker Wisps Lv 4 (${game.world.wisps.length})`);

  let sawWakes = false;
  for (let i = 0; i < 140 && game.screen === 'playing'; i++) {
    runKeyboard(0.25, 'floor2-skills', 1000 / 60, false);
    if (game.world.wakes.length > 0) sawWakes = true;
  }
  expect(sawWakes, 'Afterburn Wake leaves a scorching plasma trail');
  expect(game.screen === 'floorclear' && game.wave === 2, `Floor 2 cleared cleanly (screen=${game.screen})`);
  expect((game as any).foesTotal === 12, `Floor 2 has 1.5x the enemies of Floor 1 (${(game as any).foesTotal})`);
}

console.log('--- pause / resume / restart');
game.startGame(3);
runKeyboard(2, 'kb2');
key('keydown', 'KeyP');
key('keyup', 'KeyP');
frame();
expect(game.screen === 'paused', 'P pauses');
const tPaused = game.world.time;
for (let i = 0; i < 45; i++) frame();
expect(game.world.time === tPaused, 'world is frozen while paused');
key('keydown', 'Escape');
key('keyup', 'Escape');
frame();
expect(game.screen === 'playing', 'Esc resumes');
key('keydown', 'KeyR');
key('keyup', 'KeyR');
frame();
expect(game.screen === 'playing' && game.world.score === 0, 'R retries the current floor instantly');

console.log('--- touch run (phone portrait 390x844)');
win.innerWidth = 390;
win.innerHeight = 844;
win.emit('resize', {});
frame();
game.startGame(3);
runTouch(35, 'touch');
settle();
expect(game.world.score > 0 && game.world.kills > 0, `touch bot scores & kills (kills=${game.world.kills})`);
expect(game.input.isTouch, 'touch mode detected');

console.log('--- idle player dies and salvages shards');
win.innerWidth = 1280;
win.innerHeight = 720;
win.emit('resize', {});
lastOver = null;
game.startGame(8);
let guard = 0;
while (game.screen !== 'gameover' && guard++ < 60 * 180) {
  frame();
  check('idle');
}
expect(game.screen === 'gameover' && !!lastOver && !lastOver.cleared, 'idle player is defeated on Floor 8');

console.log('--- 100-floor monotonic difficulty curve & boss schedule');
{
  let prev = game.floorDifficulty(1);
  let monotonic = true;
  for (let f = 2; f <= 100; f++) {
    const cur = game.floorDifficulty(f);
    if (cur.speedMul <= prev.speedMul || cur.budget < prev.budget || cur.interval > prev.interval) {
      monotonic = false;
    }
    prev = cur;
  }
  expect(monotonic, 'every floor from 1 to 100 scales harder than the last');
  const minis: number[] = [];
  const bosses: number[] = [];
  for (let f = 1; f <= 100; f++) {
    if (isMiniBossFloor(f)) minis.push(f);
    if (isLevelBossFloor(f)) bosses.push(f);
  }
  expect(
    minis.join(',') === '5,15,25,35,45,55,65,75,85,95',
    `mini-bosses every 5 floors (${minis.join(',')})`,
  );
  expect(
    bosses.join(',') === '10,20,30,40,50,60,70,80,90,100',
    `level bosses every 10 floors up to 100 (${bosses.join(',')})`,
  );
}

console.log('--- Floor 5 Mini-Boss encounter -> stops on floorclear');
{
  lastClear = null;
  game.startGame(5);
  expect(game.screen === 'briefing', 'Boss entry waits for player confirmation');
  game.beginBossFight();
  for (let i = 0; i < 100; i++) frame();
  const mb = game.world.enemies.find((e) => e.bossKind === 'mini');
  expect(!!mb && mb.maxHp > 1, `Floor 5 spawns multi-HP mini-boss (${mb?.name} ${mb?.maxHp} HP)`);
  expect(els.bossWrap.classes.has('on'), 'HUD boss health bar activates for mini-boss');
  for (let i = 0; i < 60 * 25 && game.screen === 'playing'; i++) {
    game.world.player.hp = game.world.player.maxHp;
    runKeyboard(0.25, 'miniboss');
  }
  expect(
    game.screen === 'floorclear' &&
      !!lastClear &&
      lastClear.wave === 5 &&
      lastClear.wasMiniBoss &&
      lastClear.bossName === cfg.MINI_BOSSES[0].name,
    `defeating Floor 5 mini-boss enters floorclear reward screen`,
  );
}

console.log('--- Floor 10 Level Boss encounter & Phase 2 enrage -> stops on floorclear');
{
  lastClear = null;
  game.startGame(10);
  expect(game.screen === 'briefing', 'Boss entry waits for player confirmation');
  game.beginBossFight();
  for (let i = 0; i < 110; i++) frame();
  const lb = game.world.enemies.find((e) => e.bossKind === 'boss');
  expect(!!lb && lb.armor && lb.maxHp >= 18, `Floor 10 spawns armored level boss (${lb?.name} ${lb?.maxHp} HP)`);
  // Observe the full signature before the upgraded bot is allowed to burst down the boss.
  game.world.player.invuln = 5;
  for (let i = 0; i < 185; i++) frame();
  game.world.player.invuln = 0;
  let sawPhase2 = false;
  let sawBullets = game.world.bullets.length > 0 || game.world.hazards.length > 0;
  for (let i = 0; i < 60 * 35 && game.screen === 'playing'; i++) {
    game.world.player.hp = game.world.player.maxHp;
    if (lb && lb.phase >= 1) sawPhase2 = true;
    if (game.world.bullets.length > 0) sawBullets = true;
    runKeyboard(1 / 30, 'levelboss');
  }
  expect(sawBullets, 'level boss fires projectile volleys');
  expect(sawPhase2, 'level boss enters Phase 2 enrage at 50% HP');
  expect(
    game.screen === 'floorclear' &&
      !!lastClear &&
      lastClear.wave === 10 &&
      lastClear.wasBoss &&
      lastClear.bossName === cfg.LEVEL_BOSSES[0].name,
    'defeating Floor 10 boss enters floorclear reward screen',
  );
}

console.log('--- Deep Floor 52 defeatability with upgraded Arrow & Arc Lightning');
{
  store.toggleEquipSkill('arc_chain');
  lastClear = null;
  game.startGame(52);
  for (let i = 0; i < 60 * 45 && game.screen === 'playing'; i++) {
    game.world.player.hp = game.world.player.maxHp;
    runKeyboard(0.3, 'floor52');
  }
  expect(
    game.screen === 'floorclear' && !!lastClear && lastClear.wave === 52,
    `deep Floor 52 is completely defeatable (kills=${lastClear?.kills})`,
  );
}

console.log('--- Floor 200 Final Boss & Tower Victory cap');
{
  lastOver = null;
  game.startGame(200);
  expect(game.screen === 'briefing', 'Boss entry waits for player confirmation');
  game.beginBossFight();
  for (let i = 0; i < 120; i++) frame();
  const fb = game.world.enemies.find((e) => e.bossKind === 'boss');
  expect(!!fb && fb.name === 'OMEGA APOCALYPSE', `Floor 200 spawns Final Boss (${fb?.name})`);
  if (fb) {
    fb.reviveCount = 1;
    fb.phase = 3;
    fb.armor = false;
    fb.hp = 1;
  }
  for (let i = 0; i < 60 * 12 && game.screen === 'playing'; i++) {
    game.world.player.hp = game.world.player.maxHp;
    runKeyboard(0.2, 'finalboss');
  }
  settle();
  expect(game.wave === 200, `floor is capped at 200 (got F${game.wave})`);
  expect(
    game.screen === 'gameover' && !!lastOver && lastOver.victory === true && lastOver.wave === 200,
    'clearing Floor 200 triggers Tower Victory state',
  );
}

console.log('--- guide, quit-persistence, boss names, boss HP & music');
{
  expect(store.loadSettings().onboarded === false, 'first-time players are shown the how-to-play guide');
  const names: string[] = [...cfg.MINI_BOSSES.map((b) => b.name), ...cfg.LEVEL_BOSSES.map((b) => b.name)];
  expect(new Set(names).size === names.length, `all ${names.length} mini-boss and level-boss names are unique`);
  let hpRises = true;
  for (let f = 2; f <= 100; f++) {
    if (cfg.miniBossHp(f) < cfg.miniBossHp(f - 1) || cfg.levelBossHp(f) < cfg.levelBossHp(f - 1)) hpRises = false;
  }
  expect(
    hpRises && cfg.miniBossHp(95) > cfg.miniBossHp(5) && cfg.levelBossHp(100) > cfg.levelBossHp(10),
    `boss HP grows with every floor (mini F5 ${cfg.miniBossHp(5)} → F95 ${cfg.miniBossHp(95)}, boss F10 ${cfg.levelBossHp(10)} → F100 ${cfg.levelBossHp(100)})`,
  );
  expect(
    cfg.LEVEL_BOSSES.every((b) => b.music.bpm >= 120 && b.tip.length > 0),
    'every level boss has its own music theme and lesson',
  );
  game.startGame(3);
  runKeyboard(4, 'quit');
  const snap1 = game.takeQuitSnapshot();
  const snap2 = game.takeQuitSnapshot();
  expect(!!snap1 && snap2 === null, 'quitting mid-floor saves the run exactly once');
}

console.log('--- perf (JS cost per frame)');
stats.frames = 0;
stats.ms = 0;
game.startGame(24);
for (let i = 0; i < 1800 && game.screen === 'playing'; i++) {
  game.world.player.hp = game.world.player.maxHp;
  runKeyboard(1 / 60, 'perf');
}
const perFrame = stats.ms / Math.max(1, stats.frames);
console.log(`    ${perFrame.toFixed(3)} ms/frame over ${stats.frames} frames`);
expect(perFrame < 2.5, 'update+draw stays well under a 16.6ms frame');

audio.stopMusic();
if (problems.length) {
  console.log(`\n${problems.length} PROBLEM(S):`);
  for (const p of problems.slice(0, 20)) console.log(' -', p);
  process.exit(1);
}
console.log('\nALL CHECKS PASSED');
process.exit(0);
