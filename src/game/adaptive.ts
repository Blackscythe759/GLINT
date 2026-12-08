import { ENEMY, MAX_FLOOR, ROSTER_UNLOCK_FLOOR, STORAGE_KEYS, rosterWeight } from './config';
import { clamp } from './math';
import type { ProfileData } from './progression';
import type { AttemptTelemetry } from './types';

export type PlayStyle = 'BALANCED' | 'BREACHER' | 'DRIFTER' | 'ARCANIST' | 'DUELIST';

/**
 * A durable summary of how somebody actually plays. It is built from attempt
 * telemetry, not from what they bought, so the tower can answer their habits.
 */
export interface PlayAnalysis {
  version: 1;
  updatedAt: number;
  samples: number;
  clears: number;
  fails: number;
  /** failed attempts, i.e. every time the player had to retry a floor */
  retries: number;
  clearRate: number;
  /** 0..1 normalized account power (arrow + skills + ultimates + climb) */
  power: number;
  style: PlayStyle;
  /** behavioral axes, all 0..1 */
  aggression: number;
  evasion: number;
  skillReliance: number;
  mobility: number;
  precision: number;
  persistence: number;
  /** averages */
  avgDamage: number;
  avgTime: number;
  bossPressure: number;
  bossAttempts: number;
  highestFloor: number;
  /** 0..1: how much the next floor should answer this player */
  threat: number;
}

export interface AdaptiveModifiers {
  enemyHpMul: number;
  bossHpMul: number;
  countMul: number;
  speedMul: number;
  windupMul: number;
  eliteBonus: number;
  paceMul: number;
  bossTempoMul: number;
  bulletSpeedMul: number;
  hazardWarningMul: number;
  hazardDurationMul: number;
}

function emptyAnalysis(): PlayAnalysis {
  return {
    version: 1,
    updatedAt: 0,
    samples: 0,
    clears: 0,
    fails: 0,
    retries: 0,
    clearRate: 0,
    power: 0,
    style: 'BALANCED',
    aggression: 0,
    evasion: 0,
    skillReliance: 0,
    mobility: 0,
    precision: 0,
    persistence: 0,
    avgDamage: 0,
    avgTime: 0,
    bossPressure: 0,
    bossAttempts: 0,
    highestFloor: 1,
    threat: 0,
  };
}

function num(v: unknown, fallback = 0, max = 1e9): number {
  return typeof v === 'number' && Number.isFinite(v) ? clamp(Math.floor(v), 0, max) : fallback;
}

function ratio(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? clamp(v, 0, 1) : 0;
}

const STYLES: PlayStyle[] = ['BALANCED', 'BREACHER', 'DRIFTER', 'ARCANIST', 'DUELIST'];

function sanitize(raw: unknown): PlayAnalysis {
  const base = emptyAnalysis();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Record<string, unknown>;
  return {
    version: 1,
    updatedAt: num(r.updatedAt, 0, Number.MAX_SAFE_INTEGER),
    samples: num(r.samples, 0, 1e9),
    clears: num(r.clears, 0, 1e9),
    fails: num(r.fails, 0, 1e9),
    retries: num(r.retries, 0, 1e9),
    clearRate: ratio(r.clearRate),
    power: ratio(r.power),
    style: STYLES.includes(r.style as PlayStyle) ? (r.style as PlayStyle) : 'BALANCED',
    aggression: ratio(r.aggression),
    evasion: ratio(r.evasion),
    skillReliance: ratio(r.skillReliance),
    mobility: ratio(r.mobility),
    precision: ratio(r.precision),
    persistence: ratio(r.persistence),
    avgDamage: Math.max(0, typeof r.avgDamage === 'number' && Number.isFinite(r.avgDamage) ? r.avgDamage : 0),
    avgTime: Math.max(0, typeof r.avgTime === 'number' && Number.isFinite(r.avgTime) ? r.avgTime : 0),
    bossPressure: ratio(r.bossPressure),
    bossAttempts: num(r.bossAttempts, 0, 1e9),
    highestFloor: Math.max(1, num(r.highestFloor, 1, MAX_FLOOR)),
    threat: ratio(r.threat),
  };
}

export function loadAnalysis(): PlayAnalysis {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.analysis);
    return raw ? sanitize(JSON.parse(raw)) : emptyAnalysis();
  } catch {
    return emptyAnalysis();
  }
}

export function saveAnalysis(a: PlayAnalysis): void {
  try {
    localStorage.setItem(STORAGE_KEYS.analysis, JSON.stringify(a));
  } catch {
    /* private mode: the in-memory analysis still drives this session */
  }
}

/** Current account power, independent of recent performance. */
export function profilePower(p: ProfileData): number {
  const arrow = Object.values(p.arrow).reduce((sum, lv) => sum + (lv || 0), 0);
  const skills = Object.values(p.skills).reduce((sum, lv) => sum + (lv || 0), 0);
  const ults = Object.values(p.ultimates).reduce((sum, lv) => sum + (lv || 0), 0);
  const climb = clamp((p.unlockedFloor || 1) / MAX_FLOOR, 0, 1);
  return clamp((arrow / 54) * 0.3 + (skills / 40) * 0.24 + (ults / 8) * 0.1 + climb * 0.36, 0, 1);
}

export function threatFor(a: PlayAnalysis): number {
  if (a.samples <= 0) return 0;
  const performance = clamp(
    a.clearRate * 0.58 +
      (1 - clamp(a.avgDamage / 7, 0, 1)) * 0.2 +
      a.bossPressure * 0.22,
    0,
    1,
  );
  const retryPressure = clamp(
    Math.log2(1 + (a.fails / Math.max(1, a.samples)) * 3 + (a.retries / Math.max(1, a.clears)) * 0.4) / 3,
    0,
    1,
  );
  const styleSharpness = Math.max(a.aggression, a.mobility, a.precision, a.skillReliance);
  const confidence = clamp(a.samples / 12, 0, 1);
  return clamp(
    0.06 + a.power * 0.3 + performance * 0.18 - retryPressure * 0.18 + styleSharpness * 0.06 + confidence * 0.05,
    0.02,
    0.72,
  );
}

export function withPower(a: PlayAnalysis, profile: ProfileData): PlayAnalysis {
  const next = { ...a, power: Math.max(a.power, profilePower(profile)) };
  next.threat = threatFor(next);
  return next;
}

function classify(a: PlayAnalysis): PlayStyle {
  const scores: Array<{ style: PlayStyle; score: number }> = [
    { style: 'ARCANIST', score: a.skillReliance * 1.15 + a.precision * 0.15 },
    { style: 'BREACHER', score: a.aggression * 1.1 + a.skillReliance * 0.05 },
    { style: 'DRIFTER', score: a.mobility * 0.62 + a.evasion * 0.62 },
    { style: 'DUELIST', score: a.precision * 1.1 + a.evasion * 0.18 },
  ];
  scores.sort((x, y) => y.score - x.score);
  return scores[0].score >= 0.34 ? scores[0].style : 'BALANCED';
}

function ema(prev: number, next: number, alpha: number): number {
  return prev + (next - prev) * alpha;
}

/**
 * Folds one real attempt into the profile. Failed attempts become retries, so
 * persistence is learned instead of assumed.
 */
export function recordAttempt(prev: PlayAnalysis, t: AttemptTelemetry, profile: ProfileData): PlayAnalysis {
  const base = sanitize(prev);
  if (!t || !(t.floor > 0)) return withPower(base, profile);

  const samples = base.samples + 1;
  const clears = base.clears + (t.cleared ? 1 : 0);
  const fails = base.fails + (t.cleared ? 0 : 1);
  const alpha = samples === 1 ? 1 : Math.max(0.16, Math.min(0.42, 1 / Math.min(samples, 7)));
  const minutes = Math.max(0.25, t.time / 60);
  const dashRate = t.dashes / minutes;
  const slashRate = t.slashHits / minutes;
  const distanceRate = t.distance / minutes;
  const damagePerMin = t.damageTaken / minutes;
  const totalDamage = Math.max(0, t.skillDamage) + Math.max(0, t.dashDamage);

  const aggressionRaw = clamp((dashRate / 32) * 0.62 + (slashRate / 42) * 0.38, 0, 1);
  const mobilityRaw = clamp((distanceRate / 520) * 0.7 + (dashRate / 48) * 0.3, 0, 1);
  const evasionRaw = clamp(1 - damagePerMin / 5.5, 0, 1);
  const skillRaw = totalDamage > 0 ? clamp(t.skillDamage / totalDamage, 0, 1) : 0;
  const precisionRaw = clamp(
    clamp(t.slicedBullets / minutes / 22, 0, 1) * 0.65 + clamp((t.maxMult - 1) / 9, 0, 1) * 0.35,
    0,
    1,
  );
  const persistenceRaw = clamp(fails / samples, 0, 1);
  const bossFrac =
    t.bossFight && t.bossMaxHp > 0 ? clamp(t.bossDamage / t.bossMaxHp, 0, 1) : 0;

  const next: PlayAnalysis = {
    ...base,
    updatedAt: Date.now(),
    samples,
    clears,
    fails,
    retries: fails,
    clearRate: clears / samples,
    power: Math.max(base.power, profilePower(profile)),
    aggression: ema(base.aggression, aggressionRaw, alpha),
    evasion: ema(base.evasion, evasionRaw, alpha),
    skillReliance: ema(base.skillReliance, skillRaw, alpha),
    mobility: ema(base.mobility, mobilityRaw, alpha),
    precision: ema(base.precision, precisionRaw, alpha),
    persistence: ema(base.persistence, persistenceRaw, alpha),
    avgDamage: ema(base.avgDamage, Math.max(0, t.damageTaken), alpha),
    avgTime: ema(base.avgTime, Math.max(0, t.time), alpha),
    bossPressure: t.bossFight ? ema(base.bossPressure, bossFrac, alpha) : base.bossPressure,
    bossAttempts: base.bossAttempts + (t.bossFight ? 1 : 0),
    highestFloor: Math.max(base.highestFloor, t.floor),
  };
  next.style = classify(next);
  next.threat = threatFor(next);
  return next;
}

/** Combines a local and a cloud profile without throwing away the deeper history. */
/**
 * A live, in-run view of the same player. It never changes attempt counts; it only
 * lets the current floor answer what is happening right now, including floor 1.
 */
export function liveAnalysis(prev: PlayAnalysis, t: AttemptTelemetry, profile: ProfileData): PlayAnalysis {
  const base = sanitize(prev);
  const minutes = Math.max(0.25, t.time / 60);
  const dashRate = t.dashes / minutes;
  const slashRate = t.slashHits / minutes;
  const distanceRate = t.distance / minutes;
  const damagePerMin = t.damageTaken / minutes;
  const totalDamage = Math.max(0, t.skillDamage) + Math.max(0, t.dashDamage);

  const aggressionRaw = clamp((dashRate / 32) * 0.62 + (slashRate / 42) * 0.38, 0, 1);
  const mobilityRaw = clamp((distanceRate / 520) * 0.7 + (dashRate / 48) * 0.3, 0, 1);
  const evasionRaw = clamp(1 - damagePerMin / 5.5, 0, 1);
  const skillRaw = totalDamage > 0 ? clamp(t.skillDamage / totalDamage, 0, 1) : 0;
  const precisionRaw = clamp(
    clamp(t.slicedBullets / minutes / 22, 0, 1) * 0.65 + clamp((t.maxMult - 1) / 9, 0, 1) * 0.35,
    0,
    1,
  );

  const alpha = 0.4;
  const next: PlayAnalysis = {
    ...base,
    updatedAt: Date.now(),
    power: Math.max(base.power, profilePower(profile)),
    aggression: ema(base.aggression, aggressionRaw, alpha),
    evasion: ema(base.evasion, evasionRaw, alpha),
    skillReliance: ema(base.skillReliance, skillRaw, alpha),
    mobility: ema(base.mobility, mobilityRaw, alpha),
    precision: ema(base.precision, precisionRaw, alpha),
    persistence: base.persistence,
    avgDamage: ema(base.avgDamage, Math.max(0, t.damageTaken), alpha),
    avgTime: ema(base.avgTime, Math.max(0, t.time), alpha),
    bossPressure:
      t.bossFight && t.bossMaxHp > 0
        ? ema(base.bossPressure, clamp(t.bossDamage / t.bossMaxHp, 0, 1), alpha)
        : base.bossPressure,
    highestFloor: Math.max(base.highestFloor, t.floor),
  };
  next.style = classify(next);
  next.threat = liveThreat(next, t);
  return next;
}

export function liveThreat(a: PlayAnalysis, t: AttemptTelemetry): number {
  const performance = clamp(
    a.clearRate * 0.58 + (1 - clamp(a.avgDamage / 7, 0, 1)) * 0.2 + a.bossPressure * 0.22,
    0,
    1,
  );
  const styleSharpness = Math.max(a.aggression, a.mobility, a.precision, a.skillReliance);
  const confidence = clamp((t.time / 24) * 0.5 + (t.dashes / 18) * 0.5, 0, 1);
  const retryPressure = clamp(
    Math.log2(1 + (a.fails / Math.max(1, a.samples)) * 3 + (a.retries / Math.max(1, a.clears)) * 0.4) / 3,
    0,
    1,
  );
  return clamp(
    0.06 + a.power * 0.3 + performance * 0.18 + styleSharpness * 0.06 + confidence * 0.08 - retryPressure * 0.18 - clamp(t.damageTaken / Math.max(1, t.maxHp), 0, 1) * 0.16,
    0.02,
    0.72,
  );
}

export function mergeAnalysis(local: PlayAnalysis, remote: unknown): PlayAnalysis {
  const r = sanitize(remote);
  if (r.samples === 0) return local;
  if (r.samples >= local.samples) {
    return { ...r, power: Math.max(r.power, local.power), highestFloor: Math.max(r.highestFloor, local.highestFloor) };
  }
  return { ...local, power: Math.max(r.power, local.power), highestFloor: Math.max(r.highestFloor, local.highestFloor) };
}

/**
 * Turns the analysis into concrete pressure. Every multiplier is capped so the
 * game gets sharper rather than mathematically unwinnable.
 */
export function modifiersFor(a: PlayAnalysis): AdaptiveModifiers {
  const k = clamp(a.threat, 0, 0.72);
  const style = a.style;
  let bossHp = 1 + k * 0.95;
  let bossTempo = 1 + k * 0.42;
  let bulletSpeed = 1 + k * 0.32;
  let hazardWarning = 1 - k * 0.2;
  let elite = k * 0.12;

  if (style === 'ARCANIST') {
    bossHp += 0.08 + k * 0.06;
    bossTempo += 0.04;
    bulletSpeed += 0.03;
  } else if (style === 'BREACHER') {
    elite += 0.05;
    bossTempo += 0.07;
    hazardWarning -= 0.03;
  } else if (style === 'DRIFTER') {
    bulletSpeed += 0.09;
    hazardWarning -= 0.04;
  } else if (style === 'DUELIST') {
    bossTempo += 0.04;
    bulletSpeed += 0.05;
    bossHp += 0.04;
  }

  return {
    enemyHpMul: 1 + k * 0.62,
    bossHpMul: bossHp,
    countMul: 1 + k * 0.38,
    speedMul: 1 + k * 0.24,
    windupMul: clamp(1 - k * 0.28, 0.6, 1),
    eliteBonus: elite,
    paceMul: 1 + k * 0.32,
    bossTempoMul: bossTempo,
    bulletSpeedMul: bulletSpeed,
    hazardWarningMul: clamp(hazardWarning, 0.7, 1),
    hazardDurationMul: clamp(1 + k * 0.14, 1, 1.3),
  };
}

/** Each floor after a guardian changes the enemy mix; the player's style biases it further. */
export function encounterWeight(type: number, floor: number, style: PlayStyle): number {
  const base = rosterWeight(type, floor);
  if (base <= 0 || floor < 6 || floor % 5 === 0) return base;
  const step = floor % 5; // 1..4 after the guardian on floor 5/10/15...
  const newest = ROSTER_UNLOCK_FLOOR[type] === floor - step + 1;
  const fast: number[] = [ENEMY.WEAVER, ENEMY.BLINKER, ENEMY.LEECH, ENEMY.SWARM, ENEMY.SEEKER, ENEMY.MIMIC];
  const ranged: number[] = [ENEMY.LANCER, ENEMY.SENTINEL, ENEMY.MORTAR, ENEMY.ANCHOR, ENEMY.DRONE, ENEMY.TESLA];
  const armored: number[] = [ENEMY.BRUTE, ENEMY.BULWARK, ENEMY.WARDEN, ENEMY.SHIELDER, ENEMY.RAVAGER];
  const control: number[] = [ENEMY.SNARE, ENEMY.TETHER, ENEMY.PRIEST, ENEMY.ORBITER, ENEMY.PHANTOM];
  let weight = base;
  if (newest) weight *= step === 1 ? 2.5 : 1.5;
  if (step === 2 && fast.includes(type)) weight *= 1.8;
  if (step === 3 && (ranged.includes(type) || control.includes(type))) weight *= 1.8;
  if (step === 4 && (armored.includes(type) || type === ENEMY.BOMBER || type === ENEMY.NOVA)) weight *= 1.8;
  if (step === 3 && type === ENEMY.MITE) weight *= 1.45;
  if (step === 4 && type === ENEMY.MITE) weight *= 1.7;
  if (style === 'BREACHER' && (armored.includes(type) || ranged.includes(type))) weight *= 1.25;
  if (style === 'DRIFTER' && (control.includes(type) || type === ENEMY.SEEKER)) weight *= 1.25;
  if (style === 'ARCANIST' && (type === ENEMY.LEECH || type === ENEMY.SNARE || type === ENEMY.TETHER)) weight *= 1.25;
  if (style === 'DUELIST' && (type === ENEMY.BLINKER || type === ENEMY.PHANTOM || type === ENEMY.MIMIC)) weight *= 1.25;
  return weight;
}

/** A short, honest label for the account panel. */
export function describeAnalysis(a: PlayAnalysis): string {
  const pct = Math.round(a.threat * 100);
  if (a.samples === 0) return 'LEARNING · first attempts are being observed';
  return `${a.style} · THREAT ${pct}% · ${a.samples} attempt${a.samples === 1 ? '' : 's'} · ${a.retries} retr${a.retries === 1 ? 'y' : 'ies'}`;
}
