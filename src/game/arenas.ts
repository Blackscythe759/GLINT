import { TAU } from './math';

export interface ArenaDesign {
  name: string;
  /** floor fill */
  floor: string;
  /** pattern line colour */
  line: string;
  border: string;
  /** nebula tint behind the arena */
  glow: string;
  accent: string;
  pattern: number;
}

/** One floor design per boss: 20 bosses, 20 arenas, no two alike. */
export const BOSS_ARENAS: readonly ArenaDesign[] = [
  { name: 'LATTICE SANCTUM', floor: '#100a22', line: '#ff5ca8', border: '#ff7ab8', glow: 'rgba(150,40,110,.55)', accent: '#ff8cc4', pattern: 0 },
  { name: 'SHARD GALLERY', floor: '#06141c', line: '#38e8ff', border: '#7df9ff', glow: 'rgba(20,110,150,.55)', accent: '#9afcff', pattern: 1 },
  { name: 'STORM CRUCIBLE', floor: '#0b1024', line: '#6f8cff', border: '#9db2ff', glow: 'rgba(40,60,170,.55)', accent: '#b9c8ff', pattern: 2 },
  { name: 'DAWN CRUCIFORM', floor: '#1c1006', line: '#ffb347', border: '#ffd08a', glow: 'rgba(160,90,20,.5)', accent: '#ffd89a', pattern: 6 },
  { name: 'MOONBLADE COURT', floor: '#0d0a20', line: '#b57bff', border: '#d0a8ff', glow: 'rgba(90,50,170,.55)', accent: '#dcc0ff', pattern: 8 },
  { name: 'FURNACE CAGE', floor: '#1e0a08', line: '#ff6a3d', border: '#ff9a73', glow: 'rgba(160,50,20,.55)', accent: '#ffb092', pattern: 17 },
  { name: 'FEATHERFALL SPIRE', floor: '#07161a', line: '#7ef0ff', border: '#b4f7ff', glow: 'rgba(20,120,130,.5)', accent: '#c8fbff', pattern: 10 },
  { name: 'TIDAL LOCK', floor: '#04121c', line: '#3fd6a0', border: '#7ff0c8', glow: 'rgba(10,110,90,.5)', accent: '#a5f7dc', pattern: 5 },
  { name: 'MIRROR VAULT', floor: '#0c0e1e', line: '#9ec5ff', border: '#cfe3ff', glow: 'rgba(60,90,170,.5)', accent: '#e3eeff', pattern: 11 },
  { name: 'INWARD CHOIR', floor: '#150618', line: '#e8407a', border: '#ff7aa8', glow: 'rgba(130,20,70,.55)', accent: '#ffa3c4', pattern: 7 },
  { name: 'PRISM NAVE', floor: '#14081c', line: '#ff5ca8', border: '#ffd0e6', glow: 'rgba(140,40,120,.55)', accent: '#ffd9ec', pattern: 3 },
  { name: 'TETHER DEPTHS', floor: '#04101c', line: '#45e6ff', border: '#8ff0ff', glow: 'rgba(10,90,150,.55)', accent: '#aef5ff', pattern: 13 },
  { name: 'CINDER BASIN', floor: '#1c0c06', line: '#ff7b3d', border: '#ffb38a', glow: 'rgba(170,60,20,.55)', accent: '#ffc7a8', pattern: 15 },
  { name: 'UMBRAL STAIR', floor: '#0a0616', line: '#cf6eff', border: '#e5b0ff', glow: 'rgba(80,30,150,.55)', accent: '#edd0ff', pattern: 14 },
  { name: 'CLOCKWORK HOLLOW', floor: '#061a16', line: '#4ff5c3', border: '#9afbe0', glow: 'rgba(10,120,100,.5)', accent: '#b8fff0', pattern: 12 },
  { name: 'SUNFALL TERRACE', floor: '#1c1404', line: '#ffc447', border: '#ffe19a', glow: 'rgba(170,110,20,.5)', accent: '#ffeab8', pattern: 4 },
  { name: 'UNDERTOW WELL', floor: '#040a1c', line: '#6b9eff', border: '#a9c6ff', glow: 'rgba(20,50,150,.55)', accent: '#c5daff', pattern: 9 },
  { name: 'CONSTELLATION DOME', floor: '#1a0612', line: '#ff548e', border: '#ff9bbd', glow: 'rgba(150,20,70,.55)', accent: '#ffbcd3', pattern: 16 },
  { name: 'RAILGUN CAUSEWAY', floor: '#0a0e18', line: '#b8dcff', border: '#e6f3ff', glow: 'rgba(60,90,150,.55)', accent: '#f0f8ff', pattern: 18 },
  { name: 'ECLIPSE THRONE', floor: '#12061a', line: '#ffd86b', border: '#fff0b8', glow: 'rgba(150,40,80,.6)', accent: '#fff4cc', pattern: 19 },
  { name: 'RIFT SANCTUM', floor: '#0a1222', line: '#60a5fa', border: '#93c5fd', glow: 'rgba(40,80,160,.55)', accent: '#bfdbfe', pattern: 0 },
  { name: 'QUANTUM GALLERY', floor: '#120a22', line: '#c084fc', border: '#d8b4fe', glow: 'rgba(90,40,160,.55)', accent: '#e9d5ff', pattern: 1 },
  { name: 'IRON CRUCIBLE', floor: '#12121a', line: '#cbd5e1', border: '#e2e8f0', glow: 'rgba(80,80,100,.55)', accent: '#f1f5f9', pattern: 2 },
  { name: 'VOID CRUCIFORM', floor: '#0a0a18', line: '#818cf8', border: '#a5b4fc', glow: 'rgba(60,60,150,.55)', accent: '#c7d2fe', pattern: 6 },
  { name: 'STORM COURT', floor: '#0a1422', line: '#38bdf8', border: '#7dd3fc', glow: 'rgba(20,100,160,.55)', accent: '#bae6fd', pattern: 8 },
  { name: 'FROST CAGE', floor: '#0a1220', line: '#93c5fd', border: '#bfdbfe', glow: 'rgba(40,80,160,.55)', accent: '#dbeafe', pattern: 17 },
  { name: 'BLOOD SPIRE', floor: '#1a0a12', line: '#f87171', border: '#fca5a5', glow: 'rgba(150,40,60,.55)', accent: '#fecaca', pattern: 10 },
  { name: 'CRYSTAL LOCK', floor: '#0a1a18', line: '#34d399', border: '#6ee7b7', glow: 'rgba(20,120,100,.55)', accent: '#a7f3d0', pattern: 5 },
  { name: 'SHADOW VAULT', floor: '#0e0a1e', line: '#a78bfa', border: '#c4b5fd', glow: 'rgba(80,40,150,.55)', accent: '#ddd6fe', pattern: 11 },
  { name: 'ABYSS CHOIR', floor: '#140614', line: '#ffe49e', border: '#fef08a', glow: 'rgba(140,100,20,.55)', accent: '#fef9c3', pattern: 7 },
  { name: 'NEBULA NAVE', floor: '#0e081c', line: '#60a5fa', border: '#93c5fd', glow: 'rgba(40,60,160,.55)', accent: '#bfdbfe', pattern: 3 },
  { name: 'CHRONOS DEPTHS', floor: '#0a0a1c', line: '#c084fc', border: '#d8b4fe', glow: 'rgba(80,40,150,.55)', accent: '#e9d5ff', pattern: 13 },
  { name: 'MAGMA BASIN', floor: '#1c0c0a', line: '#f87171', border: '#fca5a5', glow: 'rgba(160,50,30,.55)', accent: '#fecaca', pattern: 15 },
  { name: 'UMBRAL STAIR II', floor: '#0a0618', line: '#a78bfa', border: '#c4b5fd', glow: 'rgba(70,30,140,.55)', accent: '#ddd6fe', pattern: 14 },
  { name: 'CLOCKWORK HOLLOW II', floor: '#061a16', line: '#34d399', border: '#6ee7b7', glow: 'rgba(10,120,100,.55)', accent: '#a7f3d0', pattern: 12 },
  { name: 'SUNFALL TERRACE II', floor: '#1c1406', line: '#fbbf24', border: '#fde68a', glow: 'rgba(170,110,20,.55)', accent: '#fef3c7', pattern: 4 },
  { name: 'UNDERTOW WELL II', floor: '#040a1c', line: '#60a5fa', border: '#93c5fd', glow: 'rgba(20,50,150,.55)', accent: '#bfdbfe', pattern: 9 },
  { name: 'CONSTELLATION DOME II', floor: '#1a0614', line: '#f87171', border: '#fca5a5', glow: 'rgba(150,20,70,.55)', accent: '#fecaca', pattern: 16 },
  { name: 'RAILGUN CAUSEWAY II', floor: '#0a0e1a', line: '#c084fc', border: '#d8b4fe', glow: 'rgba(60,90,150,.55)', accent: '#e9d5ff', pattern: 18 },
  { name: 'OMEGA THRONE II', floor: '#12061a', line: '#ffe49e', border: '#fef08a', glow: 'rgba(150,40,80,.6)', accent: '#fef9c3', pattern: 19 },
];

function poly(ctx: CanvasRenderingContext2D, pts: number[]): void {
  ctx.beginPath();
  ctx.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
}

function starPath(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, inner: number, points: number): void {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const a = (i * Math.PI) / points - Math.PI / 2;
    const rr = i % 2 === 0 ? r : r * inner;
    const px = x + Math.cos(a) * rr;
    const py = y + Math.sin(a) * rr;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

/** Draws the floor art for a boss arena. */
export function drawArenaDesign(ctx: CanvasRenderingContext2D, d: ArenaDesign, w: number, h: number, t: number): void {
  const cx = w / 2;
  const cy = h / 2;
  const R = Math.hypot(w, h) / 2;
  ctx.save();
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = d.line;
  ctx.globalAlpha = 0.42;
  switch (d.pattern) {
    case 0: // triangle lattice
      for (let y = 0, row = 0; y < h + 90; y += 90, row++) {
        for (let x = (row % 2) * 60; x < w + 120; x += 120) {
          poly(ctx, [x, y, x + 120, y, x + 60, y + 90]);
          ctx.closePath();
          ctx.stroke();
        }
      }
      break;
    case 1: // concentric rings
      for (let r = 80; r < R; r += 80) {
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, TAU);
        ctx.stroke();
      }
      break;
    case 2: // rays
      for (let a = 0; a < TAU; a += TAU / 24) {
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * 70, cy + Math.sin(a) * 70);
        ctx.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
        ctx.stroke();
      }
      break;
    case 3: // diamonds
      for (let y = -60; y < h + 60; y += 120) {
        for (let x = -60; x < w + 60; x += 120) {
          poly(ctx, [x, y - 60, x + 60, y, x, y + 60, x - 60, y]);
          ctx.closePath();
          ctx.stroke();
        }
      }
      break;
    case 4: // hexagons
      for (let y = 0, row = 0; y < h + 80; y += 104, row++) {
        for (let x = (row % 2) * 60; x < w + 120; x += 120) {
          poly(ctx, [x + 30, y, x + 90, y, x + 120, y + 52, x + 90, y + 104, x + 30, y + 104, x, y + 52]);
          ctx.closePath();
          ctx.stroke();
        }
      }
      break;
    case 5: // waves
      for (let y = 40; y < h; y += 60) {
        ctx.beginPath();
        for (let x = 0; x <= w; x += 12) {
          const yy = y + Math.sin(x / 40 + t * 0.6 + y) * 10;
          if (x === 0) ctx.moveTo(x, yy);
          else ctx.lineTo(x, yy);
        }
        ctx.stroke();
      }
      break;
    case 6: // cross bands
      for (let i = -3; i <= 3; i++) {
        ctx.strokeRect(cx + i * 70 - 22, 0, 44, h);
        ctx.strokeRect(0, cy + i * 70 - 22, w, 44);
      }
      break;
    case 7: // spiral
      ctx.beginPath();
      for (let a = 0; a < TAU * 7; a += 0.12) {
        const r = 14 * a;
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r;
        if (a === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      break;
    case 8: // chevrons
      for (let y = 0; y < h + 60; y += 60) {
        for (let x = 0; x < w + 60; x += 90) {
          poly(ctx, [x, y + 40, x + 45, y, x + 90, y + 40]);
          ctx.stroke();
        }
      }
      break;
    case 9: // dots
      ctx.fillStyle = d.line;
      for (let y = 40; y < h; y += 70) {
        for (let x = 40; x < w; x += 70) {
          ctx.beginPath();
          ctx.arc(x, y, 2.4, 0, TAU);
          ctx.fill();
        }
      }
      break;
    case 10: // zigzag
      for (let y = 30; y < h; y += 70) {
        ctx.beginPath();
        for (let x = 0; x <= w; x += 40) {
          const yy = y + ((x / 40) % 2 ? 18 : -18);
          if (x === 0) ctx.moveTo(x, yy);
          else ctx.lineTo(x, yy);
        }
        ctx.stroke();
      }
      break;
    case 11: // orbits
      for (let i = 0; i < 4; i++) {
        ctx.beginPath();
        ctx.ellipse(cx, cy, R * 0.8, R * (0.2 + i * 0.12), (i * Math.PI) / 4 + t * 0.05, 0, TAU);
        ctx.stroke();
      }
      break;
    case 12: // clock ticks
      for (let x = 20; x < w; x += 28) {
        poly(ctx, [x, 8, x, 22]);
        ctx.stroke();
        poly(ctx, [x, h - 8, x, h - 22]);
        ctx.stroke();
      }
      for (let y = 20; y < h; y += 28) {
        poly(ctx, [8, y, 22, y]);
        ctx.stroke();
        poly(ctx, [w - 8, y, w - 22, y]);
        ctx.stroke();
      }
      break;
    case 13: // weave
      for (let y = 20; y < h; y += 50) {
        for (const ph of [0, Math.PI]) {
          ctx.beginPath();
          for (let x = 0; x <= w; x += 14) {
            const yy = y + Math.sin(x / 55 + ph) * 16;
            if (x === 0) ctx.moveTo(x, yy);
            else ctx.lineTo(x, yy);
          }
          ctx.stroke();
        }
      }
      break;
    case 14: // bars
      for (let x = 30; x < w; x += 64) {
        poly(ctx, [x, 20, x, h - 20]);
        ctx.stroke();
      }
      break;
    case 15: // corner arcs
      for (const [ox, oy] of [[0, 0], [w, 0], [0, h], [w, h]]) {
        for (let r = 90; r < R; r += 90) {
          ctx.beginPath();
          ctx.arc(ox, oy, r, 0, TAU);
          ctx.stroke();
        }
      }
      break;
    case 16: // stars
      for (let y = 70; y < h; y += 140) {
        for (let x = 70; x < w; x += 140) {
          starPath(ctx, x, y, 34, 0.4, 8);
          ctx.stroke();
        }
      }
      break;
    case 17: // nested frames
      for (let i = 1; i < 9; i++) {
        const k = i / 9;
        ctx.strokeRect((w * k) / 2, (h * k) / 2, w * (1 - k), h * (1 - k));
      }
      break;
    case 18: // fans
      for (let a = -1.2; a <= 1.2; a += 0.2) {
        poly(ctx, [0, cy, Math.cos(a) * R * 1.6, cy + Math.sin(a) * R * 1.6]);
        ctx.stroke();
        poly(ctx, [w, cy, w - Math.cos(a) * R * 1.6, cy + Math.sin(a) * R * 1.6]);
        ctx.stroke();
      }
      break;
    default: // eclipse
      for (const ox of [-90, 90]) {
        for (let r = 60; r < R; r += 70) {
          ctx.beginPath();
          ctx.arc(cx + ox, cy, r, 0, TAU);
          ctx.stroke();
        }
      }
  }
  ctx.restore();
}
