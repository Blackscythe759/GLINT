const { chromium } = require('/Users/jayeshkiran/PROJECTS 1/GLINT/node_modules/playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.addInitScript(() => { localStorage.setItem('glint.settings.v1', JSON.stringify({ onboarded: true, tutorial: true })); });
  await page.goto('http://localhost:5173/');
  await page.waitForTimeout(1000);
  // close guide if open
  const closeBtn = page.getByRole('button', { name: /CLOSE|SKIP|GOT IT|OK/i });
  if (await closeBtn.count()) await closeBtn.first().click();
  await page.waitForTimeout(500);
  const btn = page.getByRole('button', { name: /^SHOP$/i });
  console.log('shop button count', await btn.count());
  await btn.click();
  await page.waitForTimeout(500);
  const modal = page.locator('.shop-modal');
  console.log('modal count', await modal.count());
  await page.screenshot({ path: '/tmp/shop.png' });
  await browser.close();
})();
