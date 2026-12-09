/**
 * End-to-end check of the live economy path through the real client code:
 *
 *   node scripts/e2e-economy.mjs
 *   GLINT_URL=http://localhost:4173 node scripts/e2e-economy.mjs
 *
 * Starts floor 1 through the game, pauses the simulation (so the idle run
 * cannot end first), waits past the server minimum, submits a clear through the
 * app's own onFloorClear handler, then buys WINGSPAN in the Armory. Each step
 * asserts the actual RPC payload. Exits non-zero on failure. Uses a throwaway
 * anonymous guest.
 */
import { chromium } from 'playwright';

const url = process.env.GLINT_URL || 'https://glint-6vy.pages.dev/';
const browser = await chromium.launch();
const page = await browser.newPage();
const rpcFailures = [];
const pageErrors = [];

page.on('pageerror', (e) => pageErrors.push(String(e)));
page.on('response', (res) => {
  if (res.url().includes('/rest/v1/rpc/') && !res.ok()) {
    rpcFailures.push(`${res.url().split('/rpc/')[1]} ${res.status()}`);
  }
});

const fail = (message, detail) => {
  console.error(`FAIL  ${message}  (${detail})`);
  process.exitCode = 1;
};

const profile = () => page.evaluate(() => JSON.parse(localStorage.getItem('glint.profile.v1')));
const rpcBody = async (response) => {
  try {
    return await response.json();
  } catch {
    return {};
  }
};

try {
  await page.goto(`${url}?debug`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () =>
      !!window.__glint &&
      localStorage.getItem('glint.profile.server.v1') === '1' &&
      !!localStorage.getItem('glint.profile.sig.v1'),
    null,
    { timeout: 45000 },
  );
  const initial = await profile();
  console.log(`PASS  app booted with a server profile (shards ${initial.shards}, floor ${initial.unlockedFloor})`);

  const startWait = page.waitForResponse((r) => r.url().includes('/rpc/start_run'));
  await page.evaluate(() => window.__glint.startGame(1, false));
  const started = await rpcBody(await startWait);
  if (started.status !== 'ok') fail('start_run returned a token', String(started.status));
  else console.log('PASS  start_run issued a server token');

  // Freeze the simulation so the idle run cannot die or clear before the
  // scripted result is submitted.
  await page.waitForTimeout(800);
  await page.evaluate(() => window.__glint.pause());
  const screen = await page.evaluate(() => window.__glint.screen);
  if (screen !== 'paused') fail('game paused for the scripted clear', String(screen));
  else console.log('PASS  game paused for the scripted clear');

  await page.waitForTimeout(8500); // floor-1 minimum is 8s

  const finishWait = page.waitForResponse((r) => r.url().includes('/rpc/finish_run'));
  await page.evaluate(() => {
    window.__glint.onFloorClear({
      score: 640,
      wave: 1,
      cleared: true,
      victory: false,
      wasBoss: false,
      wasMiniBoss: false,
      kills: 8,
      motes: 6,
      slicedBullets: 0,
      bossDamage: 0,
      damageTaken: 0,
      bestChain: 2,
      maxMult: 2,
      time: 11,
    });
  });
  const finished = await rpcBody(await finishWait);
  if (finished.status !== 'ok' || !(finished.reward > 0)) {
    fail('finish_run accepted the clear and paid a reward', `${finished.status}/${finished.reward}`);
  } else {
    console.log(`PASS  finish_run paid a server reward (${finished.reward} shards)`);
  }
  if (finished.profile?.unlockedFloor !== 2) fail('floor 1 clear unlocked floor 2', String(finished.profile?.unlockedFloor));
  else console.log('PASS  floor 2 unlocked on the server');

  if (finished.breakdown?.total !== finished.profile?.shards) {
    fail('server breakdown totals the credited shards', `${finished.breakdown?.total} vs ${finished.profile?.shards}`);
  } else {
    console.log(`PASS  server breakdown totals the credit (${finished.breakdown.total} shards)`);
  }
  await page.evaluate(() => window.__glint.setScreen('floorclear'));
  await page.waitForSelector('.clear-panel');
  await page.waitForSelector('.server-verified', { timeout: 5000 });
  console.log('PASS  server-verified reward breakdown shown on the clear screen');

  await page.waitForFunction(
    (expected) => JSON.parse(localStorage.getItem('glint.profile.v1') || '{}').shards === expected,
    finished.profile?.shards,
    { timeout: 15000 },
  );
  console.log(`PASS  server wallet rendered locally (${finished.profile?.shards} shards)`);

  // Reload so the game is back on the title screen with the server profile.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    (expected) => JSON.parse(localStorage.getItem('glint.profile.v1') || '{}').shards === expected,
    finished.profile?.shards,
    { timeout: 30000 },
  );
  console.log('PASS  server wallet survives reload');

  if (await page.locator('.guide-overlay').count()) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
  }

  await page.locator('.account-line').first().click();
  await page.waitForSelector('.run-history-row');
  const runRow = (await page.locator('.run-history-row').first().textContent()) ?? '';
  if (!/F1/.test(runRow) || !/CLEAR/.test(runRow)) {
    fail('account panel lists the validated run', runRow.trim());
  } else {
    console.log(`PASS  account panel lists the validated run (${runRow.trim()})`);
  }
  await page.locator('.account-panel button').filter({ hasText: 'CONTINUE AS GUEST' }).click();

  await page.locator('.corner-left .shard-pill').click();
  await page.waitForSelector('.armory-panel');

  const buyWait = page.waitForResponse((r) => r.url().includes('/rpc/buy_upgrade'));
  const card = page.locator('.upg-card').filter({ hasText: 'WINGSPAN' }).first();
  await card.locator('button.upg-btn').click();
  const bought = await rpcBody(await buyWait);
  if (bought.status !== 'ok') fail('buy_upgrade accepted the purchase', String(bought.status));
  else console.log(`PASS  buy_upgrade charged the server wallet (${bought.cost} shards)`);

  await page.waitForFunction(
    (expected) => {
      const p = JSON.parse(localStorage.getItem('glint.profile.v1') || '{}');
      return p.arrow?.wings === 1 && p.shards === expected;
    },
    bought.profile?.shards,
    { timeout: 15000 },
  );
  console.log(`PASS  purchased level rendered locally (wings 1, ${bought.profile?.shards} shards)`);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(5000);
  const reloaded = await profile();
  if (reloaded.arrow?.wings !== 1 || reloaded.shards !== bought.profile?.shards) {
    fail('server profile survives reload', `wings ${reloaded.arrow?.wings}, shards ${reloaded.shards}`);
  } else {
    console.log('PASS  server profile survives reload');
  }

  if (rpcFailures.length) fail('no failed economy RPCs', rpcFailures.join(' | '));
  else console.log('PASS  no failed economy RPCs');

  if (pageErrors.length) fail('no page errors', pageErrors.join(' | '));
  else console.log('PASS  no page errors');
} finally {
  await browser.close();
}
