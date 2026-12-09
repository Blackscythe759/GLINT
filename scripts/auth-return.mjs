/**
 * Headless check of the Google OAuth RETURN path.
 *
 *   node scripts/auth-return.mjs
 *   GLINT_URL=http://127.0.0.1:4173 node scripts/auth-return.mjs
 *
 * A real Google account can't be driven headlessly, so this verifies the
 * client-side behaviours users actually depend on:
 *   1. ?error=access_denied... opens the account panel with a visible error
 *      (and the first-visit guide is NOT covering it), instead of silent guest.
 *   2. Bogus ?code=... shows a friendly "try again" message, drops the param,
 *      and still falls back to a guest session.
 *   3. identity_already_exists (a returning player linking a Google account
 *      that already owns their old save) shows the recovery message, and the
 *      SIGN IN TO EXISTING GOOGLE ACCOUNT button starts a Google sign-in.
 *
 * Exits non-zero on failure.
 */
import { chromium } from 'playwright';

const base = (process.env.GLINT_URL || 'https://glint-6vy.pages.dev/').replace(/\/?$/, '/');
const browser = await chromium.launch();
const errors = [];

const fail = (message, detail) => {
  console.error(`FAIL  ${message}  (${detail})`);
  process.exitCode = 1;
};
const pass = (message) => console.log(`PASS  ${message}`);

async function newPage() {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  return { context, page };
}

// 1. Provider-style error return: panel visible, guide NOT covering it.
{
  const { context, page } = await newPage();
  await page.goto(
    `${base}?error=access_denied&error_code=access_denied&error_description=The%20user%20denied%20access`,
    { waitUntil: 'domcontentloaded' },
  );
  await page.waitForTimeout(5000);
  const panelVisible = (await page.locator('.account-panel').count()) > 0;
  const errText = await page.locator('.account-panel .name-hint.error').textContent().catch(() => null);
  const guideCount = await page.locator('.guide-overlay').count();
  if (!panelVisible) fail('account panel opens on OAuth error return', 'panel missing');
  else if (!errText || !/denied access/i.test(errText)) fail('OAuth error is shown to the player', String(errText));
  else pass(`OAuth error return shows a visible message (${errText.trim()})`);
  if (guideCount === 0) pass('welcome guide does not cover the account panel after a Google return');
  else fail('welcome guide does not cover the account panel after a Google return', `guide still open`);
  await context.close();
}

// 2. Bogus code return: friendly message, param dropped, guest fallback.
{
  const { context, page } = await newPage();
  await page.goto(`${base}?code=glint-bogus-code-for-probe`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);
  const urlNow = page.url();
  const titleVisible = (await page.locator('.title-main').count()) > 0;
  if (!/code=glint-bogus/.test(urlNow)) pass('bogus ?code= is removed from the URL after the exchange attempt');
  else fail('bogus ?code= is removed from the URL', urlNow);
  if (titleVisible) pass('app boots to the title after a failed code exchange');
  else fail('app boots to the title after a failed code exchange', 'title-main missing');
  const panelText = await page.locator('.account-panel').textContent().catch(() => '');
  if (/did not finish|did not complete/i.test(panelText ?? ''))
    pass('failed exchange shows a friendly try-again message (not a raw error / silence)');
  else fail('failed exchange shows a friendly try-again message', (panelText ?? '').slice(0, 120));
  const guestLabel = await page.locator('.account-line').first().textContent().catch(() => '');
  if (/GUEST|SIGN IN|SAVE TO ACCOUNT/.test(guestLabel ?? '')) pass('failed exchange falls back to a guest session (not stuck)');
  else fail('failed exchange falls back to a guest session', String(guestLabel));
  await context.close();
}

// 3. identity_already_exists: returning player whose Google identity already
//    owns their old save. Seed a PKCE verifier so the exchange reaches the
//    token endpoint, mock it to return the identity-exists error, then prove
//    the panel explains recovery AND the recovery button starts sign-in.
{
  const { context, page } = await newPage();
  // Current auth-js keys PKCE verifiers by flow slot: the return URL carries
  // ?sb_flow_id=<id> and the verifier lives at
  // `sb-<ref>-auth-token-flow-<id>-code-verifier` (plus the legacy fixed key).
  // Seed both so the exchange reaches the mocked token endpoint.
  const storageKey = 'sb-rrpcqbdadowsfiarzpbq-auth-token';
  const flowId = 'probeflow1';
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  await page.evaluate(
    ([key, id]) => {
      // auth-js JSON-encodes storage values (getItemAsync JSON.parses and
      // treats non-JSON as absent), so seed JSON.stringify'd values.
      const v = JSON.stringify('probe-verifier/recovery');
      localStorage.setItem(`${key}-flow-${id}-code-verifier`, v);
      localStorage.setItem(`${key}-code-verifier`, v);
    },
    [storageKey, flowId],
  );
  await page.route('**/auth/v1/token*', async (route) => {
    await route.fulfill({
      status: 422,
      contentType: 'application/json',
      body: JSON.stringify({
        code: 'identity_already_exists',
        error_code: 'identity_already_exists',
        msg: 'This identity already exists for this user.',
        message: 'This identity already exists for this user.',
      }),
    });
  });
  let authorizeHit = '';
  page.on('request', (req) => {
    const u = req.url();
    if (u.includes('/auth/v1/authorize') && u.includes('provider=google')) authorizeHit = u;
  });
  await page.goto(`${base}?code=glint-identity-exists-probe&sb_flow_id=${flowId}`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);
  const panelCount = await page.locator('.account-panel').count();
  const panelText = panelCount ? await page.locator('.account-panel').textContent() : '';
  const guideCount = await page.locator('.guide-overlay').count();
  if (panelCount > 0 && /already linked|already has a GLINT account/i.test(panelText ?? ''))
    pass('identity_already_exists shows the existing-account recovery message');
  else fail('identity_already_exists shows the existing-account recovery message', (panelText ?? '').slice(0, 160));
  if (guideCount === 0) pass('guide is closed for the identity-exists recovery');
  else fail('guide is closed for the identity-exists recovery', 'guide still open');
  const btn = page.getByRole('button', { name: /SIGN IN TO EXISTING GOOGLE ACCOUNT/i });
  if ((await btn.count()) > 0) pass('recovery button SIGN IN TO EXISTING GOOGLE ACCOUNT is present');
  else fail('recovery button SIGN IN TO EXISTING GOOGLE ACCOUNT is present', 'button missing');
  // Clicking recovery must start a Google sign-in (navigation to authorize).
  // Intercept the redirect target so the probe never loads real Google pages.
  await page.route('**/auth/v1/authorize*', async (route) => {
    await route.fulfill({ status: 200, contentType: 'text/html', body: '<title>mock google</title>mock' });
  });
  if ((await btn.count()) > 0) {
    await btn.first().click().catch(() => {});
    await page.waitForTimeout(3000);
  }
  if (authorizeHit) pass('recovery button starts a Google sign-in (authorize redirect)');
  else fail('recovery button starts a Google sign-in (authorize redirect)', 'no authorize request seen');
  await context.close();
}

if (errors.length) fail('no page errors', errors.join(' | '));
else pass('no page errors');

await browser.close();
