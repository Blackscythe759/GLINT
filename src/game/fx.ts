import { TAU } from './math';

export interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  color: string;
  drag: number;
}

export interface Shard {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  rot: number;
  vr: number;
  color: string;
}

export interface Dot {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  color: string;
  drag: number;
}

export interface Ring {
  x: number;
  y: number;
  r0: number;
  r1: number;
  life: number;
  max: number;
  width: number;
  color: string;
}

export interface FloatText {
  x: number;
  y: number;
  vy: number;
  text: string;
  color: string;
  life: number;
  max: number;
  size: number;
}

export interface Ghost {
  x: number;
  y: number;
  angle: number;
  life: number;
  max: number;
}

export interface Banner {
  text: string;
  sub: string;
  color: string;
  subColor: string;
  life: number;
  max: number;
  /** vertical position as a fraction of the screen height */
  y: number;
  size: number;
}

const MAX_SPARKS = 520;
const MAX_SHARDS = 140;
const MAX_DOTS = 120;
const MAX_RINGS = 64;
const MAX_TEXTS = 28;
const MAX_GHOSTS = 40;

/** Particles, shockwaves, floating text, banners and camera shake. */
export class Fx {
  sparks: Spark[] = [];
  shards: Shard[] = [];
  dots: Dot[] = [];
  rings: Ring[] = [];
  texts: FloatText[] = [];
  ghosts: Ghost[] = [];
  banners: Banner[] = [];

  /** 0..1, shake is proportional to its square */
  trauma = 0;
  shakeX = 0;
  shakeY = 0;
  shakeRot = 0;
  /** shake amplitude in CSS px at trauma = 1 */
  amp = 10;
  /** white screen flash, 0..1 */
  flash = 0;
  /** red damage vignette, 0..1 */
  hurt = 0;
  private t = 0;

  clear(): void {
    this.sparks.length = 0;
    this.shards.length = 0;
    this.dots.length = 0;
    this.rings.length = 0;
    this.texts.length = 0;
    this.ghosts.length = 0;
    this.banners.length = 0;
    this.trauma = 0;
    this.kickX = 0;
    this.kickY = 0;
    this.flash = 0;
    this.hurt = 0;
  }

  shake(amount: number): void {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  private kickX = 0;
  private kickY = 0;

  /** A directional camera kick (CSS px). */
  kick(x: number, y: number): void {
    this.kickX += x;
    this.kickY += y;
  }

  burst(
    x: number,
    y: number,
    color: string,
    count: number,
    speed: number,
    life = 0.5,
    size = 1.6,
    spread = TAU,
    dir = 0,
    drag = 3.2,
  ): void {
    for (let i = 0; i < count; i++) {
      if (this.sparks.length >= MAX_SPARKS) return;
      const a = dir + (Math.random() - 0.5) * spread;
      const s = speed * (0.25 + Math.random() * 0.75);
      const l = life * (0.5 + Math.random() * 0.5);
      this.sparks.push({
        x,
        y,
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s,
        life: l,
        max: l,
        size: size * (0.6 + Math.random() * 0.6),
        color,
        drag,
      });
    }
  }

  debris(x: number, y: number, color: string, count: number, speed: number): void {
    for (let i = 0; i < count; i++) {
      if (this.shards.length >= MAX_SHARDS) return;
      const a = Math.random() * TAU;
      const s = speed * (0.3 + Math.random() * 0.7);
      const l = 0.45 + Math.random() * 0.45;
      this.shards.push({
        x,
        y,
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s,
        life: l,
        max: l,
        size: 4 + Math.random() * 6,
        rot: Math.random() * TAU,
        vr: (Math.random() - 0.5) * 16,
        color,
      });
    }
  }

  dot(x: number, y: number, color: string, size: number, life: number, vx = 0, vy = 0, drag = 0): void {
    if (this.dots.length >= MAX_DOTS) return;
    this.dots.push({ x, y, vx, vy, life, max: life, size, color, drag });
  }

  ring(x: number, y: number, color: string, r0: number, r1: number, life: number, width: number): void {
    if (this.rings.length >= MAX_RINGS) return;
    this.rings.push({ x, y, r0, r1, life, max: life, width, color });
  }

  text(x: number, y: number, text: string, color: string, size: number): void {
    if (this.texts.length >= MAX_TEXTS) this.texts.shift();
    this.texts.push({ x, y, vy: -70, text, color, life: 0.8, max: 0.8, size });
  }

  ghost(x: number, y: number, angle: number): void {
    if (this.ghosts.length >= MAX_GHOSTS) return;
    this.ghosts.push({ x, y, angle, life: 0.22, max: 0.22 });
  }

  /** Replaces any banner in the same slot. */
  banner(
    text: string,
    sub: string,
    color: string,
    subColor: string,
    y: number,
    size: number,
    life: number,
  ): void {
    const b: Banner = { text, sub, color, subColor, life, max: life, y, size };
    const i = this.banners.findIndex((o) => o.y === y);
    if (i >= 0) this.banners[i] = b;
    else if (this.banners.length < 3) this.banners.push(b);
  }

  /** World-time update (slows down with slow-mo, stops during hit-stop). */
  update(dt: number): void {
    if (dt <= 0) return;
    const { sparks, shards, dots, rings, texts, ghosts, banners } = this;
    for (let i = sparks.length - 1; i >= 0; i--) {
      const p = sparks[i];
      p.life -= dt;
      if (p.life <= 0) {
        sparks[i] = sparks[sparks.length - 1];
        sparks.pop();
        continue;
      }
      const k = Math.exp(-p.drag * dt);
      p.vx *= k;
      p.vy *= k;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
    for (let i = shards.length - 1; i >= 0; i--) {
      const p = shards[i];
      p.life -= dt;
      if (p.life <= 0) {
        shards[i] = shards[shards.length - 1];
        shards.pop();
        continue;
      }
      const k = Math.exp(-3.5 * dt);
      p.vx *= k;
      p.vy *= k;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
    }
    for (let i = dots.length - 1; i >= 0; i--) {
      const p = dots[i];
      p.life -= dt;
      if (p.life <= 0) {
        dots[i] = dots[dots.length - 1];
        dots.pop();
        continue;
      }
      if (p.drag > 0) {
        const k = Math.exp(-p.drag * dt);
        p.vx *= k;
        p.vy *= k;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
    for (let i = rings.length - 1; i >= 0; i--) {
      const p = rings[i];
      p.life -= dt;
      if (p.life <= 0) {
        rings[i] = rings[rings.length - 1];
        rings.pop();
      }
    }
    for (let i = texts.length - 1; i >= 0; i--) {
      const p = texts[i];
      p.life -= dt;
      if (p.life <= 0) {
        texts[i] = texts[texts.length - 1];
        texts.pop();
        continue;
      }
      p.vy *= Math.exp(-3 * dt);
      p.y += p.vy * dt;
    }
    for (let i = ghosts.length - 1; i >= 0; i--) {
      const p = ghosts[i];
      p.life -= dt;
      if (p.life <= 0) {
        ghosts[i] = ghosts[ghosts.length - 1];
        ghosts.pop();
      }
    }
    for (let i = banners.length - 1; i >= 0; i--) {
      const p = banners[i];
      p.life -= dt;
      if (p.life <= 0) banners.splice(i, 1);
    }
  }

  /** Real-time update: camera shake and screen flashes keep moving in hit-stop. */
  updateReal(dt: number): void {
    this.t += dt;
    this.trauma = Math.max(0, this.trauma - dt * 1.7);
    const s = this.trauma * this.trauma * this.amp;
    const t = this.t;
    this.shakeX = (Math.sin(t * 91.7) + Math.sin(t * 57.3 + 1.3)) * 0.5 * s + this.kickX;
    this.shakeY = (Math.sin(t * 83.1 + 2.1) + Math.sin(t * 61.9 + 0.4)) * 0.5 * s + this.kickY;
    this.shakeRot = Math.sin(t * 71.3 + 0.7) * this.trauma * this.trauma * 0.02;
    const k = Math.exp(-14 * dt);
    this.kickX *= k;
    this.kickY *= k;
    this.flash = Math.max(0, this.flash - dt * 3.2);
    this.hurt = Math.max(0, this.hurt - dt * 1.6);
  }
}
