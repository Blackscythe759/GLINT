// npm run build && node scripts/encounter-browser.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';
import { preview } from 'vite';

const output = 'artifacts/encounters';
fs.mkdirSync(output, { recursive: true });
const server = await preview({ preview: { port: 4178, strictPort: true }, logLevel: 'silent' });
let browser;
const errors = [];
const url = 'http://localhost:4178/?debug';
const watch = (page) => page.on('pageerror', (e) => errors.push(e.message));
const profile = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('glint.profile.v1') || '{}'));

try {
  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await context.newPage(); watch(page);
  await page.goto(url);
  await page.getByRole('button', { name: /GOT IT/ }).click();
  // Existing player save, not a fresh reset; only floors 1-9 are complete.
  await page.evaluate(() => {
    localStorage.setItem('glint.profile.v1', JSON.stringify({ shards: 500, totalShardsEarned: 500,
      unlockedFloor: 10, clearedFloors: [1, 2, 3, 4, 5, 6, 7, 8, 9], arrow: { edge: 2, hull: 1 },
      skills: { nova: 1 }, equippedActive: 'nova', equippedPassives: [], achievements: ['first_clear'], stats: {} }));
    const settings = JSON.parse(localStorage.getItem('glint.settings.v1'));
    localStorage.setItem('glint.settings.v1', JSON.stringify({ ...settings, selectedFloor: 10 }));
  });
  await page.reload();
  await page.getByRole('button', { name: 'PLAY FLOOR 10', exact: true }).click();
  await page.getByRole('heading', { name: 'ARCHON VESPER', exact: true }).waitFor();
  const clock = await page.evaluate(() => window.__glint.world.time);
  await page.waitForTimeout(1200);
  assert.equal(await page.evaluate(() => window.__glint.screen), 'briefing');
  assert.equal(await page.evaluate(() => window.__glint.world.time), clock);
  assert.equal(await page.locator('.briefing-abilities li').count(), 2);
  await page.waitForTimeout(450);
  await page.screenshot({ path: `${output}/01-level-boss-briefing.png` });

  await page.getByRole('button', { name: /REVIEW LOADOUT/ }).click();
  const sealed = page.locator('[data-skill="arc_chain"]');
  await sealed.waitFor();
  assert.match(await sealed.textContent(), /\?\?\?/);
  assert.equal(await sealed.locator('button').count(), 0, 'a hidden skill cannot be bought or equipped');
  assert.match(await page.locator('[data-skill="ult_starfall"]').textContent(), /\?\?\?/);
  assert.equal(await page.locator('.loadout-slot').count(), 4, 'three skill slots and one ultimate slot');
  assert.equal((await profile(page)).arrow.edge, 2);
  await page.getByRole('button', { name: 'RETURN TO BRIEFING' }).click();
  await page.getByRole('button', { name: 'ENTER BATTLE' }).click();
  await page.waitForFunction(() => window.__glint.world.enemies.some((e) => e.bossKind === 'boss'));
  await page.evaluate(() => { window.__glint.world.player.invuln = 20; });
  await page.waitForFunction(() => window.__glint.world.hazards.length > 0);
  await page.waitForTimeout(450);
  await page.screenshot({ path: `${output}/02-prism-lattice-in-game.png` });

  // State-transition test: use the game's real damage path to finish an already-observed fight.
  await page.evaluate(() => {
    const g = window.__glint;
    for (const e of [...g.world.enemies]) g.damageEnemyBySkill(e, 10000, 0, 0, 0);
  });
  await page.waitForFunction(() => window.__glint.screen === 'floorclear');
  await page.locator('.legacy-reward').waitFor();
  assert.equal(await page.locator('.legacy-reward b').textContent(), 'ARC LIGHTNING');
  assert.equal((await profile(page)).skills.arc_chain, 1);
  await page.waitForTimeout(450);
  await page.screenshot({ path: `${output}/03-free-skill-unlocked.png` });
  await page.locator('.legacy-reward').first().click();
  const earned = page.locator('[data-skill="arc_chain"]');
  await earned.getByRole('button', { name: 'EQUIP', exact: true }).click();
  const beforeUpgrade = await profile(page);
  await earned.getByRole('button', { name: /UPGRADE/ }).click();
  const afterUpgrade = await profile(page);
  assert.equal(afterUpgrade.skills.arc_chain, 2);
  assert.ok(afterUpgrade.shards < beforeUpgrade.shards, 'upgrading spends Shards');
  assert.ok(afterUpgrade.equippedSkills.includes('arc_chain'));
  await page.waitForTimeout(450);
  await page.screenshot({ path: `${output}/04-equipped-upgraded-legacy.png` });
  await page.locator('.armory-foot .btn.primary').click();
  await page.waitForFunction(() => window.__glint.wave === 11 && window.__glint.screen === 'playing');
  await page.reload();
  const restored = await profile(page);
  assert.equal(restored.skills.arc_chain, 2);
  assert.ok(restored.equippedSkills.includes('arc_chain'));
  assert.ok(restored.clearedFloors.includes(10));
  assert.equal(await page.getByRole('button', { name: /GOT IT/ }).count(), 0);
  console.log('PASS: briefing waits, battle confirms, free skill grants, equip/upgrade work, reload preserves progress.');

  // Floor 25 unlocks the first ultimate: equip it and fire it in a real floor.
  await page.evaluate(() => window.__glint.startGame(25));
  await page.getByRole('heading', { name: 'VOLTAIC HOLLOW', exact: true }).waitFor();
  await page.getByRole('button', { name: 'ENTER BATTLE' }).click();
  await page.waitForFunction(() => window.__glint.world.enemies.some((e) => e.bossKind === 'mini'));
  await page.evaluate(() => { const g = window.__glint; for (const e of [...g.world.enemies]) g.damageEnemyBySkill(e, 100000, 0, 0, 0); g.world.spawns.length = 0; });
  await page.waitForFunction(() => window.__glint.screen === 'floorclear');
  assert.deepEqual(await page.locator('.legacy-reward b').allTextContents(), ['STARFALL REQUIEM']);
  await page.locator('.legacy-reward').first().click();
  await page.locator('[data-skill="ult_starfall"]').getByRole('button', { name: 'EQUIP', exact: true }).click();
  assert.equal((await profile(page)).equippedUltimate, 'ult_starfall');
  await page.locator('.armory-foot .btn.primary').click();
  await page.waitForFunction(() => window.__glint.wave === 26 && window.__glint.screen === 'playing');
  await page.waitForFunction(() => window.__glint.world.enemies.length > 0);
  await page.evaluate(() => { const g = window.__glint; g.world.enemies.push({ ...g.world.enemies[0], x: g.world.player.x + 120, y: g.world.player.y, hp: 50, maxHp: 50, alive: true, state: 1, bossKind: 'none', type: 0, armor: false }); });
  await page.keyboard.press('e');
  await page.waitForFunction(() => window.__glint.world.player.skillCd > 0);
  assert.ok(await page.evaluate(() => window.__glint.world.player.skillMaxCd >= 30));
  console.log('PASS: Floor 25 unlocks STARFALL REQUIEM, it equips into the single ultimate slot and fires in play.');

  await page.evaluate(() => window.__glint.startGame(55));
  await page.getByRole('heading', { name: 'CINDER SENTINEL', exact: true }).waitFor();
  await page.waitForTimeout(450);
  await page.screenshot({ path: `${output}/05-unique-mini-boss.png` });
  await page.getByRole('button', { name: 'BACK TO TOWER' }).click();
  assert.equal(await page.evaluate(() => window.__glint.screen), 'title');
  await page.evaluate(() => window.__glint.startGame(20));
  await page.getByRole('heading', { name: 'THUNDERMAW KRAKEN', exact: true }).waitFor();
  await page.waitForTimeout(350);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.__glint.wave === 20 && window.__glint.screen === 'playing');
  await page.keyboard.press('r');
  await page.getByRole('heading', { name: 'THUNDERMAW KRAKEN', exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.__glint.screen), 'briefing');
  console.log('PASS: cancel and keyboard confirmation; retries show the same correct briefing.');

  const roster = new Set();
  for (let floor = 5; floor <= 100; floor += 5) {
    await page.evaluate((f) => window.__glint.startGame(f), floor);
    await page.waitForFunction((f) => window.__glint.briefingFloor === f && document.querySelector('.briefing-floor b')?.textContent === String(f).padStart(3, '0'), floor);
    const name = await page.locator('#briefing-title').textContent();
    assert.ok(!roster.has(name), `No reused boss at floor ${floor}`);
    roster.add(name);
    assert.equal(await page.locator('.briefing-abilities li').count(), 2);
  }
  console.log('PASS: all twenty browser briefings show distinct bosses and their abilities.');
  await context.close();

  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const phone = await mobile.newPage(); watch(phone);
  await phone.goto(url);
  await phone.getByRole('button', { name: /GOT IT/ }).tap();
  await phone.evaluate(() => window.__glint.startGame(100));
  await phone.getByRole('heading', { name: 'OMEGA ECLIPSE', exact: true }).waitFor();
  await phone.waitForTimeout(450);
  await phone.screenshot({ path: `${output}/06-mobile-final-boss-intel.png` });
  const overflow = await phone.locator('.briefing-panel').evaluate((el) => el.scrollWidth - el.clientWidth);
  assert.ok(overflow <= 1, 'Mobile briefing has no horizontal overflow');
  await phone.getByRole('button', { name: /REVIEW LOADOUT/ }).tap();
  await phone.waitForTimeout(450);
  await phone.screenshot({ path: `${output}/07-mobile-legacies.png` });
  await phone.getByRole('button', { name: 'RETURN TO BRIEFING' }).tap();
  await phone.getByRole('button', { name: 'ENTER BATTLE' }).tap();
  await phone.waitForFunction(() => window.__glint.world.enemies.some((e) => e.name === 'OMEGA ECLIPSE'));
  await phone.evaluate(() => {
    const g = window.__glint;
    for (const e of [...g.world.enemies]) g.damageEnemyBySkill(e, 10000, 0, 0, 0);
  });
  await phone.waitForFunction(() => window.__glint.screen === 'gameover');
  assert.equal((await profile(phone)).skills.eclipse_heart, 1);
  assert.equal((await profile(phone)).ultimates.ult_judgement, 1);
  assert.deepEqual((await phone.locator('.legacy-reward b').allTextContents()).sort(), ['ECLIPSE HEART', 'OMEGA JUDGEMENT']);

  await phone.setViewportSize({ width: 844, height: 390 });
  await phone.evaluate(() => window.__glint.startGame(70));
  await phone.getByRole('heading', { name: 'CHARYBDIS MAW', exact: true }).waitFor();
  assert.ok(await phone.locator('.briefing-panel').evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  await phone.getByRole('button', { name: 'ENTER BATTLE' }).tap();
  await phone.waitForFunction(() => window.__glint.wave === 70 && window.__glint.screen === 'playing');
  await mobile.close();
  console.log('PASS: mobile portrait/landscape briefing, loadout, touch confirmation and Floor 100 legacy reward.');

  assert.deepEqual(errors, [], 'No browser runtime errors');
  console.log(`ALL BROWSER ENCOUNTER CHECKS PASSED. Screenshots: ${output}`);
} finally {
  await browser?.close();
  await new Promise((resolve) => server.httpServer.close(resolve));
}