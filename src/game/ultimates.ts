import type { AudioEngine } from './audio';
import { POWER } from './config';
import type { Fx } from './fx';
import type { Grid } from './grid';
import { TAU, clamp, rand } from './math';
import type { UltimateId } from './progression';
import type { Enemy, World } from './types';

export interface UltimateCtx {
  world: World;
  fx: Fx;
  grid: Grid;
  audio: AudioEngine;
  level: number;
  damage(e: Enemy, amount: number, x: number, y: number, push?: number): void;
  clearPlasma(x: number, y: number, r: number): void;
  later(delay: number, fn: () => void): void;
}

function hitAll(c: UltimateCtx, damage: number, radius: number, x: number, y: number): void {
  for (const e of c.world.enemies) {
    if (e.alive && Math.hypot(e.x - x, e.y - y) < radius + e.r) c.damage(e, damage, x, y, 320);
  }
}

/** The four ultimates. Each one is a floor-clearing spectacle with a long cooldown. */
export function castUltimate(c: UltimateCtx, id: UltimateId): boolean {
  const w = c.world;
  const p = w.player;
  const lv = c.level;
  const fx = c.fx;
  const color = { ult_starfall: '#ffd86b', ult_singularity: '#4ff5c3', ult_cathedral: '#ff8ab5', ult_judgement: '#fff0b8', ult_rift: '#60a5fa', ult_chronos: '#c084fc', ult_apocalypse: '#f87171', ult_omega: '#ffe49e', ult_phase: '#60a5fa', ult_teleport: '#a78bfa' }[id];
  switch (id) {
    case 'ult_starfall': {
      for (let i = 0; i < 14; i++) {
        c.later(i * 0.16, () => {
          const list = w.enemies.filter((e) => e.alive);
          if (list.length === 0) return;
          const target = list[Math.floor(rand(list.length))];
          const x = target.x + rand(-30, 30);
          const y = target.y + rand(-30, 30);
          c.clearPlasma(x, y, 70);
          hitAll(c, 4 + lv, 70, x, y);
          fx.ring(x, y, color, 8, 78, 0.4, 4);
          fx.burst(x, y, color, 14, 380, 0.45, 2);
          fx.shake(0.12);
          c.grid.impulse(x, y, 180, 420);
          c.audio.boom();
        });
      }
      break;
    }
    case 'ult_singularity': {
      const dur = 3.5 + lv * 0.4;
      w.pw[POWER.CHRONO] = Math.max(w.pw[POWER.CHRONO] || 0, dur);
      c.clearPlasma(p.x, p.y, 10000);
      p.charges = p.maxCharges;
      p.invuln = Math.max(p.invuln, 1);
      fx.ring(p.x, p.y, color, 16, 520, 0.8, 8);
      c.grid.impulse(p.x, p.y, 700, 1500);
      c.audio.nova();
      c.later(dur, () => {
        hitAll(c, 6 + lv * 2, 10000, p.x, p.y);
        fx.ring(p.x, p.y, '#ffffff', 20, 620, 0.6, 10);
        fx.shake(0.6);
        c.audio.boom();
      });
      break;
    }
    case 'ult_cathedral': {
      hitAll(c, 12 + lv * 3, 10000, p.x, p.y);
      c.clearPlasma(p.x, p.y, 10000);
      p.shield = true;
      p.invuln = Math.max(p.invuln, 1.2);
      w.pw[POWER.FRENZY] = Math.max(w.pw[POWER.FRENZY] || 0, 3);
      for (let i = 0; i < 3; i++) fx.ring(p.x, p.y, i % 2 ? '#ffffff' : color, 20, 520 + i * 160, 0.7 + i * 0.1, 8);
      c.grid.impulse(p.x, p.y, 800, 1700);
      c.audio.nova();
      break;
    }
    case 'ult_judgement': {
      p.shield = true;
      p.invuln = Math.max(p.invuln, 1);
      w.pw[POWER.FRENZY] = Math.max(w.pw[POWER.FRENZY] || 0, 4);
      for (let i = 0; i < 5; i++) {
        c.later(i * 0.5, () => {
          const radius = 300 + i * 150;
          hitAll(c, 5 + lv, 10000, p.x, p.y);
          c.clearPlasma(p.x, p.y, radius);
          fx.ring(p.x, p.y, color, 20, radius, 0.45, 7);
          fx.shake(0.2);
          c.audio.lunge();
        });
      }
      c.later(2.6, () => {
        hitAll(c, 20 + lv * 4, 10000, p.x, p.y);
        fx.ring(p.x, p.y, '#ffffff', 20, 700, 0.7, 12);
        fx.shake(0.7);
        c.audio.boom();
      });
      break;
    }
    case 'ult_rift': {
      hitAll(c, 14 + lv * 3, 10000, p.x, p.y);
      c.clearPlasma(p.x, p.y, 10000);
      fx.ring(p.x, p.y, color, 20, 600, 0.6, 10);
      fx.shake(0.5);
      c.audio.boom();
      break;
    }
    case 'ult_chronos': {
      const dur = 4 + lv * 0.4;
      w.pw[POWER.CHRONO] = Math.max(w.pw[POWER.CHRONO] || 0, dur);
      c.clearPlasma(p.x, p.y, 10000);
      p.charges = p.maxCharges;
      fx.ring(p.x, p.y, color, 16, 520, 0.8, 8);
      c.later(dur, () => {
        hitAll(c, 8 + lv * 2, 10000, p.x, p.y);
        fx.ring(p.x, p.y, '#ffffff', 20, 620, 0.6, 10);
        c.audio.boom();
      });
      break;
    }
    case 'ult_apocalypse': {
      hitAll(c, 16 + lv * 4, 10000, p.x, p.y);
      c.clearPlasma(p.x, p.y, 10000);
      p.shield = true;
      w.pw[POWER.FRENZY] = Math.max(w.pw[POWER.FRENZY] || 0, 3);
      for (let i = 0; i < 3; i++) fx.ring(p.x, p.y, i % 2 ? '#ffffff' : color, 20, 520 + i * 160, 0.7 + i * 0.1, 8);
      fx.shake(0.6);
      c.audio.nova();
      break;
    }
    case 'ult_omega': {
      p.shield = true;
      w.pw[POWER.FRENZY] = Math.max(w.pw[POWER.FRENZY] || 0, 4);
      for (let i = 0; i < 5; i++) {
        c.later(i * 0.5, () => {
          hitAll(c, 6 + lv, 10000, p.x, p.y);
          c.clearPlasma(p.x, p.y, 300 + i * 150);
          fx.ring(p.x, p.y, color, 20, 300 + i * 150, 0.45, 7);
          c.audio.lunge();
        });
      }
      c.later(2.6, () => {
        hitAll(c, 24 + lv * 5, 10000, p.x, p.y);
        fx.ring(p.x, p.y, '#ffffff', 20, 700, 0.7, 12);
        fx.shake(0.7);
        c.audio.boom();
      });
      break;
    }
    case 'ult_phase': {
      const oldX = p.x, oldY = p.y;
      const nx = clamp(p.x + rand(-260, 260), 80, w.w - 80);
      const ny = clamp(p.y + rand(-200, 200), 80, w.h - 80);
      p.x = nx; p.y = ny; p.px = nx; p.py = ny; p.vx = 0; p.vy = 0;
      p.invuln = Math.max(p.invuln, 1.2 + lv * 0.2);
      p.teleportT = Math.max(p.teleportT, 1.2 + lv * 0.2);
      c.clearPlasma(nx, ny, 180);
      hitAll(c, 6 + lv * 2, 180, nx, ny);
      fx.ring(oldX, oldY, color, 12, 90, 0.4, 4);
      fx.ring(nx, ny, color, 16, 140, 0.6, 6);
      fx.burst(nx, ny, color, 18, 420, 0.5, 2);
      c.grid.impulse(nx, ny, 260, 620);
      c.audio.boom();
      break;
    }
    case 'ult_teleport': {
      const nx = clamp(rand(120, w.w - 120), 80, w.w - 80);
      const ny = clamp(rand(120, w.h - 120), 80, w.h - 80);
      p.teleportT = Math.max(p.teleportT, 1.8 + lv * 0.25);
      p.invuln = Math.max(p.invuln, p.teleportT);
      c.later(p.teleportT, () => {
        if (!p.alive) return;
        p.x = nx; p.y = ny; p.px = nx; p.py = ny; p.vx = 0; p.vy = 0;
        c.clearPlasma(nx, ny, 260);
        hitAll(c, 8 + lv * 2, 260, nx, ny);
        fx.ring(nx, ny, color, 20, 220, 0.7, 8);
        fx.burst(nx, ny, color, 24, 520, 0.6, 3);
        c.grid.impulse(nx, ny, 360, 820);
        fx.shake(0.4);
        c.audio.boom();
      });
      fx.ring(p.x, p.y, color, 14, 110, 0.5, 5);
      fx.text(p.x, p.y - 30, 'TELEPORTING', color, 16);
      break;
    }
    default:
      return false;
  }
  const ultName = { ult_starfall: 'STARFALL REQUIEM', ult_singularity: 'CHRONO SINGULARITY', ult_cathedral: 'SUPERNOVA CATHEDRAL', ult_judgement: 'OMEGA JUDGEMENT', ult_rift: 'RIFT COLLAPSE', ult_chronos: 'CHRONOS VERDICT', ult_apocalypse: 'APOCALYPSE NOVA', ult_omega: 'OMEGA FINALITY', ult_phase: 'PHASE WALK', ult_teleport: 'TELEPORT VEIL' } as Record<UltimateId, string>;
  const name = ultName[id];
  fx.text(p.x, p.y - 36, name, color, 20);
  // A lingering 3-second ultimate aura so the cast is clearly readable.
  fx.ring(p.x, p.y, color, 24, 360, 3.0, 5);
  fx.ring(p.x, p.y, '#ffffff', 16, 280, 3.0, 2);
  fx.flash = Math.max(fx.flash, 0.35);
  fx.shake(0.45);
  return true;
}

export const ULTIMATE_COLORS: Record<UltimateId, string> = {
  ult_starfall: '#ffd86b',
  ult_singularity: '#4ff5c3',
  ult_cathedral: '#ff8ab5',
  ult_judgement: '#fff0b8',
  ult_rift: '#60a5fa',
  ult_chronos: '#c084fc',
  ult_apocalypse: '#f87171',
  ult_omega: '#ffe49e',
  ult_phase: '#60a5fa',
  ult_teleport: '#a78bfa',
};

export const TAU_REF = TAU;
