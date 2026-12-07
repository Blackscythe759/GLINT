// Diagnose a floor that will not clear.
//   npx tsx scripts/_stuck.ts 72 90
import { makeHarness } from './harness';
import * as store from '../src/game/storage';

const floor = Number(process.argv[2] ?? 72);
const seconds = Number(process.argv[3] ?? 60);
const h = await makeHarness();
const { game, win } = h;
{
  const p = store.loadProfile();
  for (const k of Object.keys(p.arrow) as (keyof typeof p.arrow)[]) p.arrow[k] = 8;
  store.saveProfile(p);
}
game.syncProfile();

const held = new Set<string>();
const key = (type: 'keydown' | 'keyup', code: string) =>
  win.emit(type, { code, repeat: false, target: { tagName: 'BODY' }, preventDefault() {} });
const steer = (want: Set<string>) => {
  for (const k of [...held]) if (!want.has(k)) { key('keyup', k); held.delete(k); }
  for (const k of want) if (!held.has(k)) { key('keydown', k); held.add(k); }
};

game.startGame(floor);
if (game.screen === 'briefing') game.beginBossFight();
const w = game.world;
let dashCd = 0;
for (let i = 0; i < seconds * 60 && game.screen === 'playing'; i++) {
  const p = w.player;
  p.hp = p.maxHp;
  p.invuln = Math.max(p.invuln, 0.05);
  let best = 1e9;
  let tx = w.w / 2;
  let ty = w.h / 2;
  for (const m of w.motes) {
    const d = Math.hypot(m.x - p.x, m.y - p.y);
    if (d < best) { best = d; tx = m.x; ty = m.y; }
  }
  let ex = 0, ey = 0, ed = 1e9;
  for (const e of w.enemies) {
    if (!e.alive) continue;
    const d = Math.hypot(e.x - p.x, e.y - p.y);
    if (d < ed) { ed = d; ex = e.x - p.x; ey = e.y - p.y; }
  }
  if (best > 900) { tx = p.x + ex; ty = p.y + ey; }
  const dx = tx - p.x, dy = ty - p.y;
  const want = new Set<string>();
  dashCd -= 1000 / 60;
  const dash = ed < 200 && dashCd <= 0;
  const ux = dash ? ex : dx;
  const uy = dash ? ey : dy;
  if (ux > 12) want.add('KeyD'); else if (ux < -12) want.add('KeyA');
  if (uy > 12) want.add('KeyS'); else if (uy < -12) want.add('KeyW');
  steer(want);
  if (dash) { key('keydown', 'Space'); key('keyup', 'Space'); dashCd = 420; }
  h.frame();
  if (i % 300 === 0) {
    console.log(`t=${(i / 60).toFixed(0)}s kills=${w.kills} enemies=${w.enemies.length} spawns=${w.spawns.length} queue=${(game as any).packQueue.length}`);
    for (const e of w.enemies) {
      console.log(`   ${e.name} type=${e.type} hp=${e.hp.toFixed(2)}/${e.maxHp.toFixed(1)} state=${e.state} phased=${e.phased} armor=${e.armor} pos=${e.x.toFixed(0)},${e.y.toFixed(0)} shootT=${e.shootT.toFixed(2)} player=${w.player.x.toFixed(0)},${w.player.y.toFixed(0)}`);
    }
  }
}
steer(new Set());
console.log('final screen', game.screen, 'wave', game.wave, 'kills', w.kills, 'left', w.enemies.length, 'spawns', w.spawns.length);
console.log('remaining types:', [...new Set(w.enemies.map((e) => e.name))].join(', '));
h.close();
process.exit(0);
