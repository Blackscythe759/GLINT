import assert from 'node:assert/strict';
import { makeHarness } from './harness';
import { encounterWeight, recordAttempt, withPower } from '../src/game/adaptive';
import { ENEMY, MAX_FLOOR, floorBudget, levelBossHp, miniBossHp } from '../src/game/config';
import { createDefaultProfile } from '../src/game/progression';
import * as store from '../src/game/storage';

const h = await makeHarness();
try {
  const p = createDefaultProfile();
  p.stats.bossKills = 4;
  p.shopCurrency = 10;
  store.saveProfile(p);
  assert.equal(store.loadProfile().ownedSkins.includes('abyss'), false, 'boss milestones unlock buying, not ownership');
  assert.equal(store.buySkin('abyss').ok, true);
  assert.equal(store.loadProfile().shopCurrency, 2);
  assert.equal(store.loadProfile().equippedUltimate, 'ult_rift');
  const cloudCopy = store.snapshotSave();
  assert.equal(cloudCopy.skin, 'abyss');
  assert.equal(cloudCopy.shopCurrency, 2);
  assert.ok((cloudCopy.walletUpdatedAt ?? 0) > 0);
  assert.equal(store.buySkin('abyss').ok, false, 'cannot buy twice');
  assert.equal(store.equipSkin('default').ok, true);
  assert.equal(store.loadProfile().equippedUltimate, 'ult_starfall');
  assert.equal(store.buySkillTome('abyss_heart').ok, false, 'cannot overspend cores');
  p.shopCurrency = 20;
  store.saveProfile(p);
  assert.equal(store.buySkillTome('abyss_heart').ok, true);
  assert.equal(store.loadProfile().shopCurrency, 0);
  assert.equal(store.loadProfile().skills.abyss_heart, 1);

  const damaged = createDefaultProfile();
  damaged.unlockedFloor = 20;
  damaged.skills.arc_chain = 3;
  store.saveProfile(damaged);
  store.saveSettings({ ...store.loadSettings(), selectedFloor: 20 });
  const recovered = store.restoreFromOwnedBoard(80);
  assert.equal(recovered.recovered, true);
  assert.equal(recovered.profile.unlockedFloor, 81);
  assert.equal(store.loadSettings().selectedFloor, 80);
  assert.equal(recovered.profile.skills.arc_chain, 3, 'keep surviving upgrades');
  assert.equal(recovered.profile.skills.phoenix_rebirth, 1, 'restore earned boss skills');
  assert.equal(recovered.profile.equippedSkills.length, 3, 'recovered skills are ready to use');
  assert.equal(store.restoreFromOwnedBoard(80).recovered, false, 'do not repeatedly restore');

  const waves = [6, 7, 8, 9].map((floor) =>
    [ENEMY.MITE, ENEMY.WEAVER, ENEMY.LANCER, ENEMY.BRUTE].map((type) => encounterWeight(type, floor, 'BALANCED')),
  );
  assert.equal(new Set(waves.map((row) => row.join(','))).size, 4, 'each post boss floor has a distinct attacker mix');
  assert.ok(encounterWeight(ENEMY.MIMIC, 171, 'DUELIST') > encounterWeight(ENEMY.MIMIC, 171, 'BALANCED'));
  assert.ok(floorBudget(101) > floorBudget(100));
  assert.ok(floorBudget(200) < floorBudget(300));
  assert.ok(levelBossHp(200) > levelBossHp(100));
  assert.ok(miniBossHp(195) > miniBossHp(105));
  assert.equal(MAX_FLOOR, 200);
  assert.equal(h.game.floorDifficulty(200).cap <= 60, true, 'late floor crowd stays capped');

  const analysis = withPower({
    version: 1, updatedAt: 0, samples: 12, clears: 10, fails: 2, retries: 2,
    clearRate: 10 / 12, power: 0, style: 'BALANCED', aggression: .5, evasion: .5,
    skillReliance: .5, mobility: .5, precision: .5, persistence: .2,
    avgDamage: 1, avgTime: 40, bossPressure: .5, bossAttempts: 3, highestFloor: 100, threat: 0,
  }, p);
  const failed = recordAttempt(analysis, {
    floor: 101, cleared: false, bossFight: false, time: 45, damageTaken: 8,
    kills: 2, slicedBullets: 0, bestChain: 1, maxMult: 1, bossDamage: 0,
    bossMaxHp: 0, dashes: 4, distance: 400, slashHits: 2, skillCasts: 0,
    skillDamage: 0, dashDamage: 2, maxHp: 8,
  }, p);
  assert.ok(failed.threat < analysis.threat, 'a failed attempt eases personal pressure');
  console.log('PASS: shop wallet, board progress recovery, post boss attacker mixes, and capped late floor pressure');
} finally {
  h.close();
}
