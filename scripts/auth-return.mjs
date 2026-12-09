/**
 * Headless check of the Google OAuth RETURN path.
 *
 *   node scripts/auth-return.mjs
 *   GLINT_URL=http://localhost:4173 node scripts/auth-return.mjs
 *
 * A real Google account can't be driven headlessly, so this verifies the two
 * client-side behaviours users actually depend on:
 *   1. Booting with ?error=access_denied... opens the account panel with a
 *      visible error instead of silently staying a guest.
 *   2. Booting with a bogus ?code=... does not strand the app on "connecting"
 *      and does not leave the single-use code in the URL.
 * Exits non-zero on failure.
 */
import { chromium } from 'playwright';

const base = (process.env.GLINT_URL || 'https://glint-6vy.pages.dev/').replace(/\/?$/, '/');
const browser = await chromium.launch();
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));

const fail = (message, detail) => {
  console.error(`FAIL  ${message}  (${detail})`);
  process.exitCode = 1;
};

async function dismissGuide() {
  if (await page.locator('.guide-overlay').count()) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
  }
}

// 1. Provider-style error return: the message must be visible, not silent.
await page.goto(
  `${base}?error=access_denied&error_code=access_denied&error_description=The%20user%20denied%20access`,
  { waitUntil: 'domcontentloaded' },
);
await page.waitForTimeout(5000);
// Check before dismissing the guide: Escape may also close the account panel.
const panelVisible = (await page.locator('.account-panel').count()) > 0;
const errText = await page.locator('.account-panel .name-hint.error').textContent().catch(() => null);
if (!panelVisible) fail('account panel opens on OAuth error return', 'panel missing');
else if (!errText || !/denied access/i.test(errText)) fail('OAuth error is shown to the player', String(errText));
else console.log(`PASS  OAuth error return shows a visible message (${errText.trim()})`);

// 2. Bogus code return: app must still boot, stay out of trouble, drop the param.
await page.goto(`${base}?code=glint-bogus-code-for-probe`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(6000);
await dismissGuide();
const urlNow = page.url();
const titleVisible = (await page.locator('.title-main').count()) > 0;
if (!/code=glint-bogus/.test(urlNow)) console.log('PASS  bogus ?code= is removed from the URL after the exchange attempt');
else fail('bogus ?code= is removed from the URL', urlNow);
if (titleVisible) console.log('PASS  app boots to the title after a failed code exchange');
else fail('app boots to the title after a failed code exchange', 'title-main missing');
const guestLabel = await page.locator('.account-line').first().textContent().catch(() => '');
if (/GUEST|SIGN IN|SAVE TO ACCOUNT/.test(guestLabel ?? '')) console.log('PASS  failed exchange falls back to a guest session (not stuck)');
else fail('failed exchange falls back to a guest session', String(guestLabel));

if (errors.length) fail('no page errors', errors.join(' | '));
else console.log('PASS  no page errors');

await browser.close();
