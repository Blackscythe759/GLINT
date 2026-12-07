// Visual + runtime check of the built game in headless Chromium.
// The companion to scripts/smoke.ts: that one runs the game loop without a
// browser, this one loads the real build and looks at it.
//
//   npm run build && npx playwright install chromium && node scripts/shots.mjs
//   (on Linux, also once: sudo npx playwright install-deps chromium)
//
// Writes screenshots to ./shots and exits non-zero on any runtime error.

import fs from 'node:fs';
import { chromium } from 'playwright';
import { preview } from 'vite';

const OUT = 'shots';
fs.mkdirSync(OUT, { recursive: true });

const server = await preview({ preview: { port: 4173, strictPort: true }, logLevel: 'silent' });
const BASE = 'http://localhost:4173/?debug';
const errors = [];

const browser = await chromium.launch();

function watch(page, tag) {
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`[${tag}] console: ${m.text()}`);
  });
  page.on('pageerror', (e) => errors.push(`[${tag}] pageerror: ${e.message}`));
}

/** In-page keyboard bot: same brain as the headless smoke test. */
function installKeyBot() {
  const held = new Set();
  let lastDash = 0;
  window.__bot = setInterval(() => {
    const g = window.__glint;
    if (!g || g.screen !== 'playing') return;
    const w = g.world;
    const p = w.player;
    let tx = w.w / 2;
    let ty = w.h / 2;
    let best = 1e9;
    for (const m of w.motes) {
      const d = Math.hypot(m.x - p.x, m.y - p.y);
      if (d < best) {
        best = d;
        tx = m.x;
        ty = m.y;
      }
    }
    let dx = tx - p.x;
    let dy = ty - p.y;
    let ed = 1e9;
    let ex = 0;
    let ey = 0;
    for (const e of w.enemies) {
      const ax = p.x - e.x;
      const ay = p.y - e.y;
      const d = Math.hypot(ax, ay) || 1;
      if (d < 130) {
        const f = ((130 - d) / 130) * 260;
        dx += (ax / d) * f;
        dy += (ay / d) * f;
      }
      const dd = Math.hypot(e.x - p.x, e.y - p.y);
      if (dd < ed) {
        ed = dd;
        ex = e.x - p.x;
        ey = e.y - p.y;
      }
    }
    const want = new Set();
    const dash = ed < 150 && p.charges >= 1 && p.dashT <= 0 && performance.now() - lastDash > 500;
    if (dash) {
      if (ex > 4) want.add('KeyD');
      else if (ex < -4) want.add('KeyA');
      if (ey > 4) want.add('KeyS');
      else if (ey < -4) want.add('KeyW');
    } else {
      if (dx > 12) want.add('KeyD');
      else if (dx < -12) want.add('KeyA');
      if (dy > 12) want.add('KeyS');
      else if (dy < -12) want.add('KeyW');
    }
    for (const k of [...held])
      if (!want.has(k)) {
        window.dispatchEvent(new KeyboardEvent('keyup', { code: k }));
        held.delete(k);
      }
    for (const k of want)
      if (!held.has(k)) {
        window.dispatchEvent(new KeyboardEvent('keydown', { code: k }));
        held.add(k);
      }
    if (dash) {
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }));
      lastDash = performance.now();
    }
  }, 30);
}

const state = (page) =>
  page.evaluate(() => {
    const g = window.__glint;
    return {
      screen: g.screen,
      score: g.world.score,
      wave: g.wave,
      kills: g.world.kills,
      mult: g.world.mult,
      enemies: g.world.enemies.length,
      hp: g.world.player.hp,
    };
  });

/** Frames per second over `ms` milliseconds. */
const measureFps = (page, ms) =>
  page.evaluate(
    (duration) =>
      new Promise((res) => {
        let n = 0;
        const t0 = performance.now();
        const tick = () => {
          n++;
          if (performance.now() - t0 < duration) requestAnimationFrame(tick);
          else res((n * 1000) / (performance.now() - t0));
        };
        requestAnimationFrame(tick);
      }),
    ms,
  );

// ------------------------------------------------------------------ desktop
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  watch(page, 'desktop');
  await page.addInitScript(() => {
    // keep a handle on the AudioContext so we can confirm the synth actually runs
    const AC = window.AudioContext;
    window.__ac = [];
    window.AudioContext = class extends AC {
      constructor(...a) {
        super(...a);
        window.__ac.push(this);
      }
    };
  });
  await page.goto(BASE);
  await page.waitForTimeout(1800);
  // first visit: the how-to-play guide opens on top of the title
  await page.screenshot({ path: `${OUT}/d-howto.png` });
  await page.click('button:has-text("GOT IT")');
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/d-title.png` });
  console.log('font loaded:', await page.evaluate(() => document.fonts.check('700 16px Oxanium')));

  await page.keyboard.press('Space');
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${OUT}/d-early.png` });
  await page.evaluate(installKeyBot);

  await page.waitForFunction(() => window.__glint.fx.sparks.length > 50, null, { timeout: 20000 });
  await page.screenshot({ path: `${OUT}/d-action.png` });
  console.log('action:', await state(page));

  console.log(`fps (software renderer): ${(await measureFps(page, 3000)).toFixed(1)}`);
  console.log(
    'audio:',
    await page.evaluate(() => {
      const ac = window.__ac[0];
      return ac ? { state: ac.state, sampleRate: ac.sampleRate, t: +ac.currentTime.toFixed(2) } : 'no AudioContext';
    }),
  );

  await page.keyboard.press('KeyP');
  await page.waitForTimeout(350);
  await page.screenshot({ path: `${OUT}/d-paused.png` });
  console.log('paused:', (await state(page)).screen);
  await page.keyboard.press('KeyP');

  // Wait for bot to finish discrete Floor 1 -> stops on Floor Clear screen!
  await page.evaluate(() => {
    window.__glint.world.player.invuln = 30;
  });
  await page.waitForFunction(() => window.__glint.screen === 'floorclear', null, { timeout: 45000 });
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/d-floorclear.png` });
  console.log('floorclear:', await state(page));

  // Open Armory & Skills right from the Floor Clear screen!
  await page.click('button:has-text("UPGRADE ARROW")');
  await page.waitForTimeout(300);
  await page.click('.upg-btn.afford');
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${OUT}/d-armory-arrow.png` });

  // Switch to SKILLS tab, unlock & equip a skill, and screenshot!
  await page.click('button[role="tab"]:has-text("SKILLS")');
  await page.waitForTimeout(250);
  const unlockBtn = await page.$('.skill-card .upg-btn.afford');
  if (unlockBtn) await unlockBtn.click();
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${OUT}/d-armory-skills.png` });

  // Switch to ACHIEVEMENTS tab and screenshot!
  await page.click('button[role="tab"]:has-text("ACHIEVEMENTS")');
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${OUT}/d-armory-ach.png` });

  // Launch Floor 2 directly from Armory primary CTA!
  await page.click('.armory-foot .btn.primary');
  await page.waitForTimeout(700);
  console.log('after Next Floor:', await state(page));

  // quit & rejoin: progress must survive a reload
  const readProfile = () =>
    page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('glint.profile.v1') || '{}');
      return { shards: s.shards, unlocked: s.unlockedFloor, edge: (s.arrow || {}).edge, achievements: (s.achievements || []).length };
    });
  const beforeReload = await readProfile();
  await page.reload();
  await page.waitForTimeout(1500);
  const afterReload = await readProfile();
  const guideShown = (await page.locator('button:has-text("GOT IT")').count()) > 0;
  console.log('progress across reload:', beforeReload, '->', afterReload, '| guide shown again:', guideShown);
  await page.screenshot({ path: `${OUT}/d-reloaded.png` });

  // Stop bot on a tougher floor to capture Game Over screen
  await page.evaluate(() => {
    clearInterval(window.__bot);
    window.__glint.startGame(8);
  });
  await page.waitForFunction(() => window.__glint.screen === 'gameover', null, { timeout: 90000 });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${OUT}/d-gameover.png` });
  console.log('gameover:', await state(page));

  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  console.log('after Enter:', (await state(page)).screen);
  await ctx.close();
}

// ------------------------------------------------------------------ phone portrait
{
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
  });
  const page = await ctx.newPage();
  watch(page, 'phone');
  await page.goto(BASE);
  await page.waitForTimeout(1800);
  await page.screenshot({ path: `${OUT}/m-title.png` });
  await page.tap('button:has-text("GOT IT")');
  await page.waitForTimeout(400);
  await page.tap('.btn.primary');
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${OUT}/m-early.png` });

  // touch bot through CDP
  const cdp = await ctx.newCDPSession(page);
  let fx = 200;
  let fy = 500;
  let down = false;
  let lastDash = 0;
  const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  for (let i = 0; i < 900; i++) {
    const d = await page.evaluate(() => {
      const g = window.__glint;
      const w = g.world;
      const p = w.player;
      let tx = w.w / 2;
      let ty = w.h / 2;
      let best = 1e9;
      for (const m of w.motes) {
        const dd = Math.hypot(m.x - p.x, m.y - p.y);
        if (dd < best) {
          best = dd;
          tx = m.x;
          ty = m.y;
        }
      }
      let dx = tx - p.x;
      let dy = ty - p.y;
      let ed = 1e9;
      let ex = 0;
      let ey = 0;
      for (const e of w.enemies) {
        const ax = p.x - e.x;
        const ay = p.y - e.y;
        const dd = Math.hypot(ax, ay) || 1;
        if (dd < 130) {
          const f = ((130 - dd) / 130) * 260;
          dx += (ax / dd) * f;
          dy += (ay / dd) * f;
        }
        const d2 = Math.hypot(e.x - p.x, e.y - p.y);
        if (d2 < ed) {
          ed = d2;
          ex = e.x - p.x;
          ey = e.y - p.y;
        }
      }
      return {
        screen: g.screen,
        dx,
        dy,
        ed,
        ex,
        ey,
        dash: ed < 150 && p.charges >= 1 && p.dashT <= 0,
        sparks: g.fx.sparks.length,
      };
    });
    if (d.screen !== 'playing') break;
    const dash = d.dash && Date.now() - lastDash > 500;
    let mx = d.dx;
    let my = d.dy;
    if (dash) {
      // swipe toward the enemy, then tap with a second finger
      mx = d.ex;
      my = d.ey;
    }
    const l = Math.hypot(mx, my) || 1;
    const step = Math.min(7, l / 6);
    const nx = fx + (mx / l) * step;
    const ny = fy + (my / l) * step;
    if (down && (nx < 30 || nx > 360 || ny < 140 || ny > 690)) {
      // finger reached the edge of its comfort zone: lift and re-place, like a person would
      await touch('touchEnd', []);
      down = false;
    }
    fx = Math.max(30, Math.min(360, nx));
    fy = Math.max(140, Math.min(690, ny));
    if (!down) {
      await touch('touchStart', [{ x: fx, y: fy, id: 1 }]);
      down = true;
    } else {
      await touch('touchMove', [{ x: fx, y: fy, id: 1 }]);
    }
    if (dash) {
      await touch('touchStart', [
        { x: fx, y: fy, id: 1 },
        { x: 330, y: 760, id: 2 },
      ]);
      await touch('touchEnd', [{ x: fx, y: fy, id: 1 }]);
      lastDash = Date.now();
    }
    if (i === 60) {
      await page.screenshot({ path: `${OUT}/m-play.png` });
      const size = await page.evaluate(() => {
        const c = document.querySelector('canvas');
        return `${c.width}x${c.height}`;
      });
      console.log(`phone fps (software renderer, ${size} canvas): ${(await measureFps(page, 2000)).toFixed(1)}`);
    }
    if (d.sparks > 90 && !fs.existsSync(`${OUT}/m-action.png`)) {
      await page.screenshot({ path: `${OUT}/m-action.png` });
      console.log('phone action:', await state(page));
    }
    await page.waitForTimeout(28);
  }
  await touch('touchEnd', []);
  console.log('phone:', await state(page));
  await page.waitForFunction(
    () => window.__glint.screen === 'gameover' || window.__glint.screen === 'floorclear',
    null,
    { timeout: 90000 },
  );
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${OUT}/m-gameover.png` });
  await page.tap('.btn.primary');
  await page.waitForTimeout(300);
  console.log('phone after primary CTA:', (await state(page)).screen);
  await ctx.close();
}

// ------------------------------------------------------------------ phone landscape
{
  const ctx = await browser.newContext({
    viewport: { width: 844, height: 390 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const page = await ctx.newPage();
  watch(page, 'landscape');
  await page.goto(BASE);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${OUT}/l-title.png` });
  await page.tap('button:has-text("GOT IT")');
  await page.waitForTimeout(400);
  await page.tap('.btn.primary');
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${OUT}/l-play.png` });
  await page.evaluate(() => window.__glint.startGame(8));
  await page.waitForFunction(() => window.__glint.screen === 'gameover', null, { timeout: 90000 });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${OUT}/l-gameover.png` });
  await ctx.close();
}

// ------------------------------------------------------------------ bosses & Floor 100 victory
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  watch(page, 'bosses');
  await page.goto(BASE);
  await page.waitForTimeout(500);
  // a brand-new profile sees the guide first: dismiss it so the boss shots are unobstructed
  await page.click('button:has-text("GOT IT")');
  await page.waitForTimeout(300);

  // Floor 15 Mini-Boss (Ion Sentinel + orbital crystals)
  await page.evaluate(() => {
    window.__glint.startGame(15);
    window.__glint.beginBossFight();
    window.__glint.world.player.invuln = 99;
  });
  await page.waitForFunction(
    () => window.__glint.world.enemies.some((e) => e.bossKind === 'mini') && window.__glint.world.bullets.length > 0,
    null,
    { timeout: 15000 },
  );
  await page.screenshot({ path: `${OUT}/d-miniboss.png` });

  // Floor 30 Level Boss (Vulcan Rex in Ember Forge sector)
  await page.evaluate(() => {
    window.__glint.startGame(30);
    window.__glint.beginBossFight();
    window.__glint.world.player.invuln = 99;
  });
  await page.waitForFunction(
    () => window.__glint.world.enemies.some((e) => e.bossKind === 'boss') && window.__glint.world.bullets.length >= 6,
    null,
    { timeout: 15000 },
  );
  await page.screenshot({ path: `${OUT}/d-boss.png` });

  // defeat the Floor 30 boss and capture the boss defeat card with lesson
  await page.evaluate(() => {
    const g = window.__glint;
    const b = g.world.enemies.find((e) => e.bossKind === 'boss');
    if (b) {
      // phase 1 is already reached, so dropping HP below 50% does not re-arm the boss
      b.phase = 1;
      b.armor = false;
      b.hp = 1;
      b.hitCd = 0;
      g.world.player.x = b.x - 65;
      g.world.player.y = b.y;
      g.world.player.vx = 200;
      g.world.player.vy = 0;
      g.world.player.angle = 0;
      g.dash();
    }
  });
  // the boss summons minions during its slam; a floor only clears once every foe is down
  await page.waitForFunction(
    () => {
      const g = window.__glint;
      g.world.spawns.length = 0;
      for (const e of g.world.enemies) if (e.bossKind === 'none') e.alive = false;
      return g.screen === 'floorclear';
    },
    null,
    { timeout: 15000 },
  );
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${OUT}/d-bossclear.png` });

  // Floor 100 Final Boss (Omega Eclipse enraged) -> Victory
  await page.evaluate(() => {
    window.__glint.startGame(100);
    window.__glint.beginBossFight();
    window.__glint.world.player.invuln = 99;
  });
  await page.waitForFunction(
    () => window.__glint.world.enemies.some((e) => e.bossKind === 'boss'),
    null,
    { timeout: 15000 },
  );
  await page.evaluate(() => {
    const b = window.__glint.world.enemies.find((e) => e.bossKind === 'boss');
    if (b) b.hp = Math.ceil(b.maxHp * 0.45);
  });
  await page.waitForTimeout(1600);
  await page.screenshot({ path: `${OUT}/d-finalboss.png` });

  // Defeat Floor 100 Final Boss and capture Victory screen
  await page.evaluate(() => {
    const g = window.__glint;
    const b = g.world.enemies.find((e) => e.bossKind === 'boss');
    if (b) {
      b.phase = 3;
      b.armor = false;
      b.hitCd = 0;
      b.hp = 1;
      g.world.player.x = b.x - 65;
      g.world.player.y = b.y;
      g.world.player.vx = 200;
      g.world.player.vy = 0;
      g.world.player.angle = 0;
      g.dash();
    }
  });
  await page.waitForFunction(() => window.__glint.screen === 'gameover', null, { timeout: 15000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${OUT}/d-victory.png` });

  // Back to Title Screen with unlocked floors (1..100), step back to Floor 90 boss stage
  await page.evaluate(() => window.__glint.toTitle());
  await page.waitForTimeout(300);

  await page.waitForTimeout(250);
  await page.screenshot({ path: `${OUT}/d-checkpoints.png` });
  await ctx.close();
}

await browser.close();
await new Promise((r) => server.httpServer.close(r));

if (errors.length) {
  console.log(`\n${errors.length} RUNTIME ERROR(S):`);
  for (const e of errors.slice(0, 20)) console.log(' -', e);
  process.exit(1);
}
console.log('\nno runtime errors; screenshots in ./shots');
