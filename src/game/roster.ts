import type { AudioEngine } from './audio';
import { BLAST_R, ENEMY, ENEMY_INFO, ST } from './config';
import type { Fx } from './fx';
import { TAU, angleLerp, clamp, damp, rand } from './math';
import type { BossHazard, Enemy, World } from './types';

export interface RosterCtx {
  world: World;
  fx: Fx;
  audio: AudioEngine;
  floor: number;
  speed: number;
  windup: number;
  shot(
    x: number,
    y: number,
    angle: number,
    speed: number,
    color: string,
    r?: number,
    options?: { turn?: number; delay?: number; homing?: number },
  ): void;
  hazard(h: Omit<BossHazard, 'age' | 'fired'>): void;
  boom(x: number, y: number, r: number): void;
  spawn(type: number, x: number, y: number): void;
  hurt(x: number, y: number): void;
}

function slam(c: RosterCtx, e: Enemy): void {
  const w = c.world;
  const p = w.player;
  const r = e.slamR;
  c.fx.ring(e.x, e.y, '#fff1c2', e.r * 0.8, r, 0.34, 6);
  c.fx.ring(e.x, e.y, e.color, e.r * 0.8, r * 0.85, 0.44, 4);
  c.fx.burst(e.x, e.y, e.color, 22, 480, 0.5, 2);
  c.fx.shake(0.3);
  c.audio.boom();
  if (e.type === ENEMY.WARDEN) {
    for (let i = 0; i < 10; i++) c.shot(e.x, e.y, (i / 10) * TAU + e.age, 250, e.color, 5.5);
  }
  const dashing = p.dashT > 0 || p.dashGrace > 0;
  if (p.alive && !dashing && p.invuln <= 0 && Math.hypot(p.x - e.x, p.y - e.y) < r + p.r - 4) {
    c.hurt(e.x, e.y);
  }
}

/** Behaviour for one roster enemy. Every type has its own way of threatening the player. */
export function updateRosterEnemy(c: RosterCtx, e: Enemy, dt: number, active: boolean): void {
  const w = c.world;
  const p = w.player;
  const dx = p.x - e.x;
  const dy = p.y - e.y;
  const d = Math.hypot(dx, dy) || 1;
  const sp = ENEMY_INFO[e.type].speed * c.speed;
  const steer = (tx: number, ty: number, rate: number) => {
    e.vx += (tx - e.vx) * damp(rate, dt);
    e.vy += (ty - e.vy) * damp(rate, dt);
  };
  const face = (rate: number) => {
    e.rot = angleLerp(e.rot, Math.atan2(dy, dx), damp(rate, dt));
  };
  const kite = (want: number, side: number) => {
    const pull = clamp((d - want) / 130, -0.75, 1);
    const tx = (dx / d) * pull - (dy / d) * side;
    const ty = (dy / d) * pull + (dx / d) * side;
    const td = Math.hypot(tx, ty) || 1;
    steer((tx / td) * sp, (ty / td) * sp, 3.5);
  };
  const shotSpeed = 275 + c.floor * 1.5;

  switch (e.state) {
    case ST.SPAWN:
      if (e.t >= 0.28) {
        e.state = ST.CHASE;
        e.t = 0;
      }
      return;
    case ST.AIM: {
      e.vx *= Math.exp(-9 * dt);
      e.vy *= Math.exp(-9 * dt);
      face(7);
      const windup = e.type === ENEMY.BULL ? 0.5 : 0.72;
      if (e.t >= windup * c.windup) {
        e.state = ST.CHARGE;
        e.t = 0;
        e.aimX = Math.cos(e.rot);
        e.aimY = Math.sin(e.rot);
        e.atkStep = e.type === ENEMY.BULL ? 2 : 0;
        c.audio.lunge();
      }
      return;
    }
    case ST.CHARGE: {
      const cs = e.type === ENEMY.BULL ? 600 : 770 * Math.min(1.26, 0.85 + 0.14 * c.speed);
      e.vx = e.aimX * cs;
      e.vy = e.aimY * cs;
      const out = e.x < e.r + 4 || e.x > w.w - e.r - 4 || e.y < e.r + 4 || e.y > w.h - e.r - 4;
      if (e.type === ENEMY.BULL && out && e.atkStep > 0) {
        if (e.x < e.r + 4 || e.x > w.w - e.r - 4) e.aimX *= -1;
        else e.aimY *= -1;
        e.atkStep--;
        e.t = 0;
        c.fx.burst(e.x, e.y, e.color, 8, 300, 0.3, 1.5);
        c.audio.clank();
      } else if (out || e.t > (e.type === ENEMY.BULL ? 0.8 : 0.95)) {
        e.state = ST.RECOVER;
        e.t = 0;
        e.vx *= -0.22;
        e.vy *= -0.22;
      }
      return;
    }
    case ST.RECOVER:
      e.vx *= Math.exp(-3 * dt);
      e.vy *= Math.exp(-3 * dt);
      if (e.t >= c.windup) {
        e.state = ST.CHASE;
        e.t = 0;
      }
      return;
    case ST.SLAM:
      e.vx *= Math.exp(-8 * dt);
      e.vy *= Math.exp(-8 * dt);
      if (e.t >= 0.75 * c.windup) {
        slam(c, e);
        e.state = ST.RECOVER;
        e.t = 0;
      }
      return;
    case ST.FUSE:
      e.vx *= Math.exp(-7 * dt);
      e.vy *= Math.exp(-7 * dt);
      if (e.t >= 0.62 * c.windup) {
        e.alive = false;
        c.boom(e.x, e.y, BLAST_R);
      }
      return;
    case ST.CHASE:
      break;
    default:
      return;
  }

  e.shootT -= dt;
  switch (e.type) {
    case ENEMY.WEAVER: {
      const off = Math.sin(e.age * 4.2 + e.seed) * 120;
      const tx = dx - (dy / d) * off;
      const ty = dy + (dx / d) * off;
      const td = Math.hypot(tx, ty) || 1;
      steer((tx / td) * sp, (ty / td) * sp, 5);
      e.rot += dt * 9;
      break;
    }
    case ENEMY.LANCER:
      steer((dx / d) * sp, (dy / d) * sp, 3);
      face(7);
      if (d < 440 && e.t > 0.55 * c.windup) {
        e.state = ST.AIM;
        e.t = 0;
      }
      break;
    case ENEMY.BOMBER:
      steer((dx / d) * sp, (dy / d) * sp, 3.2);
      if (d < 102 && active) {
        e.state = ST.FUSE;
        e.t = 0;
        c.audio.fuse();
      }
      break;
    case ENEMY.BRUTE:
      steer((dx / d) * sp, (dy / d) * sp, 1.8);
      e.rot += dt * 0.7;
      break;
    case ENEMY.SENTINEL:
      kite(230, 0.7);
      if (active && e.shootT <= 0) {
        const aim = Math.atan2(dy, dx);
        for (let i = 0; i < 3; i++) c.shot(e.x, e.y, aim + (i - 1) * 0.18, shotSpeed, e.color, 5.8);
        c.audio.shoot();
        e.shootT = rand(1.5, 2.05) * c.windup;
      }
      break;
    case ENEMY.BULWARK:
    case ENEMY.WARDEN: {
      const warden = e.type === ENEMY.WARDEN;
      steer((dx / d) * sp, (dy / d) * sp, 1.8);
      e.rot += dt * 0.5;
      if (active && e.t > 1.2 * c.windup && d < (warden ? 215 : 170)) {
        e.state = ST.SLAM;
        e.t = 0;
        e.slamR = warden ? 190 : 130;
        c.audio.fuse();
      }
      break;
    }
    case ENEMY.BLINKER:
      steer((dx / d) * sp, (dy / d) * sp, 3);
      face(6);
      if (active && e.shootT <= 0) {
        const a = rand(TAU);
        c.fx.burst(e.x, e.y, e.color, 10, 260, 0.3, 1.6);
        e.x = clamp(p.x + Math.cos(a) * 130, e.r + 6, w.w - e.r - 6);
        e.y = clamp(p.y + Math.sin(a) * 130, e.r + 6, w.h - e.r - 6);
        e.vx = 0;
        e.vy = 0;
        c.fx.burst(e.x, e.y, e.color, 10, 260, 0.3, 1.6);
        e.shootT = 2.4 * c.windup;
      }
      break;
    case ENEMY.MORTAR:
      kite(320, 0.5);
      if (active && e.shootT <= 0) {
        c.hazard({
          ownerId: e.id,
          shape: 'circle',
          x: clamp(p.x, 60, w.w - 60),
          y: clamp(p.y, 60, w.h - 60),
          x2: 0,
          y2: 0,
          r: 54,
          warning: 1.0,
          duration: 0.2,
          color: e.color,
          burst: 0,
        });
        c.audio.shoot();
        e.shootT = 2.6 * c.windup;
      }
      break;
    case ENEMY.ANCHOR:
      e.vx = 0;
      e.vy = 0;
      e.rot += dt * 0.8;
      if (active && e.shootT <= 0) {
        c.spawn(ENEMY.MITE, clamp(e.x + rand(-50, 50), 40, w.w - 40), clamp(e.y + rand(-50, 50), 40, w.h - 40));
        c.fx.ring(e.x, e.y, e.color, e.r, e.r + 50, 0.4, 2);
        e.shootT = 4.2 * c.windup;
      }
      break;
    case ENEMY.BULL:
      steer((dx / d) * sp, (dy / d) * sp, 3);
      face(6);
      if (active && d < 520 && e.t > 0.9 * c.windup) {
        e.state = ST.AIM;
        e.t = 0;
      }
      break;
    case ENEMY.PHANTOM:
      steer((dx / d) * sp, (dy / d) * sp, 3);
      face(6);
      if (e.shootT <= 0) {
        e.phased = !e.phased;
        e.shootT = e.phased ? 1.2 : 1.8;
      }
      break;
    case ENEMY.SNARE:
      kite(210, 0.6);
      if (active && e.shootT <= 0) {
        c.hazard({
          ownerId: e.id,
          shape: 'slow',
          x: clamp(p.x, 60, w.w - 60),
          y: clamp(p.y, 60, w.h - 60),
          x2: 0,
          y2: 0,
          r: 70,
          warning: 0.7,
          duration: 2.2,
          color: e.color,
          burst: 0,
        });
        e.shootT = 3 * c.windup;
      }
      break;
    case ENEMY.PRIEST: {
      kite(290, 0.4);
      if (active && e.shootT <= 0) {
        let best: Enemy | null = null;
        let bd = 1e9;
        for (const o of w.enemies) {
          if (!o.alive || o.id === e.id || o.hp >= o.maxHp) continue;
          const dd = Math.hypot(o.x - e.x, o.y - e.y);
          if (dd < bd) {
            bd = dd;
            best = o;
          }
        }
        if (best && bd < 420) {
          best.hp = Math.min(best.maxHp, best.hp + 2);
          w.arcs.push({ x1: e.x, y1: e.y, x2: best.x, y2: best.y, life: 0.35, maxLife: 0.35, color: e.color });
        }
        c.shot(e.x, e.y, Math.atan2(dy, dx), 190, e.color, 7, { homing: 1.6 });
        c.audio.shoot();
        e.shootT = 2.8 * c.windup;
      }
      break;
    }
    case ENEMY.DRONE:
      steer((dx / d) * sp, (dy / d) * sp, 3);
      face(7);
      if (active && e.t > 1.3 * c.windup) {
        e.atk++;
        e.t = 0;
        if (e.atk % 2) {
          e.state = ST.AIM;
        } else {
          const aim = Math.atan2(dy, dx);
          for (let i = 0; i < 3; i++) c.shot(e.x, e.y, aim + (i - 1) * 0.2, shotSpeed, e.color, 6);
          c.audio.shoot();
        }
      }
      break;
    case ENEMY.ORBITER: {
      // Circles the player at a fixed radius, releasing ring volleys.
      const orbit = e.seed + e.age * 1.4;
      const tx = p.x + Math.cos(orbit) * 170;
      const ty = p.y + Math.sin(orbit) * 170;
      steer((tx - e.x) * 2.4, (ty - e.y) * 2.4, 4);
      e.rot = orbit + Math.PI / 2;
      if (active && e.shootT <= 0) {
        const n = 6 + (e.atk % 3);
        for (let i = 0; i < n; i++) c.shot(e.x, e.y, e.age + (i / n) * TAU, 210 + c.floor, e.color, 5.4);
        e.atk++;
        c.audio.shoot();
        e.shootT = 1.9 * c.windup;
      }
      break;
    }
    case ENEMY.TETHER: {
      kite(250, 0.5);
      if (active && e.shootT <= 0) {
        c.hazard({
          ownerId: e.id,
          shape: 'slow',
          x: clamp(p.x, 60, w.w - 60),
          y: clamp(p.y, 60, w.h - 60),
          x2: 0,
          y2: 0,
          r: 92,
          warning: 0.55,
          duration: 2.6,
          color: e.color,
          burst: 0,
        });
        c.audio.shoot();
        e.shootT = 2.7 * c.windup;
      }
      break;
    }
    case ENEMY.SHIELDER: {
      kite(300, 0.4);
      if (active && e.shootT <= 0) {
        for (const o of w.enemies) {
          if (!o.alive || o.id === e.id) continue;
          if (Math.hypot(o.x - e.x, o.y - e.y) < 220) o.hp = Math.min(o.maxHp, o.hp + 1.2);
        }
        w.arcs.push({ x1: e.x, y1: e.y, x2: p.x, y2: p.y, life: 0.3, maxLife: 0.3, color: e.color });
        c.shot(e.x, e.y, Math.atan2(dy, dx), 200, e.color, 6.5, { homing: 1.2 });
        c.audio.shoot();
        e.shootT = 2.5 * c.windup;
      }
      break;
    }
    case ENEMY.SEEKER: {
      kite(330, 0.6);
      if (active && e.shootT <= 0) {
        c.shot(e.x, e.y, Math.atan2(dy, dx), 230, e.color, 5.8, { homing: 2.4 });
        c.shot(e.x, e.y, Math.atan2(dy, dx) + 0.4, 210, e.color, 5.2, { homing: 1.8 });
        c.audio.shoot();
        e.shootT = 1.7 * c.windup;
      }
      break;
    }
    case ENEMY.NOVA: {
      kite(190, 0.9);
      if (active && e.shootT <= 0) {
        const n = 10;
        for (let i = 0; i < n; i++) c.shot(e.x, e.y, (i / n) * TAU + e.age * 0.4, 240 + c.floor, e.color, 5.6);
        c.fx.ring(e.x, e.y, e.color, e.r, e.r + 90, 0.4, 3);
        c.audio.boom();
        e.shootT = 2.2 * c.windup;
      }
      break;
    }
    case ENEMY.MIMIC: {
      steer((dx / d) * sp, (dy / d) * sp, 3.4);
      face(7);
      if (active && e.shootT <= 0) {
        const a = rand(TAU);
        c.fx.burst(e.x, e.y, e.color, 10, 260, 0.3, 1.6);
        e.x = clamp(p.x + Math.cos(a) * 150, e.r + 6, w.w - e.r - 6);
        e.y = clamp(p.y + Math.sin(a) * 150, e.r + 6, w.h - e.r - 6);
        e.vx = 0;
        e.vy = 0;
        c.fx.burst(e.x, e.y, e.color, 10, 260, 0.3, 1.6);
        c.shot(e.x, e.y, Math.atan2(dy, dx), shotSpeed, e.color, 5.6);
        c.audio.shoot();
        e.shootT = 2.2 * c.windup;
      }
      break;
    }
    case ENEMY.TESLA: {
      kite(300, 0.7);
      if (active && e.shootT <= 0) {
        c.hazard({
          ownerId: e.id,
          shape: 'line',
          x: e.x,
          y: e.y,
          x2: p.x,
          y2: p.y,
          r: 26,
          warning: 0.55,
          duration: 0.35,
          color: e.color,
          burst: 0,
        });
        c.audio.shoot();
        e.shootT = 2.1 * c.windup;
      }
      break;
    }
    case ENEMY.RAVAGER: {
      steer((dx / d) * sp, (dy / d) * sp, 1.6);
      e.rot += dt * 0.4;
      if (active && e.t > 1.1 * c.windup && d < 240) {
        e.state = ST.SLAM;
        e.t = 0;
        e.slamR = 210;
        c.audio.fuse();
      }
      break;
    }
    default: // MITE, SPLITTER, CARRIER, SWARM, LEECH
      steer((dx / d) * sp, (dy / d) * sp, e.type === ENEMY.LEECH ? 4 : 2.6);
      face(6);
  }
}

/** Death effects: bombs, splitters and carriers leave something behind. */
export function onRosterDeath(c: RosterCtx, e: Enemy): void {
  if (e.type === ENEMY.BOMBER) {
    c.boom(e.x, e.y, BLAST_R);
  } else if (e.type === ENEMY.SPLITTER) {
    for (let i = 0; i < 2; i++) {
      c.spawn(ENEMY.MITE, clamp(e.x + rand(-24, 24), 40, c.world.w - 40), clamp(e.y + rand(-24, 24), 40, c.world.h - 40));
    }
  } else if (e.type === ENEMY.CARRIER) {
    for (let i = 0; i < 10; i++) c.shot(e.x, e.y, (i / 10) * TAU, 240, e.color, 5.5);
  }
}
