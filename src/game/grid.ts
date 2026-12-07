import { COL } from './config';

/**
 * A spring-mass lattice behind the arena. Explosions, dashes and pickups
 * shove it around; it rings back to rest on its own.
 */
export class Grid {
  spacing = 52;
  cols = 0;
  rows = 0;
  ox = 0;
  oy = 0;
  private dx = new Float32Array(0);
  private dy = new Float32Array(0);
  private vx = new Float32Array(0);
  private vy = new Float32Array(0);
  private mag = new Float32Array(0);
  private maxMag = 0;

  /** Cover the arena (w x h) plus `margin` cells on every side. */
  resize(w: number, h: number, margin: number): void {
    const s = this.spacing;
    this.ox = -Math.ceil(margin) * s;
    this.oy = -Math.ceil(margin) * s;
    this.cols = Math.ceil((w - this.ox * 2) / s) + 1;
    this.rows = Math.ceil((h - this.oy * 2) / s) + 1;
    const n = this.cols * this.rows;
    this.dx = new Float32Array(n);
    this.dy = new Float32Array(n);
    this.vx = new Float32Array(n);
    this.vy = new Float32Array(n);
    this.mag = new Float32Array(n);
    this.maxMag = 0;
  }

  /** Shove lattice points away from (x, y). */
  impulse(x: number, y: number, radius: number, strength: number): void {
    const { cols, rows, spacing: s, ox, oy, vx, vy } = this;
    const r2 = radius * radius;
    for (let j = 0; j < rows; j++) {
      const ddy = oy + j * s - y;
      if (ddy > radius || ddy < -radius) continue;
      for (let i = 0; i < cols; i++) {
        const ddx = ox + i * s - x;
        const d2 = ddx * ddx + ddy * ddy;
        if (d2 > r2 || d2 < 0.01) continue;
        const d = Math.sqrt(d2);
        const f = (strength * (1 - d / radius)) / d;
        const k = j * cols + i;
        vx[k] += ddx * f;
        vy[k] += ddy * f;
      }
    }
  }

  update(dt: number): void {
    if (dt <= 0 || this.cols === 0) return;
    const { dx, dy, vx, vy, mag } = this;
    const n = dx.length;
    const steps = dt > 0.022 ? 2 : 1;
    const h = dt / steps;
    const K = 34;
    const C = 5.5;
    for (let s = 0; s < steps; s++) {
      for (let k = 0; k < n; k++) {
        vx[k] += (-K * dx[k] - C * vx[k]) * h;
        vy[k] += (-K * dy[k] - C * vy[k]) * h;
        dx[k] += vx[k] * h;
        dy[k] += vy[k] * h;
      }
    }
    let max = 0;
    for (let k = 0; k < n; k++) {
      let ax = dx[k];
      let ay = dy[k];
      if (ax > 34) ax = dx[k] = 34;
      else if (ax < -34) ax = dx[k] = -34;
      if (ay > 34) ay = dy[k] = 34;
      else if (ay < -34) ay = dy[k] = -34;
      const m = Math.sqrt(ax * ax + ay * ay);
      mag[k] = m;
      if (m > max) max = m;
    }
    this.maxMag = max;
  }

  draw(ctx: CanvasRenderingContext2D, lineWidth: number): void {
    const { cols, rows, dx, dy, mag, spacing: s, ox, oy } = this;
    if (cols === 0) return;
    ctx.lineWidth = lineWidth;
    ctx.strokeStyle = COL.grid;
    ctx.beginPath();
    for (let j = 0; j < rows; j++) {
      const y = oy + j * s;
      for (let i = 0; i < cols; i++) {
        const k = j * cols + i;
        const x = ox + i * s + dx[k];
        if (i === 0) ctx.moveTo(x, y + dy[k]);
        else ctx.lineTo(x, y + dy[k]);
      }
    }
    ctx.stroke();

    if (this.maxMag < 2.5) return;
    // displaced segments glow: two brightness buckets, one stroke each
    for (let pass = 0; pass < 2; pass++) {
      const lo = pass === 0 ? 2.5 : 9;
      const hi = pass === 0 ? 9 : Infinity;
      let found = false;
      ctx.beginPath();
      for (let j = 0; j < rows; j++) {
        const y = oy + j * s;
        for (let i = 0; i < cols; i++) {
          const k = j * cols + i;
          const m = mag[k];
          const x = ox + i * s + dx[k];
          const yy = y + dy[k];
          if (i < cols - 1) {
            const m2 = mag[k + 1];
            const mm = m > m2 ? m : m2;
            if (mm >= lo && mm < hi) {
              ctx.moveTo(x, yy);
              ctx.lineTo(x + s + dx[k + 1], yy + dy[k + 1]);
              found = true;
            }
          }
          if (j < rows - 1) {
            const m2 = mag[k + cols];
            const mm = m > m2 ? m : m2;
            if (mm >= lo && mm < hi) {
              ctx.moveTo(x, yy);
              ctx.lineTo(x + dx[k + cols], yy + s + dy[k + cols]);
              found = true;
            }
          }
        }
      }
      if (found) {
        ctx.strokeStyle = pass === 0 ? COL.gridMid : COL.gridHot;
        ctx.stroke();
      }
    }
  }
}
