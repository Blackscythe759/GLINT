// Minimal DOM/canvas adapter for deterministic game-logic tests, not a rendering benchmark.
export async function makeHarness() {
  class Target {
    listeners = new Map<string, Set<(e: any) => void>>();
    addEventListener(name: string, fn: (e: any) => void) {
      if (!this.listeners.has(name)) this.listeners.set(name, new Set());
      this.listeners.get(name)!.add(fn);
    }
    removeEventListener(name: string, fn: (e: any) => void) { this.listeners.get(name)?.delete(fn); }
    emit(name: string, e: any) { this.listeners.get(name)?.forEach((fn) => fn(e)); }
  }
  const context = new Proxy({
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    measureText: (text: string) => ({ width: text.length * 7 }),
  } as any, { get: (t, k) => k in t ? t[k] : () => undefined });
  const canvas = Object.assign(new Target(), {
    width: 1280, height: 720, getContext: () => context, setPointerCapture() {},
  });
  const win = Object.assign(new Target(), { innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1 });
  const doc = Object.assign(new Target(), { hidden: false, createElement: () => ({ width: 0, height: 0, getContext: () => context }) });
  let now = 1000;
  let callback: (now: number) => void = () => {};
  const data = new Map<string, string>();
  Object.assign(globalThis, {
    window: win, document: doc, performance: { now: () => now },
    localStorage: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v), removeItem: (k: string) => data.delete(k) },
    requestAnimationFrame: (fn: (now: number) => void) => { callback = fn; return 1; },
    cancelAnimationFrame() {},
  });
  let seed = 74651;
  const random = Math.random;
  Math.random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const { Game } = await import('../src/game/game');
  const { AudioEngine } = await import('../src/game/audio');
  const { Hud } = await import('../src/game/hud');
  const audio = new AudioEngine();
  const game = new Game(canvas as unknown as HTMLCanvasElement, audio, new Hud(), true);
  game.start();
  return {
    game, audio, win, data,
    frame(n = 1) { for (let i = 0; i < n; i++) { now += 1000 / 60; callback(now); } },
    close() { game.destroy(); audio.stopMusic(); Math.random = random; },
  };
}