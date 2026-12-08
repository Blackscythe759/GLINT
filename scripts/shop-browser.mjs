import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { preview } from 'vite';

const server = await preview({ preview: { port: 4179, strictPort: true }, logLevel: 'silent' });
let browser;
try {
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('http://localhost:4179/?debug');
  await page.evaluate(() => {
    localStorage.setItem('glint.settings.v1', JSON.stringify({ onboarded: true, name: 'TEST', named: true }));
    localStorage.setItem('glint.profile.v1', JSON.stringify({ shopCurrency: 10, stats: { bossKills: 4 } }));
  });
  await page.reload();
  await page.getByRole('button', { name: 'SHOP', exact: true }).click();
  const shop = page.locator('.shop-modal');
  assert.equal(await shop.isVisible(), true);
  assert.equal(await shop.locator('.skin-preview svg').count(), 10, 'every skin has a visual preview');
  const skin = shop.locator('.shop-item').filter({ hasText: 'ABYSS SKIN' });
  await skin.getByRole('button', { name: 'BUY' }).click();
  const after = await page.evaluate(() => JSON.parse(localStorage.getItem('glint.profile.v1')));
  assert.equal(after.shopCurrency, 2);
  assert.equal(after.skin, 'abyss');
  assert.equal(after.equippedUltimate, 'ult_rift');
  assert.ok(after.ownedSkins.includes('abyss'));
  await page.reload();
  await page.getByRole('button', { name: 'SHOP', exact: true }).click();
  assert.equal(await shop.locator('.shop-item').filter({ hasText: 'ABYSS SKIN' }).getByRole('button', { name: 'EQUIPPED' }).count(), 1);
  await shop.getByRole('button', { name: 'CLOSE' }).click();
  await page.getByRole('button', { name: 'PLAY FLOOR 1' }).click();
  assert.equal(await page.evaluate(() => window.__glint.world.player.skin), '#60a5fa', 'in-game arrow matches shop preview');
  assert.deepEqual(errors, []);
  console.log('PASS: shop opens, purchases, equips, and survives reload');
} finally {
  await browser?.close();
  await server.httpServer.close();
}
