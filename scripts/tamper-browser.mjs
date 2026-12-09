/**
 * Headless check of the local-cache deterrent.
 *
 *   node scripts/tamper-browser.mjs
 *   GLINT_URL=http://localhost:4173 node scripts/tamper-browser.mjs
 *
 * It loads the game, edits shards and upgrade levels straight in localStorage,
 * reloads, and asserts the signed server cache was discarded and refetched.
 * Exits non-zero on failure.
 */
import { chromium } from 'playwright';

const url = process.env.GLINT_URL || 'https://glint-6vy.pages.dev/';
const browser = await chromium.launch();
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));

const fail = (message, detail) => {
  console.error(`FAIL  ${message}  (${detail})`);
  process.exitCode = 1;
};

try {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () =>
      localStorage.getItem('glint.profile.server.v1') === '1' &&
      !!localStorage.getItem('glint.profile.sig.v1'),
    null,
    { timeout: 45000 },
  );

  const before = await page.evaluate(() => JSON.parse(localStorage.getItem('glint.profile.v1')));
  console.log(`PASS  server profile cached (shards ${before.shards}, edge Lv ${before.arrow?.edge ?? 0})`);

  // The legend lives in the first-visit welcome guide on a fresh browser.
  // Wait for it (it races the cache appearing), and require real visibility:
  // a merely-mounted but hidden/off-screen legend is not a visible notice.
  let legend = null;
  try {
    await page.waitForSelector('.guide-legend', { timeout: 15000 });
    await page.waitForFunction(
      () => {
        const el = document.querySelector('.guide-legend');
        if (!el) return false;
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden';
      },
      null,
      { timeout: 15000 },
    );
    legend = await page.locator('.guide-legend').textContent();
  } catch {
    legend = null;
  }
  if (!legend || !/SERVER VERIFIED/.test(legend) || !/SAVE FLAGS/.test(legend)) {
    fail('how-to-play legend is visible', String(legend));
  } else {
    console.log('PASS  how-to-play legend is visible');
  }

  await page.evaluate(() => {
    const p = JSON.parse(localStorage.getItem('glint.profile.v1'));
    p.shards = 99999999;
    p.totalShardsEarned = 99999999;
    p.arrow.edge = 12;
    p.skills.arc_chain = 10;
    p.unlockedFloor = 200;
    localStorage.setItem('glint.profile.v1', JSON.stringify(p));
  });

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);

  const after = await page.evaluate(() => JSON.parse(localStorage.getItem('glint.profile.v1')));
  const signed = await page.evaluate(() => !!localStorage.getItem('glint.profile.sig.v1'));

  if (after.shards === 99999999) fail('edited shards were discarded', String(after.shards));
  else console.log(`PASS  edited shards discarded (now ${after.shards})`);

  if (after.arrow?.edge === 12 && before.arrow?.edge !== 12) fail('edited arrow level was accepted', String(after.arrow?.edge));
  else console.log(`PASS  edited arrow level discarded (now Lv ${after.arrow?.edge ?? 0})`);

  if (after.skills?.arc_chain === 10 && before.skills?.arc_chain !== 10) fail('edited skill level was accepted', String(after.skills?.arc_chain));
  else console.log(`PASS  edited skill level discarded (now Lv ${after.skills?.arc_chain ?? 0})`);

  if (after.unlockedFloor === 200 && before.unlockedFloor !== 200) fail('edited unlock was accepted', String(after.unlockedFloor));
  else console.log(`PASS  edited unlock discarded (now floor ${after.unlockedFloor})`);

  if (!signed) fail('cache re-signed from the server profile', 'no signature');
  else console.log('PASS  cache re-signed from the server profile');

  const banner = await page.locator('.save-banner').textContent().catch(() => null);
  if (!banner || !/SAVE INVALID/i.test(banner)) fail('save-invalid notice is visible', String(banner));
  else console.log('PASS  save-invalid notice is visible');

  // Escalate to the hidden threshold with two more detected edits.
  for (let i = 0; i < 2; i += 1) {
    await page.evaluate(() => {
      const p = JSON.parse(localStorage.getItem('glint.profile.v1'));
      p.shards = 777777;
      localStorage.setItem('glint.profile.v1', JSON.stringify(p));
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(4500);
  }

  if (await page.locator('.guide-overlay').count()) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
  }
  await page.locator('.account-line').first().click();
  await page.waitForSelector('.account-panel');
  const security = (await page.locator('.account-panel .tamper-state').textContent()) ?? '';
  if (!/3\/3/.test(security)) fail('account panel shows the hidden threshold', security.trim());
  else console.log(`PASS  account panel shows the hidden threshold (${security.trim()})`);
  const detail = await page.locator('.tamper-detail').textContent().catch(() => null);
  if (!detail || !/hidden/i.test(detail)) fail('hidden explanation is visible', String(detail));
  else console.log('PASS  hidden explanation is visible');
  const review = await page.locator('.tamper-review').textContent().catch(() => null);
  if (!review || !/request a review/i.test(review)) fail('review note is visible', String(review));
  else console.log('PASS  review note is visible');

  if (errors.length) fail('no page errors', errors.join(' | '));
  else console.log('PASS  no page errors');
} finally {
  await browser.close();
}
