import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { preview } from 'vite';

const server = await preview({ preview: { port: 4180, strictPort: true }, logLevel: 'silent' });
let browser;
try {
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.goto('http://localhost:4180/?debug');
  await page.evaluate(() => {
    localStorage.setItem('glint.settings.v1', JSON.stringify({ onboarded: true, name: 'TEST', named: true }));
  });
  await page.reload();
  await page.evaluate(() => {
    const game = window.__glint;
    game.startGame(79);
    game.world.player.invuln = 100;
  });
  await page.waitForTimeout(600);
  await page.evaluate(() => {
    const game = window.__glint;
    for (let i = 0; i < 28; i++) {
      const a = i * Math.PI * 2 / 28;
      const r = 95 + (i % 4) * 30;
      game.world.spawns.push({ type: i % 5, x: game.world.player.x + Math.cos(a) * r,
        y: game.world.player.y + Math.sin(a) * r, t: 0, dur: 0, floor: 79 });
    }
  });
  await page.waitForTimeout(250);
  const count = await page.evaluate(() => window.__glint.world.enemies.length);
  assert.ok(count >= 20, `expected a crowded arena, found ${count} enemies`);
  await page.screenshot({ path: '/tmp/glint-crowd.png' });
  console.log(`PASS: crowded floor rendered with ${count} enemies`);
} finally {
  await browser?.close();
  await server.httpServer.close();
}
