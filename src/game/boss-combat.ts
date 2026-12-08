import { getBossEncounter, type BossEncounter } from './bosses';

const SPECIAL_BOSS_FLOORS = new Set([25, 50, 75, 100, 125, 150, 175, 200]);
import { ST, MAX_FLOOR } from './config';
import { TAU, angleLerp, clamp, damp, segCircle } from './math';
import type { AudioEngine } from './audio';
import type { Fx } from './fx';
import type { Grid } from './grid';
import type { BossHazard, Enemy, World } from './types';

export interface BossCombat {
  world: World;
  fx: Fx;
  grid: Grid;
  audio: AudioEngine;
  floor: number;
  speed: number;
  /** adaptive pressure learned from this player */
  tempo: number;
  hazardWarning: number;
  hazardDuration: number;
  shot: (x: number, y: number, angle: number, speed: number, color: string, r?: number, options?: { turn?: number; delay?: number }) => void;
  later: (delay: number, action: () => void) => void;
  hurt: (x: number, y: number) => void;
}

function mark(c: BossCombat, e: Enemy, shape: BossHazard['shape'], x: number, y: number, r: number,
  warning = .95, duration = .28, x2 = x, y2 = y, burst = 0): void {
  if (c.world.hazards.length >= 32) return;
  c.world.hazards.push({
    ownerId: e.id, shape, x, y, x2, y2, r,
    warning: warning * c.hazardWarning,
    duration: duration * c.hazardDuration,
    color: e.color, age: 0, burst, fired: false,
  });
}

function ring(c: BossCombat, e: Enemy, count: number, angle: number, speed = 265, gap = false, inward = false, turn = 0): void {
  count = Math.round(count * (1 + Math.min(c.floor, 100) / 90 + Math.max(0, c.floor - 100) / 350 + (e.overloaded ? 0.8 : 0)));
  const radius = inward ? Math.min(c.world.w, c.world.h) * .55 : e.r + 10;
  for (let i = 0; i < count; i++) {
    if (gap && i < 3) continue;
    const a = angle + i / count * TAU;
    c.shot(e.x + Math.cos(a) * radius, e.y + Math.sin(a) * radius,
      a + (inward ? Math.PI : 0), speed, e.color, 6, { turn });
  }
}

function fan(c: BossCombat, e: Enemy, x: number, y: number, aim: number, count: number, spread: number, speed = 300, turn = 0): void {
  count = Math.round(count * (1 + Math.min(c.floor, 100) / 90 + Math.max(0, c.floor - 100) / 350 + (e.overloaded ? 0.8 : 0)));
  for (let i = 0; i < count; i++) {
    const a = aim + (i - (count - 1) / 2) * spread;
    c.shot(x, y, a, speed, e.color, 6, { turn });
  }
}

function curtain(c: BossCombat, e: Enemy, horizontal: boolean, reverse: boolean, gap: number): void {
  const w = c.world;
  const width = horizontal ? w.w : w.h;
  for (let pos = 25; pos < width; pos += 36) {
    if (Math.abs(pos - gap) < 82) continue;
    const x = horizontal ? pos : reverse ? w.w - 8 : 8;
    const y = horizontal ? reverse ? w.h - 8 : 8 : pos;
    const a = horizontal ? reverse ? -Math.PI / 2 : Math.PI / 2 : reverse ? Math.PI : 0;
    c.shot(x, y, a, 180 + c.floor * .7, e.color, 6.5);
  }
}

/** Each identity has its own executable signature; no modulo-based recycling. */
export function executeBossSignature(c: BossCombat, e: Enemy, encounter: BossEncounter): void {
  const w = c.world;
  const p = w.player;
  const aim = Math.atan2(p.y - e.y, p.x - e.x);
  const jitter = c.floor >= 101 ? (Math.random() - 0.5) * 0.9 : 0;
  const a0 = e.atk * .43 + jitter;
  // early bosses are slower and sparser so the first duels are readable
  const early = 0.72 + Math.min(1, c.floor / 30) * 0.28;
  const speed = (300 + c.floor * 1.5) * (e.overloaded ? 1.45 : 1) * early;
  const again = (t: number, fn: () => void) => c.later(t, () => { if (e.alive) fn(); });
  e.lastAttack = encounter.id;
  switch (encounter.id) {
    case 'rift-strike':
    case 'quantum-split':
    case 'iron-siege':
    case 'void-leech':
    case 'storm-totem':
    case 'frost-pack':
    case 'blood-orbit':
    case 'crystal-bastion':
    case 'shadow-mantis':
    case 'abyss-titan':
    case 'twin-lunge':
    case 'zigzag-dive':
      e.atkStep = encounter.id === 'twin-lunge' ? 2 : 3;
      e.state = ST.AIM;
      e.t = 0;
      return;
    case 'shard-fans':
      for (let i = 0; i < 3; i++) again(i * .42, () => {
        fan(c, e, e.x, e.y, Math.atan2(p.y - e.y, p.x - e.x), 5, .22, speed);
        c.audio.shoot();
      });
      break;
    case 'arc-mines':
      for (let i = 0; i < 3; i++) {
        const a = a0 + i * TAU / 3;
        mark(c, e, 'circle', clamp(p.x + Math.cos(a) * 65, 55, w.w - 55),
          clamp(p.y + Math.sin(a) * 65, 55, w.h - 55), 54, .9 + i * .24, .25, 0, 0, 6);
      }
      break;
    case 'solar-cross':
      for (let i = 0; i < 4; i++) {
        const a = a0 + i * Math.PI / 2;
        mark(c, e, 'line', e.x, e.y, 17, 1.05, .35,
          e.x + Math.cos(a) * 1000, e.y + Math.sin(a) * 1000);
      }
      break;
    case 'crescent-sweep':
      fan(c, e, e.x, e.y, aim, 7, .21, speed, .9 + e.phase * .25);
      fan(c, e, e.x, e.y, aim + Math.PI, 7, .21, speed, -.9 - e.phase * .25);
      break;
    case 'cinder-cage':
      for (let i = 0; i < 3; i++) again(i * .55, () => ring(c, e, 18, a0 + i * .55, speed * .8, true));
      break;
    case 'tidal-walls': {
      const horizontal = e.atk % 2 === 0;
      const extent = horizontal ? w.w : w.h;
      const gap = extent * (.35 + .3 * (e.atk % 2));
      curtain(c, e, horizontal, false, gap);
      again(.55, () => curtain(c, e, horizontal, true, extent - gap));
      break;
    }
    case 'echo-mirror': {
      const a = p.angle;
      for (const offset of [-80, 0, 80]) {
        const x = p.x - Math.sin(a) * offset;
        const y = p.y + Math.cos(a) * offset;
        mark(c, e, 'line', x - Math.cos(a) * 650, y - Math.sin(a) * 650, 13, 1.1, .3,
          x + Math.cos(a) * 650, y + Math.sin(a) * 650);
      }
      break;
    }
    case 'abyss-spiral':
      ring(c, e, 20, a0, 190, true, true, .38);
      if (e.phase) again(.65, () => ring(c, e, 20, a0 + 1.2, 225, true, true, -.3));
      break;
    case 'nebula-bend':
    case 'chrono-shatter':
    case 'magma-floor':
    case 'void-pull':
    case 'solar-downpour2':
    case 'abyssal-kraken2':
    case 'seraph-flame2':
    case 'hyperion-rail2':
    case 'eclipse-avatar2':
    case 'omega-apoc':
    case 'prism-lattice':
      for (let i = 0; i < 3; i++) {
        const a = a0 + i * TAU / 3;
        mark(c, e, 'line', e.x, e.y, 15, 1.05, .32, e.x + Math.cos(a) * 1000, e.y + Math.sin(a) * 1000);
      }
      again(1.1, () => ring(c, e, 12, a0 + .4, speed, true));
      break;
    case 'storm-tethers':
      for (let i = 0; i < 4; i++) {
        const a = a0 + i * Math.PI / 2;
        const x = clamp(e.x + Math.cos(a) * 260, 50, w.w - 50);
        const y = clamp(e.y + Math.sin(a) * 260, 50, w.h - 50);
        mark(c, e, 'line', e.x, e.y, 12, .95, .26, x, y);
        again(1.25, () => fan(c, e, x, y, Math.atan2(p.y - y, p.x - x), 3, .19, speed));
      }
      break;
    case 'ember-meteors':
      for (let i = 0; i < 5; i++) {
        const a = a0 + i / 5 * TAU;
        mark(c, e, 'circle', clamp(p.x + Math.cos(a) * 115, 60, w.w - 60),
          clamp(p.y + Math.sin(a) * 115, 60, w.h - 60), 52, .95 + i * .16, 1.5);
      }
      ring(c, e, 12, a0, speed * .8, true);
      break;
    case 'shadow-steps': {
      const x = clamp(p.x + Math.cos(a0) * 220, 75, w.w - 75);
      const y = clamp(p.y + Math.sin(a0) * 220, 75, w.h - 75);
      mark(c, e, 'circle', x, y, 36, .85, .18);
      mark(c, e, 'line', e.x, e.y, 18, 1.05, .35, x, y);
      again(.85, () => {
        c.fx.burst(e.x, e.y, e.color, 18, 250, .5, 2);
        e.x = x; e.y = y; e.vx = 0; e.vy = 0;
        fan(c, e, x, y, Math.atan2(p.y - y, p.x - x), 7, .18, speed);
      });
      break;
    }
    case 'time-mines':
      for (let i = 0; i < 3; i++) {
        const a = i * TAU / 3 + a0;
        const x = clamp(e.x + Math.cos(a) * 145, 45, w.w - 45);
        const y = clamp(e.y + Math.sin(a) * 145, 45, w.h - 45);
        c.fx.ring(x, y, e.color, 40, 12, .8, 2);
        for (let j = 0; j < 8; j++) c.shot(x, y, a + j * TAU / 8, speed, e.color, 6, { delay: .7 + i * .4 });
      }
      break;
    case 'solar-rain':
      for (let i = 0; i < 3; i++) again(i * .7, () => curtain(c, e, true, false, w.w * (.25 + .25 * ((e.atk + i) % 3))));
      if (e.phase) again(1.6, () => curtain(c, e, true, true, w.w * .5));
      break;
    case 'gravity-well':
      mark(c, e, 'gravity', e.x, e.y, 245, .9, 2.6);
      ring(c, e, 14, a0, speed * .6, true, false, .72);
      break;
    case 'phoenix-orbit':
      for (let i = 0; i < 5; i++) {
        const a = a0 + i * TAU / 5;
        const x = clamp(p.x + Math.cos(a) * 160, 35, w.w - 35);
        const y = clamp(p.y + Math.sin(a) * 160, 35, w.h - 35);
        mark(c, e, 'circle', x, y, 28, 1.0, .18);
        again(1, () => fan(c, e, x, y, a + Math.PI / 2, 3, .28, speed * .75, e.atk % 2 ? .85 : -.85));
      }
      break;
    case 'rail-predictions':
      for (let i = 0; i < 3; i++) again(i * .38, () => {
        const a = Math.atan2(p.y + p.vy * .28 - e.y, p.x + p.vx * .28 - e.x);
        mark(c, e, 'line', e.x, e.y, 13, .95, .2, e.x + Math.cos(a) * 1400, e.y + Math.sin(a) * 1400);
      });
      again(1.8, () => fan(c, e, e.x, e.y, Math.atan2(p.y - e.y, p.x - e.x), 5, .18, speed * 1.2));
      break;
    case 'eclipse-event':
      ring(c, e, 22, a0, speed * .7, true);
      again(.5, () => ring(c, { ...e, color: '#b57bff' }, 22, a0 + Math.PI, speed * .65, true, true, .12));
      if (e.phase >= 1) {
        for (let i = 0; i < 4; i++) {
          const a = a0 * .7 + i * Math.PI / 2;
          mark(c, e, 'line', e.x, e.y, 12, 1.3, .24, e.x + Math.cos(a) * 1200, e.y + Math.sin(a) * 1200);
        }
      }
      break;
  }
  c.audio.shoot();
}

export function updateBoss(c: BossCombat, e: Enemy, dt: number, active: boolean): void {
  if (!active) { e.vx *= Math.exp(-5 * dt); e.vy *= Math.exp(-5 * dt); return; }
  const encounter = getBossEncounter(c.floor)!;
  const p = c.world.player;
  const dx = p.x - e.x, dy = p.y - e.y, d = Math.hypot(dx, dy) || 1;
  const finalBoss = c.floor === MAX_FLOOR;
  const special = SPECIAL_BOSS_FLOORS.has(c.floor);
  let desiredPhase = finalBoss ? (e.hp <= e.maxHp * .25 ? 3 : e.hp <= e.maxHp * .5 ? 2 : e.hp <= e.maxHp * .75 ? 1 : 0)
    : e.hp <= e.maxHp * .5 ? 1 : 0;
  // Special milestone bosses gain extra phases: 50% HP in a revived life -> 3rd phase.
  if (special) {
    if (e.phase >= 1 && e.hp <= e.maxHp * .5) desiredPhase = Math.max(desiredPhase, 2);
  }
  if (desiredPhase > e.phase) {
    e.phase = desiredPhase;
    if (e.bossKind === 'boss') e.armor = true;
    if (special && desiredPhase >= 2) e.overloaded = true;
    c.fx.ring(e.x, e.y, e.color, e.r, e.r + 120, .45, 4);
    c.fx.text(e.x, e.y - e.r - 20, finalBoss ? `PHASE ${e.phase + 1}` : (desiredPhase >= 2 ? 'OVERDRIVE II' : 'OVERDRIVE'), e.color, 17);
    c.audio.bossPhase();
  }
  // A boss that is not beaten in time overloads: faster attacks and denser, quicker plasma.
  if (!e.overloaded && e.age > (e.bossKind === 'boss' ? 32 : 36) + c.floor * (e.bossKind === 'boss' ? .4 : .35)) {
    e.overloaded = true;
    c.fx.banner('OVERLOAD!', 'THE FIGHT HAS GONE ON TOO LONG', e.color, '#ffffff', 0.2, 42, 1.8);
    c.fx.shake(0.5);
    c.audio.bossPhase();
  }
  if (e.overloaded) {
    // gapless rings that must be dashed through
    e.shootT -= dt;
    if (e.shootT <= 0) {
      e.shootT = 2.2;
      ring(c, e, 26, e.age, 250, false);
      c.audio.shoot();
    }
  }
  // Boss ultimate (floors 101+): a one-time devastating burst below 35% HP.
  if (c.floor >= 101 && !e.ultUsed && e.hp > 0 && e.hp <= e.maxHp * 0.35) {
    e.ultUsed = true;
    const ordinal = Math.max(0, Math.floor(c.floor / 5) - 1);
    const shapes: BossHazard['shape'][] = ['gravity', 'slow', 'circle', 'line'];
    const shape = shapes[ordinal % shapes.length];
    const rings = 2 + (ordinal % 3);
    c.fx.banner('BOSS ULTIMATE', e.name, e.color, '#ffffff', 0.2, 46, 2.2);
    c.fx.shake(0.9);
    c.fx.flash = Math.max(c.fx.flash, 0.6);
    c.audio.bossPhase();
    for (let i = 0; i < rings; i++) {
      c.later(i * 0.3, () => {
        if (!e.alive) return;
        ring(c, e, 20 + ordinal % 8, e.age + i * 0.7, 300 + c.floor + ordinal * 2, true, i % 2 === 1, 0.4 + (ordinal % 5) * 0.1);
        c.fx.ring(e.x, e.y, e.color, e.r, e.r + 200 + i * 50 + ordinal * 5, 0.5, 6);
        c.audio.shoot();
      });
    }
    mark(c, e, shape, e.x, e.y, 220 + (ordinal % 4) * 20, 1.0, 2.2);
  }
  const tempoBase = (1 + e.phase * .12) * (e.overloaded ? 2 : 1) * (0.6 + Math.min(1, c.floor / 40) * 0.4);
  const tempo = (c.floor >= 101 ? tempoBase * (0.85 + Math.random() * 0.3) : tempoBase) * c.tempo;
  const charging = encounter.id === 'twin-lunge' || encounter.id === 'zigzag-dive';
  switch (e.state) {
    case ST.SPAWN:
      if (e.t > .4) { e.state = ST.CHASE; e.t = 0; }
      break;
    case ST.CHASE: {
      const orbit = ['shard-fans', 'crescent-sweep', 'phoenix-orbit', 'storm-tethers'].includes(encounter.id);
      const heavy = ['tidal-walls', 'gravity-well', 'solar-cross', 'ember-meteors'].includes(encounter.id);
      const pull = orbit ? clamp((d - 195) / 120, -.5, 1) : 1;
      const side = orbit ? .8 : encounter.id === 'abyss-spiral' ? Math.sin(e.age * 2) : 0;
      const speed = (heavy ? 80 : orbit ? 135 : 150) * c.speed;
      e.vx += (((dx * pull - dy * side) / d) * speed - e.vx) * damp(3, dt);
      e.vy += (((dy * pull + dx * side) / d) * speed - e.vy) * damp(3, dt);
      e.rot = angleLerp(e.rot, Math.atan2(dy, dx), damp(6, dt));
      if (e.t > 0.85 / tempo) {
        e.atk++;
        e.t = 0;
        if (charging) executeBossSignature(c, e, encounter);
        else { e.state = ST.VOLLEY; c.fx.ring(e.x, e.y, e.color, e.r + 45, e.r, .65, 2); }
      }
      break;
    }
    case ST.VOLLEY:
      e.vx *= Math.exp(-7 * dt); e.vy *= Math.exp(-7 * dt);
      if (e.t >= .55) {
        executeBossSignature(c, e, encounter);
        e.state = ST.RECOVER;
        e.t = 0;
      }
      break;
    case ST.AIM: {
      e.vx *= Math.exp(-9 * dt); e.vy *= Math.exp(-9 * dt);
      // The last 0.2s is a locked telegraph, not an unavoidable tracking lunge.
      if (e.t < .48) {
        const predictive = encounter.id === 'zigzag-dive';
        const a = Math.atan2(dy + (predictive ? p.vy * .22 : 0), dx + (predictive ? p.vx * .22 : 0));
        e.rot = angleLerp(e.rot, a + (predictive ? (e.atkStep % 2 ? .22 : -.22) : 0), damp(12, dt));
      }
      if (e.t >= .7) {
        e.aimX = Math.cos(e.rot); e.aimY = Math.sin(e.rot);
        e.state = ST.CHARGE; e.t = 0; c.audio.lunge();
      }
      break;
    }
    case ST.CHARGE: {
      e.vx = e.aimX * (encounter.id === 'zigzag-dive' ? 920 : 800);
      e.vy = e.aimY * (encounter.id === 'zigzag-dive' ? 920 : 800);
      const r = e.r + 10;
      if (e.t >= .48 || e.x <= r || e.y <= r || e.x >= c.world.w - r || e.y >= c.world.h - r) {
        e.x = clamp(e.x, r, c.world.w - r); e.y = clamp(e.y, r, c.world.h - r);
        e.vx = 0; e.vy = 0;
        fan(c, e, e.x, e.y, e.rot + Math.PI / 2, 3, .25, 250, encounter.id === 'zigzag-dive' ? .7 : 0);
        fan(c, e, e.x, e.y, e.rot - Math.PI / 2, 3, .25, 250);
        e.atkStep--;
        e.t = 0;
        e.state = e.atkStep > 0 ? ST.AIM : ST.RECOVER;
      }
      break;
    }
    case ST.RECOVER:
      e.vx *= Math.exp(-6 * dt); e.vy *= Math.exp(-6 * dt);
      if (e.t >= (charging ? 0.8 : 1.2) / tempo) { e.state = ST.CHASE; e.t = 0; }
      break;
  }
}

export function updateBossHazards(c: BossCombat, dt: number, active: boolean): void {
  const w = c.world, p = w.player;
  for (let i = w.hazards.length - 1; i >= 0; i--) {
    const h = w.hazards[i];
    if (!w.enemies.some((e) => e.id === h.ownerId && e.alive)) { w.hazards.splice(i, 1); continue; }
    h.age += dt;
    if (h.age > h.warning + h.duration) { w.hazards.splice(i, 1); continue; }
    if (h.age < h.warning || !active) continue;
    if (!h.fired) {
      h.fired = true;
      c.fx.ring(h.x, h.y, h.color, 8, h.shape === 'line' ? 40 : h.r, .3, 3);
      if (h.shape !== 'gravity') c.fx.shake(.08);
      for (let b = 0; b < h.burst; b++) c.shot(h.x, h.y, b / h.burst * TAU, 260, h.color, 5);
    }
    if (h.shape === 'slow') {
      if (p.alive && Math.hypot(p.x - h.x, p.y - h.y) < h.r) p.slowT = 0.3;
      continue;
    }
    if (!p.alive || p.dashT > 0 || p.dashGrace > 0) continue;
    if (h.shape === 'gravity') {
      const dx = h.x - p.x, dy = h.y - p.y, d = Math.hypot(dx, dy);
      if (d < h.r && d > 20) {
        p.x = clamp(p.x + dx / d * 70 * dt, p.r + 6, w.w - p.r - 6);
        p.y = clamp(p.y + dy / d * 70 * dt, p.r + 6, w.h - p.r - 6);
      }
    } else if (p.invuln <= 0) {
      const hit = h.shape === 'line'
        ? segCircle(h.x, h.y, h.x2, h.y2, p.x, p.y, h.r + p.r - 3)
        : Math.hypot(p.x - h.x, p.y - h.y) < h.r + p.r - 3;
      if (hit) c.hurt(h.x, h.y);
    }
  }
}
