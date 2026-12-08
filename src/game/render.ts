import { BOSS_ARENAS, drawArenaDesign } from './arenas';
import { bossOutline, getBossEncounter } from './bosses';
import {
  BLAST_R,
  COL,
  ENEMY,
  ENEMY_INFO,
  MOTE,
  POWER,
  POWER_INFO,
  SECTORS,
  ST,
} from './config';
import type { Fx } from './fx';
import type { Game } from './game';
import { TAU, clamp, easeOutBack, easeOutCubic, lerp } from './math';
import type {
  Bullet,
  Enemy,
  LightningArc,
  Mote,
  Pickup,
  Player,
  PlayerBlade,
  Spawn,
  WakeNode,
  Wisp,
  World,
} from './types';

export const FONT = "'Oxanium', ui-sans-serif, system-ui, sans-serif";

// ---------------------------------------------------------------- helpers

const glowCache = new Map<string, HTMLCanvasElement>();

function glowSprite(color: string): HTMLCanvasElement {
  let c = glowCache.get(color);
  if (!c) {
    c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const g = c.getContext('2d');
    if (g) {
      const hex = color.startsWith('#') && color.length === 7 ? color.slice(1) : 'ffffff';
      const n = parseInt(hex, 16);
      const rgb = `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`;
      const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      grad.addColorStop(0, `rgba(${rgb},1)`);
      grad.addColorStop(0.22, `rgba(${rgb},0.5)`);
      grad.addColorStop(0.55, `rgba(${rgb},0.14)`);
      grad.addColorStop(1, `rgba(${rgb},0)`);
      g.fillStyle = grad;
      g.fillRect(0, 0, 64, 64);
    }
    glowCache.set(color, c);
  }
  return c;
}

function glow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  color: string,
  alpha: number,
): void {
  if (alpha <= 0.01 || r <= 0.5) return;
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = alpha > 1 ? 1 : alpha;
  ctx.drawImage(glowSprite(color), x - r, y - r, r * 2, r * 2);
  ctx.globalCompositeOperation = 'source-over';
}

let hurtSprite: HTMLCanvasElement | null = null;

function getHurtSprite(): HTMLCanvasElement {
  if (!hurtSprite) {
    hurtSprite = document.createElement('canvas');
    hurtSprite.width = 256;
    hurtSprite.height = 256;
    const g = hurtSprite.getContext('2d');
    if (g) {
      const grad = g.createRadialGradient(128, 128, 58, 128, 128, 182);
      grad.addColorStop(0, 'rgba(255, 30, 80, 0)');
      grad.addColorStop(0.6, 'rgba(255, 30, 80, 0.32)');
      grad.addColorStop(1, 'rgba(255, 20, 60, 0.9)');
      g.fillStyle = grad;
      g.fillRect(0, 0, 256, 256);
    }
  }
  return hurtSprite;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function star(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  inner: number,
  points: number,
  rot: number,
): void {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const a = rot + (i * Math.PI) / points;
    const rr = i % 2 === 0 ? r : r * inner;
    const px = x + Math.cos(a) * rr;
    const py = y + Math.sin(a) * rr;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function polygon(ctx: CanvasRenderingContext2D, r: number, sides: number, rot: number): void {
  ctx.beginPath();
  for (let i = 0; i < sides; i++) {
    const a = rot + (i / sides) * TAU;
    const px = Math.cos(a) * r;
    const py = Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function playerPath(ctx: CanvasRenderingContext2D): void {
  ctx.beginPath();
  ctx.moveTo(17, 0);
  ctx.lineTo(-11, 11);
  ctx.lineTo(-5, 0);
  ctx.lineTo(-11, -11);
  ctx.closePath();
}

// ---------------------------------------------------------------- arena

function drawArena(ctx: CanvasRenderingContext2D, w: World, t: number): void {
  const pad = 5;
  const frame = () => roundRect(ctx, pad, pad, w.w - pad * 2, w.h - pad * 2, 18);
  frame();
  if (w.arena >= 0) {
    // every boss floor has its own arena art
    const d = BOSS_ARENAS[clamp(w.arena, 0, BOSS_ARENAS.length - 1)];
    ctx.fillStyle = d.floor;
    ctx.fill();
    ctx.save();
    ctx.clip();
    drawArenaDesign(ctx, d, w.w, w.h, t);
    ctx.restore();
    frame();
    ctx.lineWidth = 8;
    ctx.strokeStyle = `${d.line}2e`;
    ctx.stroke();
    ctx.lineWidth = 2;
    ctx.strokeStyle = d.border;
    ctx.stroke();
    return;
  }
  const sec = SECTORS[clamp(w.sector, 0, SECTORS.length - 1)];
  ctx.fillStyle = 'rgba(14, 12, 46, 0.38)';
  ctx.fill();
  ctx.lineWidth = 7;
  ctx.strokeStyle = 'rgba(120, 105, 255, 0.10)';
  ctx.stroke();
  ctx.lineWidth = 1.8;
  ctx.strokeStyle = sec.border;
  ctx.stroke();
}

// ---------------------------------------------------------------- pickups & motes

function drawIcon(ctx: CanvasRenderingContext2D, kind: number, color: string): void {
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2.2;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  switch (kind) {
    case POWER.MAGNET: {
      ctx.lineWidth = 4.6;
      ctx.beginPath();
      ctx.moveTo(-7, -9);
      ctx.lineTo(-7, 1);
      ctx.arc(0, 1, 7, Math.PI, 0, true);
      ctx.lineTo(7, -9);
      ctx.stroke();
      break;
    }
    case POWER.NOVA: {
      star(ctx, 0, 0, 12, 0.38, 8, 0);
      ctx.fill();
      break;
    }
    case POWER.SHIELD: {
      ctx.beginPath();
      ctx.moveTo(0, -11);
      ctx.lineTo(9, -7);
      ctx.lineTo(9, 1);
      ctx.quadraticCurveTo(8, 8, 0, 12);
      ctx.quadraticCurveTo(-8, 8, -9, 1);
      ctx.lineTo(-9, -7);
      ctx.closePath();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, -1, 2.6, 0, TAU);
      ctx.fill();
      break;
    }
    case POWER.FRENZY: {
      ctx.beginPath();
      ctx.moveTo(3, -12);
      ctx.lineTo(-7, 2);
      ctx.lineTo(-1, 2);
      ctx.lineTo(-4, 12);
      ctx.lineTo(7, -3);
      ctx.lineTo(1, -3);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case POWER.CHRONO: {
      ctx.beginPath();
      ctx.moveTo(-8, -10);
      ctx.lineTo(8, -10);
      ctx.lineTo(0, 0);
      ctx.lineTo(8, 10);
      ctx.lineTo(-8, 10);
      ctx.lineTo(0, 0);
      ctx.closePath();
      ctx.stroke();
      break;
    }
    default: {
      ctx.beginPath();
      ctx.moveTo(0, 10);
      ctx.bezierCurveTo(-16, -2, -8, -13, 0, -5);
      ctx.bezierCurveTo(8, -13, 16, -2, 0, 10);
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.lineCap = 'butt';
}

function drawPickup(ctx: CanvasRenderingContext2D, k: Pickup): void {
  const info = POWER_INFO[k.kind];
  const grow = easeOutBack(clamp(k.age / 0.35, 0, 1));
  const blink = k.life < 3 ? 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(k.life * 16)) : 1;
  ctx.save();
  ctx.translate(k.x, k.y + Math.sin(k.age * 3) * 3);
  glow(ctx, 0, 0, 50 * grow, info.color, 0.42 * blink);
  ctx.globalAlpha = blink;
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = info.color;
  ctx.beginPath();
  ctx.arc(0, 0, 31, -Math.PI / 2, -Math.PI / 2 + TAU * clamp(k.life / 12, 0, 1));
  ctx.stroke();
  ctx.save();
  ctx.rotate(Math.sin(k.age * 1.7) * 0.22);
  roundRect(ctx, -18, -18, 36, 36, 8);
  ctx.fillStyle = 'rgba(8, 8, 26, 0.88)';
  ctx.fill();
  ctx.lineWidth = 2.4;
  ctx.strokeStyle = info.color;
  ctx.stroke();
  ctx.restore();
  ctx.save();
  ctx.scale(grow, grow);
  drawIcon(ctx, k.kind, info.color);
  ctx.restore();
  ctx.globalAlpha = 0.92 * blink;
  ctx.font = `700 9px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillStyle = info.color;
  ctx.fillText(info.name, 0, 39);
  ctx.restore();
  ctx.globalAlpha = 1;
}

function drawMote(ctx: CanvasRenderingContext2D, m: Mote, t: number): void {
  const grow = easeOutBack(clamp(m.age / 0.3, 0, 1));
  const pulse = 1 + Math.sin(t * 5 + m.seed) * 0.14;
  const r = m.r * grow * pulse;
  if (r <= 0.2) return;
  let alpha = 1;
  if (m.gold && m.life < 2) alpha = 0.3 + 0.7 * (0.5 + 0.5 * Math.sin(m.life * 18));
  const col = m.gold ? COL.gold : COL.mote;
  glow(ctx, m.x, m.y, r * 3.4, col, 0.5 * alpha);
  ctx.globalAlpha = alpha;
  star(ctx, m.x, m.y, r * (m.gold ? 1.3 : 1.15), 0.36, 4, t * 1.6 + m.seed);
  ctx.fillStyle = m.gold ? COL.goldCore : COL.moteCore;
  ctx.fill();
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = col;
  ctx.stroke();
  if (m.gold) {
    ctx.beginPath();
    ctx.arc(m.x, m.y, r * 2.1, -Math.PI / 2, -Math.PI / 2 + TAU * clamp(m.life / MOTE.goldLife, 0, 1));
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = COL.gold;
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function drawSpawn(ctx: CanvasRenderingContext2D, s: Spawn): void {
  if (s.t < 0) return;
  const k = clamp(s.t / s.dur, 0, 1);
  const info = ENEMY_INFO[s.type];
  const isBoss = s.bossKind === 'mini' || s.bossKind === 'boss';
  const col = info.color;
  const baseR = isBoss ? (s.bossKind === 'boss' ? 54 : 40) : info.r;
  const r = lerp(isBoss ? 110 : 46, baseR + 5, k);
  glow(ctx, s.x, s.y, r * 1.8, col, (isBoss ? 0.75 : 0.5) * k);
  ctx.globalAlpha = 0.2 + 0.8 * k;
  ctx.strokeStyle = col;
  ctx.lineWidth = (isBoss ? 2.6 : 1.4) + k;
  ctx.beginPath();
  ctx.arc(s.x, s.y, r, 0, TAU);
  ctx.stroke();
  if (isBoss) {
    ctx.beginPath();
    ctx.arc(s.x, s.y, r * 0.65, 0, TAU);
    ctx.stroke();
  }
  const a = s.t * 5;
  const ticks = isBoss ? 8 : 4;
  ctx.beginPath();
  for (let i = 0; i < ticks; i++) {
    const b = a + (i * TAU) / ticks;
    ctx.moveTo(s.x + Math.cos(b) * (r - 8), s.y + Math.sin(b) * (r + 8));
    ctx.lineTo(s.x + Math.cos(b) * (r + 8), s.y + Math.sin(b) * (r + 8));
  }
  ctx.stroke();
  ctx.globalAlpha = 1;
}

// ---------------------------------------------------------------- skill entities

function drawWakes(ctx: CanvasRenderingContext2D, wakes: WakeNode[]): void {
  if (wakes.length === 0) return;
  for (let i = 0; i < wakes.length; i++) {
    const w = wakes[i];
    const k = clamp(w.life / w.maxLife, 0, 1);
    glow(ctx, w.x, w.y, w.r * 2.1, '#ea580c', 0.42 * k);
    ctx.globalAlpha = 0.55 * k;
    ctx.fillStyle = '#ffd089';
    ctx.beginPath();
    ctx.arc(w.x, w.y, w.r * (0.45 + 0.55 * k), 0, TAU);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawBlades(ctx: CanvasRenderingContext2D, blades: PlayerBlade[]): void {
  if (blades.length === 0) return;
  for (let i = 0; i < blades.length; i++) {
    const b = blades[i];
    if (!b.alive) continue;
    glow(ctx, b.x, b.y, 28, b.color ?? '#22d3ee', 0.6);
    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.rotate(b.angle);
    // trailing streak
    ctx.globalCompositeOperation = 'lighter';
    const grad = ctx.createLinearGradient(10, 0, -34, 0);
    grad.addColorStop(0, 'rgba(233, 255, 251, 0.9)');
    grad.addColorStop(1, 'rgba(111, 247, 224, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(15, 0);
    ctx.lineTo(-34, 6);
    ctx.lineTo(-34, -6);
    ctx.closePath();
    ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
    // crisp crescent dart head
    ctx.beginPath();
    ctx.moveTo(15, 0);
    ctx.lineTo(-8, 7.5);
    ctx.lineTo(-3, 0);
    ctx.lineTo(-8, -7.5);
    ctx.closePath();
    ctx.fillStyle = '#e9fffb';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = b.color ?? '#22d3ee';
    ctx.stroke();
    ctx.restore();
  }
}

function drawWisps(ctx: CanvasRenderingContext2D, wisps: Wisp[], t: number): void {
  if (wisps.length === 0) return;
  for (let i = 0; i < wisps.length; i++) {
    const w = wisps[i];
    glow(ctx, w.x, w.y, 22, '#ff92d0', 0.6);
    star(ctx, w.x, w.y, 8, 0.4, 4, t * 4 + i);
    ctx.fillStyle = '#fff0fa';
    ctx.fill();
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = '#ff92d0';
    ctx.stroke();
  }
}

function drawArcs(ctx: CanvasRenderingContext2D, arcs: LightningArc[]): void {
  if (arcs.length === 0) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let i = 0; i < arcs.length; i++) {
    const a = arcs[i];
    const k = clamp(a.life / a.maxLife, 0, 1);
    const dx = a.x2 - a.x1;
    const dy = a.y2 - a.y1;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    ctx.globalAlpha = k;
    ctx.strokeStyle = a.color;
    ctx.lineWidth = 3.2 * k;
    ctx.beginPath();
    ctx.moveTo(a.x1, a.y1);
    const segs = 4;
    for (let s = 1; s < segs; s++) {
      const f = s / segs;
      const jag = ((s % 2 === 0 ? 1 : -1) * 11 * Math.sin(a.life * 70 + s * 2.1));
      ctx.lineTo(a.x1 + dx * f + nx * jag, a.y1 + dy * f + ny * jag);
    }
    ctx.lineTo(a.x2, a.y2);
    ctx.stroke();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.3 * k;
    ctx.stroke();
  }
  ctx.restore();
  ctx.globalAlpha = 1;
}

// ---------------------------------------------------------------- bullets

function drawBullets(ctx: CanvasRenderingContext2D, bullets: Bullet[]): void {
  for (let i = 0; i < bullets.length; i++) {
    const b = bullets[i];
    if (!b.alive) continue;
    glow(ctx, b.x, b.y, b.r * 3.4, b.color, 0.34);
    const sp = Math.hypot(b.vx, b.vy) || 1;
    const tx = b.x - (b.vx / sp) * (b.r * 2.8);
    const ty = b.y - (b.vy / sp) * (b.r * 2.8);
    ctx.strokeStyle = b.color;
    ctx.lineWidth = b.r * 1.1;
    ctx.lineCap = 'round';
    ctx.globalAlpha = 0.48;
    ctx.beginPath();
    ctx.moveTo(b.x, b.y);
    ctx.lineTo(tx, ty);
    ctx.stroke();
    ctx.lineCap = 'butt';
    ctx.globalAlpha = 0.7;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.r * 0.72, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = b.color;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
}

// ---------------------------------------------------------------- enemies & bosses

function drawTelegraphs(ctx: CanvasRenderingContext2D, enemies: Enemy[]): void {
  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    if (!e.alive) continue;
    const isBoss = e.bossKind !== 'none';
    if (e.type === ENEMY.LANCER || (isBoss && (e.state === ST.AIM || e.state === ST.CHARGE))) {
      if (e.state === ST.AIM) {
        const dur = isBoss ? 0.68 : 0.72;
        const k = clamp(e.t / dur, 0, 1);
        const len = isBoss ? 980 : 780;
        const x2 = e.x + Math.cos(e.rot) * len;
        const y2 = e.y + Math.sin(e.rot) * len;
        if (isBoss) {
          ctx.save();
          ctx.translate(e.x, e.y);
          ctx.rotate(e.rot);
          ctx.fillStyle = `rgba(255, 95, 120, ${0.06 + 0.14 * k})`;
          ctx.fillRect(0, -e.r * 0.85, len, e.r * 1.7);
          ctx.strokeStyle = `rgba(255, 160, 120, ${0.25 + 0.55 * k})`;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(0, -e.r * 0.85);
          ctx.lineTo(len, -e.r * 0.85);
          ctx.moveTo(0, e.r * 0.85);
          ctx.lineTo(len, e.r * 0.85);
          ctx.stroke();
          ctx.restore();
        } else {
          const grad = ctx.createLinearGradient(e.x, e.y, x2, y2);
          grad.addColorStop(0, `rgba(255, 120, 70, ${0.2 + 0.6 * k})`);
          grad.addColorStop(1, 'rgba(255, 120, 70, 0)');
          ctx.strokeStyle = grad;
          ctx.lineWidth = 1.5 + k * 2.5;
          ctx.beginPath();
          ctx.moveTo(e.x, e.y);
          ctx.lineTo(x2, y2);
          ctx.stroke();
        }
      } else if (e.state === ST.CHARGE) {
        const ax = e.aimX;
        const ay = e.aimY;
        const tail = isBoss ? 220 : 130;
        const w = isBoss ? e.r * 0.7 : 7;
        const bx = e.x - ax * tail;
        const by = e.y - ay * tail;
        const grad = ctx.createLinearGradient(e.x, e.y, bx, by);
        grad.addColorStop(0, 'rgba(255, 235, 200, 0.85)');
        grad.addColorStop(1, 'rgba(255, 107, 61, 0)');
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(e.x + ax * (e.r + 4), e.y + ay * (e.r + 4));
        ctx.lineTo(bx - ay * w, by + ax * w);
        ctx.lineTo(bx + ay * w, by - ax * w);
        ctx.closePath();
        ctx.fill();
        ctx.globalCompositeOperation = 'source-over';
      }
    }
    if (e.state === ST.SLAM && e.slamR > 0) {
      const k = clamp(e.t / 0.8, 0, 1);
      ctx.beginPath();
      ctx.arc(e.x, e.y, e.slamR, 0, TAU);
      ctx.strokeStyle = `rgba(255, 120, 90, ${0.22 + 0.45 * k})`;
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 6]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(e.x, e.y, e.slamR * k, 0, TAU);
      ctx.fillStyle = `rgba(255, 90, 70, ${0.06 + 0.14 * k})`;
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = `rgba(255, 200, 130, ${0.35 + 0.6 * k})`;
      ctx.stroke();
    }
  }
}

function drawArmorHalo(ctx: CanvasRenderingContext2D, r: number, age: number, segs = 6): void {
  ctx.save();
  ctx.rotate(age * 1.4);
  ctx.lineWidth = r > 32 ? 4.2 : 3.2;
  ctx.lineCap = 'round';
  ctx.strokeStyle = COL.armor;
  ctx.beginPath();
  const span = (TAU / segs) * 0.66;
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * TAU;
    ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    ctx.arc(0, 0, r, a, a + span);
  }
  ctx.stroke();
  ctx.lineCap = 'butt';
  ctx.restore();
}

function drawBossHpArc(ctx: CanvasRenderingContext2D, e: Enemy): void {
  const frac = clamp(e.hp / Math.max(1, e.maxHp), 0, 1);
  const rr = e.r + 14;
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.beginPath();
  ctx.arc(0, 0, rr, 0, TAU);
  ctx.stroke();
  ctx.strokeStyle = e.armor ? COL.armor : e.color;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(0, 0, rr, -Math.PI / 2, -Math.PI / 2 + TAU * frac);
  ctx.stroke();
  ctx.lineCap = 'butt';
}

function drawBoss(ctx: CanvasRenderingContext2D, e: Enemy): void {
  const floor = e.bossKind === 'boss' ? (e.variant + 1) * 10 : (e.index ?? e.variant) * 10 + 5;
  const boss = getBossEncounter(floor)!;
  drawBossHpArc(ctx, e);
  ctx.save();
  ctx.rotate(e.age * (e.phase > 0 ? .8 : .4));
  const outline = bossOutline(boss.silhouette, e.r);
  ctx.beginPath();
  outline.forEach(([x, y], i) => i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y));
  ctx.closePath();
  ctx.fillStyle = e.color + '28';
  ctx.fill();
  ctx.lineWidth = 2.6;
  ctx.strokeStyle = e.state === ST.RECOVER ? '#ffffff' : e.color;
  ctx.stroke();
  ctx.rotate(-e.age * .9);
  polygon(ctx, e.r * .44, 3 + boss.silhouette % 6, Math.PI / 2);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  for (let i = 0; i < 2 + Math.floor(boss.silhouette / 4); i++) {
    const a = i * TAU / (2 + Math.floor(boss.silhouette / 4)) + e.age;
    star(ctx, Math.cos(a) * e.r * .7, Math.sin(a) * e.r * .7, 3.6, .4, 4, a);
    ctx.fillStyle = e.color;
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(0, 0, 6 + Math.sin(e.age * 5) * 1.2, 0, TAU);
  ctx.fillStyle = floor === 100 ? '#12081f' : '#ffffff';
  ctx.fill();
  ctx.restore();
  if (e.armor) drawArmorHalo(ctx, e.r + 9, e.age, e.bossKind === 'boss' ? 8 : 6);
}

function drawHazards(ctx: CanvasRenderingContext2D, w: World): void {
  for (const h of w.hazards) {
    const hot = h.age >= h.warning;
    const progress = clamp(h.age / h.warning, 0, 1);
    ctx.save();
    ctx.strokeStyle = h.color;
    ctx.fillStyle = h.color;
    ctx.lineWidth = 1.5;
    if (h.shape === 'line') {
      ctx.lineCap = 'round';
      ctx.lineWidth = h.r * 2;
      ctx.globalAlpha = hot ? .5 : .1 + progress * .12;
      ctx.beginPath(); ctx.moveTo(h.x, h.y); ctx.lineTo(h.x2, h.y2); ctx.stroke();
      ctx.setLineDash(hot ? [] : [10, 8]);
      ctx.globalAlpha = hot ? .75 : .6;
      ctx.lineWidth = hot ? 3 : 1;
      ctx.strokeStyle = h.color;
      ctx.stroke();
    } else {
      ctx.globalAlpha = hot ? .13 : .04 + .08 * progress;
      ctx.beginPath(); ctx.arc(h.x, h.y, h.r, 0, TAU); ctx.fill();
      ctx.globalAlpha = hot ? .7 : .5;
      ctx.setLineDash(hot ? [] : [7, 5]); ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(h.x, h.y, h.r, -Math.PI / 2, -Math.PI / 2 + progress * TAU); ctx.stroke();
      if (h.shape === 'gravity') {
        for (let i = 0; i < 3; i++) {
          const radius = h.r * ((1 - ((h.age * .5 + i / 3) % 1)));
          ctx.globalAlpha = .25;
          ctx.beginPath(); ctx.arc(h.x, h.y, radius, 0, TAU); ctx.stroke();
        }
      } else {
        ctx.globalAlpha = .6;
        ctx.beginPath();
        ctx.moveTo(h.x - 7, h.y); ctx.lineTo(h.x + 7, h.y);
        ctx.moveTo(h.x, h.y - 7); ctx.lineTo(h.x, h.y + 7); ctx.stroke();
      }
    }
    ctx.restore();
  }
}

function drawRosterEnemy(ctx: CanvasRenderingContext2D, e: Enemy, t: number): void {
  const col = e.color;
  ctx.globalAlpha = e.phased ? 0.23 : e.type === ENEMY.LANCER && e.state === ST.RECOVER ? 0.42 : 0.66;
  ctx.save();
  ctx.lineWidth = 2;
  ctx.strokeStyle = col;
  const fill = (a: string) => {
    ctx.fillStyle = `${col}${a}`;
    ctx.fill();
  };
  switch (e.type) {
    case ENEMY.MITE: {
      ctx.rotate(e.rot + Math.sin(e.age * 9 + e.seed) * 0.22);
      ctx.beginPath();
      ctx.moveTo(16, 0);
      ctx.lineTo(4, 7);
      ctx.lineTo(7, 15);
      ctx.lineTo(-5, 8);
      ctx.lineTo(-12, 0);
      ctx.lineTo(-5, -8);
      ctx.lineTo(7, -15);
      ctx.lineTo(4, -7);
      ctx.closePath();
      fill('3d');
      ctx.stroke();
      ctx.fillStyle = '#ffd6e6';
      ctx.beginPath();
      ctx.arc(3, 0, 2.4, 0, TAU);
      ctx.fill();
      break;
    }
    case ENEMY.WEAVER: {
      ctx.rotate(e.rot);
      ctx.beginPath();
      ctx.arc(0, 0, 14, 1.03, TAU - 1.03, false);
      ctx.arc(7, 0, 12, TAU - 1.553, 1.553, true);
      ctx.closePath();
      fill('42');
      ctx.stroke();
      break;
    }
    case ENEMY.LANCER: {
      ctx.rotate(e.rot);
      ctx.beginPath();
      ctx.moveTo(24, 0);
      ctx.lineTo(-4, 8);
      ctx.lineTo(-17, 0);
      ctx.lineTo(-4, -8);
      ctx.closePath();
      fill('42');
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(12, 0);
      ctx.lineTo(-8, 0);
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = '#ffd9c7';
      ctx.stroke();
      break;
    }
    case ENEMY.BOMBER: {
      const fuse = e.state === ST.FUSE ? clamp(e.t / 0.62, 0, 1) : 0;
      if (fuse > 0) {
        ctx.beginPath();
        ctx.arc(0, 0, BLAST_R * fuse, 0, TAU);
        ctx.fillStyle = `rgba(255, 90, 60, ${0.05 + 0.1 * fuse})`;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      const pulse = 1 + Math.sin(e.age * (8 + fuse * 34)) * (0.07 + fuse * 0.14);
      ctx.scale(pulse, pulse);
      ctx.rotate(e.age * 1.5);
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU;
        ctx.moveTo(Math.cos(a) * 15, Math.sin(a) * 15);
        ctx.lineTo(Math.cos(a) * 22, Math.sin(a) * 22);
      }
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 15, 0, TAU);
      fill('33');
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = fuse > 0.5 && Math.floor(e.t * 30) % 2 === 0 ? '#ffffff' : col;
      ctx.stroke();
      ctx.fillStyle = '#fff3c4';
      ctx.beginPath();
      ctx.arc(0, 0, 4.5 + fuse * 5, 0, TAU);
      ctx.fill();
      break;
    }
    case ENEMY.BRUTE: {
      ctx.rotate(e.rot);
      polygon(ctx, 26, 6, 0);
      fill('33');
      ctx.lineWidth = 3.2;
      ctx.stroke();
      polygon(ctx, 12, 3, -e.rot * 2.4);
      fill(e.armor ? '73' : 'cc');
      break;
    }
    case ENEMY.SENTINEL: {
      ctx.rotate(e.age * 1.8);
      polygon(ctx, 17, 4, 0);
      fill('38');
      ctx.stroke();
      polygon(ctx, 12, 4, Math.PI / 4);
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = '#c8f8ff';
      ctx.stroke();
      const charge = clamp(1 - e.shootT / 1.4, 0, 1);
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(0, 0, 3 + charge * 3.5, 0, TAU);
      ctx.fill();
      break;
    }
    case ENEMY.SPLITTER: {
      ctx.rotate(e.rot);
      for (const o of [-9, 9]) {
        ctx.beginPath();
        ctx.arc(o, 0, 11, 0, TAU);
        fill('33');
        ctx.stroke();
      }
      ctx.fillStyle = '#eaffef';
      ctx.beginPath();
      ctx.arc(0, 0, 3, 0, TAU);
      ctx.fill();
      break;
    }
    case ENEMY.BULWARK: {
      ctx.rotate(e.rot * 0.4);
      roundRect(ctx, -20, -20, 40, 40, 7);
      fill('33');
      ctx.lineWidth = 3;
      ctx.stroke();
      polygon(ctx, 9, 4, Math.PI / 4);
      fill('cc');
      break;
    }
    case ENEMY.BLINKER: {
      const f = 0.8 + 0.2 * Math.sin(t * 30 + e.seed);
      ctx.scale(f, f);
      ctx.rotate(e.rot);
      polygon(ctx, 15, 3, 0);
      fill('55');
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(0, 0, 2.5, 0, TAU);
      ctx.fill();
      break;
    }
    case ENEMY.MORTAR: {
      ctx.rotate(e.age * 0.8);
      polygon(ctx, 16, 5, 0);
      fill('33');
      ctx.stroke();
      ctx.rotate(-e.age * 0.8 + e.rot);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(20, 0);
      ctx.lineWidth = 4;
      ctx.stroke();
      break;
    }
    case ENEMY.LEECH: {
      ctx.rotate(e.rot);
      ctx.beginPath();
      ctx.moveTo(15, 0);
      ctx.lineTo(-9, 5);
      ctx.lineTo(-4, 0);
      ctx.lineTo(-9, -5);
      ctx.closePath();
      fill('55');
      ctx.stroke();
      break;
    }
    case ENEMY.ANCHOR: {
      ctx.rotate(e.rot);
      polygon(ctx, 20, 8, 0);
      fill('33');
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-11, 0);
      ctx.lineTo(11, 0);
      ctx.moveTo(0, -11);
      ctx.lineTo(0, 11);
      ctx.stroke();
      break;
    }
    case ENEMY.BULL: {
      ctx.rotate(e.rot);
      ctx.beginPath();
      ctx.moveTo(18, 0);
      ctx.lineTo(4, 10);
      ctx.lineTo(-14, 7);
      ctx.lineTo(-8, 0);
      ctx.lineTo(-14, -7);
      ctx.lineTo(4, -10);
      ctx.closePath();
      fill('3d');
      ctx.lineWidth = 2.6;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(8, -10);
      ctx.lineTo(18, -17);
      ctx.moveTo(8, 10);
      ctx.lineTo(18, 17);
      ctx.stroke();
      break;
    }
    case ENEMY.PHANTOM: {
      ctx.rotate(e.age * 2);
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.arc(0, 0, 13, 0, TAU);
      fill('22');
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(0, 0, 3, 0, TAU);
      ctx.fill();
      break;
    }
    case ENEMY.SNARE: {
      ctx.rotate(e.age * 1.2);
      star(ctx, 0, 0, 17, 0.3, 4, 0);
      fill('33');
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 7, 0, TAU);
      ctx.lineWidth = 1.2;
      ctx.stroke();
      break;
    }
    case ENEMY.CARRIER: {
      ctx.rotate(e.age);
      ctx.beginPath();
      ctx.arc(0, 0, 11, 0, TAU);
      fill('44');
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 16, 0, TAU * 0.7);
      ctx.lineWidth = 1.6;
      ctx.stroke();
      break;
    }
    case ENEMY.SWARM: {
      ctx.rotate(e.rot);
      polygon(ctx, 8, 3, 0);
      fill('66');
      ctx.lineWidth = 1.4;
      ctx.stroke();
      break;
    }
    case ENEMY.PRIEST: {
      ctx.rotate(e.age * 0.6);
      ctx.beginPath();
      ctx.moveTo(-4, -14);
      ctx.lineTo(4, -14);
      ctx.lineTo(4, -4);
      ctx.lineTo(14, -4);
      ctx.lineTo(14, 4);
      ctx.lineTo(4, 4);
      ctx.lineTo(4, 14);
      ctx.lineTo(-4, 14);
      ctx.lineTo(-4, 4);
      ctx.lineTo(-14, 4);
      ctx.lineTo(-14, -4);
      ctx.lineTo(-4, -4);
      ctx.closePath();
      fill('33');
      ctx.stroke();
      break;
    }
    case ENEMY.DRONE: {
      ctx.rotate(e.rot);
      star(ctx, 0, 0, 17, 0.42, 4, 0);
      fill('44');
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 7, 0, TAU);
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      break;
    }
    case ENEMY.ORBITER: {
      ctx.rotate(e.rot);
      ctx.beginPath();
      ctx.arc(0, 0, 15, 0, TAU);
      fill('33');
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 5, 0, TAU);
      ctx.fillStyle = '#e0f2fe';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(0, 0, 21, e.age, e.age + 4.4);
      ctx.lineWidth = 1.6;
      ctx.stroke();
      break;
    }
    case ENEMY.TETHER: {
      ctx.rotate(e.age * 0.9);
      polygon(ctx, 16, 4, 0);
      fill('2e');
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 9, 0, TAU);
      ctx.setLineDash([3, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
      break;
    }
    case ENEMY.SHIELDER: {
      ctx.rotate(e.age * 0.7);
      polygon(ctx, 20, 6, 0);
      fill('2e');
      ctx.lineWidth = 2.6;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 13, 0, TAU);
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = '#d1fae5';
      ctx.stroke();
      break;
    }
    case ENEMY.SEEKER: {
      ctx.rotate(e.rot);
      ctx.beginPath();
      ctx.moveTo(18, 0);
      ctx.lineTo(-10, 7);
      ctx.lineTo(-5, 0);
      ctx.lineTo(-10, -7);
      ctx.closePath();
      fill('55');
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(5, 0, 3, 0, TAU);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      break;
    }
    case ENEMY.NOVA: {
      ctx.rotate(e.age * 0.5);
      star(ctx, 0, 0, 19, 0.55, 8, 0);
      fill('33');
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 7, 0, TAU);
      ctx.fillStyle = '#fff7cc';
      ctx.fill();
      break;
    }
    case ENEMY.MIMIC: {
      ctx.rotate(e.rot);
      ctx.beginPath();
      ctx.moveTo(16, 0);
      ctx.lineTo(0, 10);
      ctx.lineTo(-16, 0);
      ctx.lineTo(0, -10);
      ctx.closePath();
      fill('44');
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 4, 0, TAU);
      ctx.strokeStyle = '#ede9fe';
      ctx.stroke();
      break;
    }
    case ENEMY.TESLA: {
      ctx.rotate(e.age * 1.3);
      polygon(ctx, 17, 4, 0);
      fill('2e');
      ctx.stroke();
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * TAU;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * 6, Math.sin(a) * 6);
        ctx.lineTo(Math.cos(a) * 15, Math.sin(a) * 15);
        ctx.strokeStyle = '#cffafe';
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
      break;
    }
    case ENEMY.RAVAGER: {
      ctx.rotate(e.rot * 0.6);
      polygon(ctx, 29, 7, 0);
      fill('33');
      ctx.lineWidth = 3.6;
      ctx.stroke();
      polygon(ctx, 19, 7, Math.PI / 7);
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = '#fee2e2';
      ctx.stroke();
      polygon(ctx, 9, 4, e.age);
      fill('cc');
      break;
    }
    default: {
      // WARDEN
      ctx.rotate(e.rot * 0.5);
      polygon(ctx, 28, 8, 0);
      fill('33');
      ctx.lineWidth = 3.4;
      ctx.stroke();
      polygon(ctx, 18, 8, Math.PI / 8);
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      polygon(ctx, 8, 4, e.age);
      fill('cc');
    }
  }
  ctx.restore();
  ctx.globalAlpha = 1;
}

function drawEnemy(ctx: CanvasRenderingContext2D, e: Enemy, t: number): void {
  const col = e.color;
  let s = 1;
  if (e.state === ST.SPAWN) s = easeOutBack(clamp(e.t / 0.28, 0, 1));
  else if (e.flash > 0) s = 1 + e.flash * 0.14;
  if (s <= 0.02) return;
  const glowScale = e.bossKind === 'boss' ? 2.4 : e.bossKind === 'mini' ? 2.5 : 2.7;
  glow(ctx, e.x, e.y, e.r * glowScale, col, e.bossKind !== 'none' ? 0.34 : 0.19);
  ctx.save();
  ctx.translate(e.x, e.y);
  ctx.scale(s, s);
  ctx.lineJoin = 'round';
  ctx.globalAlpha = e.bossKind === 'none' ? 0.66 : 0.82;

  if (e.bossKind === 'mini') {
    drawBoss(ctx, e);
    ctx.restore();
    if (e.flash > 0) glow(ctx, e.x, e.y, e.r * 2.2, '#ffffff', e.flash);
    return;
  }
  if (e.bossKind === 'boss') {
    drawBoss(ctx, e);
    ctx.restore();
    if (e.flash > 0) glow(ctx, e.x, e.y, e.r * 2.2, '#ffffff', e.flash);
    return;
  }

  drawRosterEnemy(ctx, e, t);
  if (e.armor) drawArmorHalo(ctx, e.r + 8, e.age, e.type === ENEMY.BRUTE ? 6 : 4);
  else if (e.maxHp > 1 && e.hp < e.maxHp) {
    // subtle HP arc on wounded multi-HP elites / brutes
    drawBossHpArc(ctx, e);
  }
  ctx.restore();
  if (e.flash > 0) glow(ctx, e.x, e.y, e.r * 2.4, '#ffffff', e.flash);
}

// ---------------------------------------------------------------- player

const trailL = new Float32Array(64);
const trailR = new Float32Array(64);

function drawTrail(ctx: CanvasRenderingContext2D, p: Player): void {
  const tr = p.trail;
  const n = Math.min(tr.length / 2, 28);
  if (n < 2) return;
  const dashing = p.dashT > 0;
  const tierBonus = p.visualTier * 1.4;
  const width = (dashing ? 11 : 7) + tierBonus;
  const grad = ctx.createLinearGradient(p.x, p.y, tr[0], tr[1]);
  if (dashing) {
    grad.addColorStop(0, p.visualTier >= 2 ? 'rgba(220, 255, 250, 0.9)' : 'rgba(255, 240, 200, 0.8)');
    grad.addColorStop(1, 'rgba(255, 150, 60, 0)');
  } else {
    grad.addColorStop(0, p.visualTier >= 2 ? 'rgba(130, 245, 230, 0.6)' : 'rgba(255, 170, 80, 0.55)');
    grad.addColorStop(1, 'rgba(255, 110, 40, 0)');
  }
  let px = p.x;
  let py = p.y;
  for (let j = 0; j <= n; j++) {
    const x = j === 0 ? p.x : tr[(n - j) * 2];
    const y = j === 0 ? p.y : tr[(n - j) * 2 + 1];
    let nx: number;
    let ny: number;
    if (j < n) {
      nx = x - tr[(n - j - 1) * 2];
      ny = y - tr[(n - j - 1) * 2 + 1];
    } else {
      nx = x - px;
      ny = y - py;
    }
    const d = Math.hypot(nx, ny) || 1;
    const w = width * (1 - j / n);
    const ox = (-ny / d) * w;
    const oy = (nx / d) * w;
    trailL[j * 2] = x + ox;
    trailL[j * 2 + 1] = y + oy;
    trailR[j * 2] = x - ox;
    trailR[j * 2 + 1] = y - oy;
    px = x;
    py = y;
  }
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(trailL[0], trailL[1]);
  for (let j = 1; j <= n; j++) ctx.lineTo(trailL[j * 2], trailL[j * 2 + 1]);
  for (let j = n; j >= 0; j--) ctx.lineTo(trailR[j * 2], trailR[j * 2 + 1]);
  ctx.closePath();
  ctx.fill();
  ctx.globalCompositeOperation = 'source-over';
}

function drawGhosts(ctx: CanvasRenderingContext2D, fx: Fx): void {
  if (fx.ghosts.length === 0) return;
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = COL.playerEdge;
  for (let i = 0; i < fx.ghosts.length; i++) {
    const g = fx.ghosts[i];
    ctx.save();
    ctx.translate(g.x, g.y);
    ctx.rotate(g.angle);
    ctx.scale(1.5, 0.74);
    ctx.globalAlpha = (g.life / g.max) * 0.45;
    playerPath(ctx);
    ctx.fill();
    ctx.restore();
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
}

function drawPlayer(ctx: CanvasRenderingContext2D, p: Player, t: number): void {
  if (p.shield) {
    glow(ctx, p.x, p.y, 44, COL.shield, 0.24);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(t * 1.4);
    ctx.strokeStyle = COL.shield;
    ctx.lineWidth = 2;
    ctx.setLineDash([7, 6]);
    ctx.beginPath();
    ctx.arc(0, 0, p.r + 12, 0, TAU);
    ctx.stroke();
    ctx.restore();
  }
  const blink = p.invuln > 0 && p.dashT <= 0 && Math.floor(t * 16) % 2 === 0;
  glow(ctx, p.x, p.y, (p.dashT > 0 ? 62 : 48) + p.visualTier * 4, p.skin, blink ? 0.52 : 0.86);
  {
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.angle);
    if (p.dashT > 0) ctx.scale(1.5, 0.74);
    ctx.globalAlpha = blink ? 0.75 : 1;

    ctx.beginPath();
    ctx.arc(0, 0, p.r + 12, 0, TAU);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.62)';
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // Evolved winglet fins as the player upgrades their Arrow!
    if (p.visualTier >= 1) {
      ctx.beginPath();
      ctx.moveTo(4, 0);
      ctx.lineTo(-14, 15 + p.visualTier * 1.5);
      ctx.lineTo(-9, 6);
      ctx.moveTo(4, 0);
      ctx.lineTo(-14, -(15 + p.visualTier * 1.5));
      ctx.lineTo(-9, -6);
      ctx.strokeStyle = p.visualTier >= 2 ? '#22d3ee' : '#f59e0b';
      ctx.lineWidth = 1.8;
      ctx.stroke();
    }

    playerPath(ctx);
    ctx.shadowColor = p.skin;
    ctx.shadowBlur = 18;
    ctx.fillStyle = p.skin || COL.player;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.lineWidth = 6;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#050510';
    ctx.stroke();
    ctx.lineWidth = 2.7;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    // Inner starlight prism core on Tier 2+ arrows
    if (p.visualTier >= 2) {
      ctx.beginPath();
      ctx.moveTo(9, 0);
      ctx.lineTo(-2, 3.6);
      ctx.lineTo(-2, -3.6);
      ctx.closePath();
      ctx.fillStyle = '#22d3ee';
      ctx.fill();
    }

    ctx.restore();
  }

  // dynamic dash charge pips centered under the arrow (3..5)
  if (p.dashT <= 0) {
    const count = p.maxCharges;
    const mid = (count - 1) / 2;
    for (let i = 0; i < count; i++) {
      const f = clamp(p.charges - i, 0, 1);
      const x = p.x + (i - mid) * 8.5;
      const y = p.y + 28;
      ctx.beginPath();
      ctx.arc(x, y, 2.6, 0, TAU);
      ctx.fillStyle = f >= 1 ? '#ffd98a' : 'rgba(255, 217, 138, 0.2)';
      ctx.fill();
      if (f > 0 && f < 1) {
        ctx.beginPath();
        ctx.arc(x, y, 2.6, -Math.PI / 2, -Math.PI / 2 + TAU * f);
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = '#f59e0b';
        ctx.stroke();
      }
    }
  }
}

// ---------------------------------------------------------------- fx

function drawFx(ctx: CanvasRenderingContext2D, fx: Fx): void {
  const { dots, rings, sparks, shards, texts } = fx;
  ctx.globalCompositeOperation = 'lighter';

  for (let i = 0; i < dots.length; i++) {
    const d = dots[i];
    glow(ctx, d.x, d.y, d.size, d.color, (d.life / d.max) * 0.9);
  }

  ctx.lineCap = 'butt';
  for (let i = 0; i < rings.length; i++) {
    const r = rings[i];
    const k = r.life / r.max;
    ctx.globalAlpha = k;
    ctx.strokeStyle = r.color;
    ctx.lineWidth = r.width * (0.25 + 0.75 * k);
    ctx.beginPath();
    ctx.arc(r.x, r.y, lerp(r.r0, r.r1, easeOutCubic(1 - k)), 0, TAU);
    ctx.stroke();
  }

  ctx.lineCap = 'round';
  for (let i = 0; i < sparks.length; i++) {
    const s = sparks[i];
    const k = s.life / s.max;
    ctx.globalAlpha = Math.min(1, k * 1.7);
    ctx.strokeStyle = s.color;
    ctx.lineWidth = s.size * (0.35 + 0.65 * k);
    ctx.beginPath();
    ctx.moveTo(s.x, s.y);
    ctx.lineTo(s.x - s.vx * 0.045, s.y - s.vy * 0.045);
    ctx.stroke();
  }

  for (let i = 0; i < shards.length; i++) {
    const s = shards[i];
    const k = s.life / s.max;
    const sz = s.size * (0.3 + 0.7 * k);
    const c = Math.cos(s.rot) * sz;
    const sn = Math.sin(s.rot) * sz;
    ctx.globalAlpha = k;
    ctx.fillStyle = s.color;
    ctx.beginPath();
    ctx.moveTo(s.x + c, s.y + sn);
    ctx.lineTo(s.x - sn * 0.7 - c * 0.5, s.y + c * 0.7 - sn * 0.5);
    ctx.lineTo(s.x + sn * 0.7 - c * 0.5, s.y - c * 0.7 - sn * 0.5);
    ctx.closePath();
    ctx.fill();
  }

  ctx.lineCap = 'butt';
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  for (let i = 0; i < texts.length; i++) {
    const t = texts[i];
    const k = t.life / t.max;
    const pop = k > 0.82 ? 1 + (k - 0.82) * 2.6 : 1;
    ctx.globalAlpha = Math.min(1, k * 2.4);
    ctx.font = `700 ${t.size * pop}px ${FONT}`;
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = 'rgba(4, 4, 14, 0.78)';
    ctx.strokeText(t.text, t.x, t.y);
    ctx.fillStyle = t.color;
    ctx.fillText(t.text, t.x, t.y);
  }
  ctx.globalAlpha = 1;
}

function drawBanners(ctx: CanvasRenderingContext2D, fx: Fx, vw: number, vh: number): void {
  const fit = clamp(vw / 520, 0.62, 1.15);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  for (let i = 0; i < fx.banners.length; i++) {
    const b = fx.banners[i];
    const age = b.max - b.life;
    const inK = clamp(age / 0.16, 0, 1);
    const outK = clamp(b.life / 0.3, 0, 1);
    const sc = 1 + (1 - easeOutCubic(inK)) * 0.5;
    const size = b.size * fit;
    const y = Math.max(vh * b.y, b.y < 0.3 ? 132 : 186);
    ctx.save();
    ctx.translate(vw / 2, y - (1 - outK) * 10);
    ctx.scale(sc, sc);
    ctx.globalAlpha = Math.min(inK, outK);
    ctx.font = `800 ${size}px ${FONT}`;
    ctx.lineWidth = 7;
    ctx.strokeStyle = 'rgba(4, 4, 14, 0.82)';
    ctx.strokeText(b.text, 0, 0);
    ctx.fillStyle = b.color;
    ctx.fillText(b.text, 0, 0);
    if (b.sub) {
      ctx.font = `700 ${Math.max(11, size * 0.38)}px ${FONT}`;
      ctx.lineWidth = 4;
      ctx.strokeText(b.sub, 0, size * 0.92);
      ctx.fillStyle = b.subColor;
      ctx.fillText(b.sub, 0, size * 0.92);
    }
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

// ---------------------------------------------------------------- frame

export function render(g: Game): void {
  const { ctx, view, world: w, fx, grid } = g;
  const { vw, vh, dpr, scale, ox, oy } = view;
  const t = w.time;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  if (g.bg) ctx.drawImage(g.bg, 0, 0);

  const k = dpr * scale;
  const C = Math.cos(fx.shakeRot);
  const S = Math.sin(fx.shakeRot);
  const tx = (ox + fx.shakeX) * dpr;
  const ty = (oy + fx.shakeY) * dpr;
  const cx = vw * 0.5 * dpr;
  const cy = vh * 0.5 * dpr;
  ctx.setTransform(
    C * k,
    S * k,
    -S * k,
    C * k,
    C * tx - S * ty + cx - (C * cx - S * cy),
    S * tx + C * ty + cy - (S * cx + C * cy),
  );

  drawArena(ctx, w, t);
  grid.draw(ctx, 1 / k);

  drawHazards(ctx, w);
  drawWakes(ctx, w.wakes);
  for (let i = 0; i < w.spawns.length; i++) drawSpawn(ctx, w.spawns[i]);
  for (let i = 0; i < w.pickups.length; i++) drawPickup(ctx, w.pickups[i]);
  for (let i = 0; i < w.motes.length; i++) drawMote(ctx, w.motes[i], t);
  drawTelegraphs(ctx, w.enemies);
  drawBullets(ctx, w.bullets);
  drawBlades(ctx, w.blades);
  for (let i = 0; i < w.enemies.length; i++) if (w.enemies[i].alive) drawEnemy(ctx, w.enemies[i], t);
  drawArcs(ctx, w.arcs);

  const p = w.player;
  drawFx(ctx, fx);
  if (p.alive) {
    drawTrail(ctx, p);
    drawGhosts(ctx, fx);
    drawWisps(ctx, w.wisps, t);
    drawPlayer(ctx, p, t);
  }

  // screen-space overlays
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawBanners(ctx, fx, vw, vh);
  if (fx.flash > 0) {
    ctx.globalAlpha = Math.min(1, fx.flash);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, vw, vh);
  }
  let hurt = fx.hurt;
  if (g.screen === 'playing' && p.alive && p.hp === 1) {
    hurt = Math.max(hurt, 0.2 + 0.1 * Math.sin(t * 5.5));
  }
  if (hurt > 0) {
    ctx.globalAlpha = Math.min(1, hurt);
    ctx.drawImage(getHurtSprite(), 0, 0, vw, vh);
  }
  ctx.globalAlpha = 1;
}
