import * as cache from './cache';
import { MAX_CLEARS, MAX_FLOOR, STORAGE_KEYS } from './config';
import {
  ARROW_UPGRADES,
  LEGACY_SKILL_COSTS,
  MAX_SKILL_SLOTS,
  SKILLS,
  SKINS,
  ULTIMATES,
  ultimateForSkin,
  computeFloorShardBreakdown,
  createDefaultProfile,
  evaluateAchievements,
  getArrowUpgrade,
  getSkillDef,
  getUltimateDef,
  grantBossSkills,
  upgradeCost,
  isSkillId,
  isUltimateId,
  type AchievementDef,
  type ArrowStatId,
  type ProfileData,
  type SkillDef,
  type SkillId,
  type UltimateId,
} from './progression';

/** One real player on the local floors-cleared board. */
export interface ClearEntry {
  /** normalized name, so each player owns one row */
  id: string;
  name: string;
  /** highest floor this player has cleared */
  floor: number;
  /** when that floor was first reached (tie-break) */
  date: number;
}

export interface Settings {
  muted: boolean;
  name: string;
  /** the player has explicitly chosen a name (so "YOU" can be a real name) */
  named: boolean;
  tutorial: boolean;
  bestFloor: number;
  /** highest single-floor score, shown as BEST in the HUD */
  bestScore: number;
  /** the how-to-play guide has been seen (or skipped) */
  onboarded: boolean;
  /** the floor selected on the title screen, restored on the next visit */
  selectedFloor: number;
}

const mem: Record<string, string> = {};

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return mem[key] ?? null;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    mem[key] = value;
  }
}

const DEFAULT_SETTINGS: Settings = {
  muted: false,
  name: '',
  named: false,
  tutorial: false,
  bestFloor: 1,
  bestScore: 0,
  onboarded: false,
  selectedFloor: 1,
};

/** Shared-board names: 3–16 letters, digits or underscores, uppercased. */
export function cleanName(raw: string): string {
  return raw.replace(/[^A-Za-z0-9_]/g, '').slice(0, 16).toUpperCase();
}

export function nameKey(name: string): string {
  return cleanName(name).toLowerCase();
}

/** The local board: real players only, ranked by the highest floor they cleared. */
export function loadClears(): ClearEntry[] {
  let parsed: unknown = [];
  try {
    const raw = read(STORAGE_KEYS.clears);
    if (raw) parsed = JSON.parse(raw);
  } catch {
    parsed = [];
  }
  if (!Array.isArray(parsed)) return [];

  const byName = new Map<string, ClearEntry>();
  for (const raw of parsed) {
    if (!raw || typeof raw !== 'object') continue;
    const e = raw as Record<string, unknown>;
    if (typeof e.name !== 'string' || typeof e.floor !== 'number' || !Number.isFinite(e.floor)) continue;
    const name = cleanName(e.name);
    const id = nameKey(name);
    if (!id) continue;
    const floor = Math.max(1, Math.min(MAX_FLOOR, Math.floor(e.floor)));
    const date = typeof e.date === 'number' && Number.isFinite(e.date) ? e.date : 0;
    const prev = byName.get(id);
    if (!prev || floor > prev.floor || (floor === prev.floor && date < prev.date)) {
      byName.set(id, { id, name, floor, date });
    }
  }
  return sortClears([...byName.values()]).slice(0, MAX_CLEARS);
}

function sortClears(list: ClearEntry[]): ClearEntry[] {
  return [...list].sort((a, b) => b.floor - a.floor || a.date - b.date || a.name.localeCompare(b.name));
}

function saveClears(list: ClearEntry[]): void {
  write(STORAGE_KEYS.clears, JSON.stringify(list.slice(0, MAX_CLEARS)));
}

/** Records that this player cleared a floor, keeping only their best floor. */
export function recordClear(name: string, floor: number): { list: ClearEntry[]; entry: ClearEntry | null } {
  const clean = cleanName(name);
  const id = nameKey(clean);
  if (!id) return { list: loadClears(), entry: null };

  const list = loadClears();
  const next = Math.max(1, Math.min(MAX_FLOOR, Math.floor(floor)));
  const idx = list.findIndex((e) => e.id === id);
  if (idx >= 0) {
    const prev = list[idx];
    list[idx] =
      next > prev.floor
        ? { ...prev, name: clean, floor: next, date: Date.now() }
        : { ...prev, name: clean };
  } else {
    list.push({ id, name: clean, floor: next, date: Date.now() });
  }

  const merged = sortClears(list).slice(0, MAX_CLEARS);
  saveClears(merged);
  return { list: merged, entry: merged.find((e) => e.id === id) ?? null };
}

export function loadSettings(): Settings {
  try {
    const raw = read(STORAGE_KEYS.settings);
    if (raw) {
      const p = JSON.parse(raw) as Partial<Settings>;
      const bf =
        typeof p.bestFloor === 'number' && Number.isFinite(p.bestFloor)
          ? Math.max(1, Math.min(MAX_FLOOR, Math.floor(p.bestFloor)))
          : 1;
      const name = typeof p.name === 'string' ? cleanName(p.name) : '';
      const named = !!p.named;
      return {
        muted: !!p.muted,
        // "YOU" was the old generic default: treat it as "no name yet" unless
        // the player explicitly chose it under the new name flow.
        name: !named && name === 'YOU' ? '' : name,
        named,
        tutorial: !!p.tutorial,
        bestFloor: bf,
        bestScore:
          typeof p.bestScore === 'number' && Number.isFinite(p.bestScore) && p.bestScore > 0
            ? Math.floor(p.bestScore)
            : 0,
        onboarded: !!p.onboarded,
        selectedFloor:
          typeof p.selectedFloor === 'number' && Number.isFinite(p.selectedFloor)
            ? Math.max(1, Math.min(MAX_FLOOR, Math.floor(p.selectedFloor)))
            : 1,
      };
    }
  } catch {
    /* fall through */
  }
  return { ...DEFAULT_SETTINGS };
}

export function saveSettings(s: Settings): void {
  write(STORAGE_KEYS.settings, JSON.stringify(s));
}

/** Persists the best single-floor score, used only for the HUD/title BEST readout. */
export function recordBestScore(score: number): number {
  const s = loadSettings();
  const next = Math.max(s.bestScore, Math.max(0, Math.floor(score) || 0));
  if (next !== s.bestScore) saveSettings({ ...s, bestScore: next });
  return next;
}

export function recordBestFloor(floor: number): number {
  const s = loadSettings();
  const next = Math.max(s.bestFloor, Math.max(1, Math.min(MAX_FLOOR, Math.floor(floor))));
  if (next !== s.bestFloor) saveSettings({ ...s, bestFloor: next });
  return next;
}

/** Recover a damaged local save from this account's owner-verified board row. */
export function restoreFromOwnedBoard(floor: number): { recovered: boolean; profile: ProfileData } {
  const cleared = Number.isFinite(floor) ? Math.max(0, Math.min(MAX_FLOOR, Math.floor(floor))) : 0;
  const p = loadProfile();
  if (cleared < 1) return { recovered: false, profile: p };
  const missingFloor = p.unlockedFloor <= cleared;
  const missingBossSkills = SKILLS.some((skill) => skill.unlockFloor > 0 && skill.unlockFloor <= cleared && p.skills[skill.id as SkillId] <= 0);
  if (!missingFloor && !missingBossSkills) return { recovered: false, profile: p };

  p.clearedFloors = Array.from(new Set([...p.clearedFloors, ...Array.from({ length: cleared }, (_, i) => i + 1)])).sort((a, b) => a - b);
  p.unlockedFloor = Math.max(p.unlockedFloor, Math.min(MAX_FLOOR, cleared + 1));
  grantBossSkills(p);
  if (p.equippedSkills.length === 0) {
    p.equippedSkills = SKILLS.filter((skill) => skill.unlockFloor > 0 && skill.unlockFloor <= cleared && p.skills[skill.id as SkillId] > 0)
      .slice(0, MAX_SKILL_SLOTS)
      .map((skill) => skill.id as SkillId);
  }
  saveProfile(p);
  recordBestFloor(cleared);
  if (missingFloor) {
    const s = loadSettings();
    saveSettings({ ...s, selectedFloor: cleared });
  }
  return { recovered: true, profile: p };
}

// ---------------------------------------------------------------- profile (arrow, skills, ultimates, shards, achievements)

function levelOf(v: unknown, max = 5): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(max, Math.floor(v))) : 0;
}

export function loadProfile(): ProfileData {
  const base = createDefaultProfile();
  try {
    const raw = read(STORAGE_KEYS.profile);
    if (!raw) return base;
    const p = JSON.parse(raw) as Record<string, unknown>;

    const arrow = { ...base.arrow };
    const rawArrow = p.arrow as Record<string, unknown> | undefined;
    if (rawArrow && typeof rawArrow === 'object') {
      for (const u of ARROW_UPGRADES) arrow[u.id] = levelOf(rawArrow[u.id], u.maxLevel);
    }

    // Skills: keep every level that still exists, refund the Shards spent on retired skills.
    const skills = { ...base.skills };
    let refund = 0;
    const rawSkills = p.skills as Record<string, unknown> | undefined;
    if (rawSkills && typeof rawSkills === 'object') {
      for (const [id, v] of Object.entries(rawSkills)) {
        const lv = levelOf(v, getSkillDef(id as SkillId)?.maxLevel ?? 10);
        if (isSkillId(id)) skills[id] = lv;
        else if (LEGACY_SKILL_COSTS[id]) refund += LEGACY_SKILL_COSTS[id].slice(0, lv).reduce((a, b) => a + b, 0);
      }
    }
    const ultimates = { ...base.ultimates };
    const rawUltimates = p.ultimates as Record<string, unknown> | undefined;
    if (rawUltimates && typeof rawUltimates === 'object') {
      for (const id of Object.keys(base.ultimates)) ultimates[id as UltimateId] = levelOf(rawUltimates[id], 7);
    }

    // Loadout: carry over whatever is still valid, capped at three skills and one ultimate.
    const wanted: string[] = [];
    if (typeof p.equippedActive === 'string') wanted.push(p.equippedActive);
    for (const key of ['equippedPassives', 'equippedSkills']) {
      const list = p[key];
      if (Array.isArray(list)) for (const s of list) if (typeof s === 'string') wanted.push(s);
    }
    const equippedSkills: SkillId[] = [];
    for (const id of wanted) {
      if (isSkillId(id) && skills[id] > 0 && !equippedSkills.includes(id) && equippedSkills.length < MAX_SKILL_SLOTS) {
        equippedSkills.push(id);
      }
    }
    let equippedUltimate: UltimateId | null = null;
    const wantedUlt = p.equippedUltimate;
    if (typeof wantedUlt === 'string' && isUltimateId(wantedUlt) && ultimates[wantedUlt] > 0) {
      equippedUltimate = wantedUlt;
    }

    const validSkins = new Set(SKINS.map((s) => s.id));
    const skin = typeof p.skin === 'string' && validSkins.has(p.skin) ? p.skin : base.skin;
    const ownedSkins = Array.isArray(p.ownedSkins)
      ? Array.from(new Set(p.ownedSkins.filter((s): s is string => typeof s === 'string' && validSkins.has(s))))
      : [...base.ownedSkins];
    if (!ownedSkins.includes(skin)) ownedSkins.push(skin);
    if (!ownedSkins.includes('default')) ownedSkins.unshift('default');
    for (const skinId of ownedSkins) {
      const ult = ultimateForSkin(skinId);
      if (ultimates[ult] <= 0) ultimates[ult] = 1;
    }
    if (!equippedUltimate) equippedUltimate = ultimateForSkin(skin);
    const shopCurrency = typeof p.shopCurrency === 'number' && Number.isFinite(p.shopCurrency)
      ? Math.min(100000, Math.max(0, Math.floor(p.shopCurrency)))
      : 0;

    const clearedFloors = Array.isArray(p.clearedFloors)
      ? Array.from(
          new Set(
            p.clearedFloors.filter(
              (f): f is number => typeof f === 'number' && f >= 1 && f <= MAX_FLOOR,
            ),
          ),
        ).sort((a, b) => a - b)
      : [];
    const maxCleared = clearedFloors.length ? Math.max(...clearedFloors) : 0;
    const unlockedFloor = Math.max(
      1,
      Math.min(
        MAX_FLOOR,
        typeof p.unlockedFloor === 'number' && Number.isFinite(p.unlockedFloor)
          ? Math.floor(p.unlockedFloor)
          : 1,
      ),
      Math.min(MAX_FLOOR, maxCleared + 1),
    );
    const achievements = Array.isArray(p.achievements)
      ? p.achievements.filter((a): a is string => typeof a === 'string')
      : [];
    const st = (p.stats ?? {}) as Record<string, unknown>;

    const profile: ProfileData = {
      walletUpdatedAt: (typeof p.shards === 'number' && p.shards > 100000000) ? 0 : (typeof p.walletUpdatedAt === 'number' && Number.isFinite(p.walletUpdatedAt) ? p.walletUpdatedAt : 0),
      shards: (typeof p.shards === 'number' && p.shards > 100000000) ? 0 : Math.min(100000000, (typeof p.shards === 'number' && p.shards >= 0 ? Math.floor(p.shards) : 0) + refund),
      totalShardsEarned:
        (typeof p.shards === 'number' && p.shards > 100000000)
          ? 0
          : (typeof p.totalShardsEarned === 'number' && p.totalShardsEarned >= 0
            ? Math.min(100000000, Math.floor(p.totalShardsEarned))
            : 0),
      unlockedFloor,
      clearedFloors,
      arrow,
      skills,
      ultimates,
      equippedSkills,
      equippedUltimate,
      skin,
      ownedSkins,
      shopCurrency,
      achievements,
      stats: {
        totalKills: levelOf(st.totalKills, 1e9),
        totalMotes: levelOf(st.totalMotes, 1e9),
        slicedBullets: levelOf(st.slicedBullets, 1e9),
        bestChain: levelOf(st.bestChain, 1e9),
        maxMult: Math.max(1, levelOf(st.maxMult, 1e9)),
        flawlessFloors: levelOf(st.flawlessFloors, 1e9),
        bossKills: levelOf(st.bossKills, 1e9),
      },
    };

    const granted = grantBossSkills(profile);
    if (refund > 0 || granted.length > 0) saveProfile(profile);
    // The server cache is signed. A direct console edit changes the JSON but
    // not the signature, so the profile is discarded and refetched.
    if (cache.isServerManaged() && !serverProfileConsistent(profile)) {
      write(STORAGE_KEYS.profile, JSON.stringify(base));
      cache.clearSignature();
      return base;
    }
    return profile;
  } catch {
    return base;
  }
}

export function saveProfile(p: ProfileData): void {
  p.walletUpdatedAt = Date.now();
  const raw = JSON.stringify(p);
  write(STORAGE_KEYS.profile, raw);
  // Re-sign changes made by the game itself. Edits made straight in the
  // console never pass through here, so their signature stays stale.
  if (cache.isServerManaged()) void cache.signProfile(raw);
}

// ---------------------------------------------------------------- server profile

export interface ServerProfilePayload {
  profile: {
    shards: number;
    totalShardsEarned: number;
    shopCurrency: number;
    unlockedFloor: number;
    clearedFloors: number[];
    bestScore: number;
    stats?: Record<string, number>;
    equippedSkills: string[];
    equippedUltimate: string | null;
    skin: string;
    ownedSkins: string[];
    achievements: string[];
    walletUpdatedAt: number;
  };
  upgrades: Record<string, number>;
  cacheKey?: string | null;
}

function clampLevel(value: number | undefined, max: number): number {
  return Math.max(0, Math.min(max, Math.floor(value ?? 0)));
}

/** Shards the current upgrade levels could have cost. Used as a cross-check. */
function spentOnUpgrades(p: ProfileData): number {
  let spent = 0;
  for (const u of ARROW_UPGRADES) {
    const lv = p.arrow[u.id] || 0;
    for (let i = 0; i < lv; i += 1) spent += upgradeCost(u, i);
  }
  // Level 1 of a skill/ultimate is a free boss or skin grant.
  for (const s of SKILLS) {
    const lv = p.skills[s.id as SkillId] || 0;
    for (let i = 1; i < lv; i += 1) spent += upgradeCost(s, i);
  }
  for (const u of ULTIMATES) {
    const lv = p.ultimates[u.id as UltimateId] || 0;
    for (let i = 1; i < lv; i += 1) spent += upgradeCost(u, i);
  }
  return spent;
}

/** Catches impossible local states even before the signature check finishes. */
export function serverProfileConsistent(p: ProfileData): boolean {
  const maxCleared = p.clearedFloors.length ? Math.max(...p.clearedFloors) : 0;
  if (p.unlockedFloor > Math.min(MAX_FLOOR, maxCleared + 1)) return false;
  if (p.totalShardsEarned > 100000000) return false;
  // A small tolerance absorbs legacy imports; a free maxed save exceeds it by far.
  if (spentOnUpgrades(p) > p.totalShardsEarned + 1000) return false;
  return true;
}

/** Replaces the local cache with the server's authoritative profile. */
export function applyServerProfile(payload: ServerProfilePayload): ProfileData {
  const src = payload.profile;
  const base = createDefaultProfile();

  const arrow = { ...base.arrow };
  for (const u of ARROW_UPGRADES) {
    arrow[u.id] = clampLevel(payload.upgrades[`arrow:${u.id}`], u.maxLevel);
  }
  const skills = { ...base.skills };
  for (const s of SKILLS) {
    skills[s.id as SkillId] = clampLevel(payload.upgrades[`skill:${s.id}`], s.maxLevel);
  }
  const ultimates = { ...base.ultimates };
  for (const u of ULTIMATES) {
    ultimates[u.id as UltimateId] = clampLevel(payload.upgrades[`ultimate:${u.id}`], u.maxLevel);
  }

  const validSkins = new Set(SKINS.map((s) => s.id));
  const ownedSkins = Array.from(
    new Set(src.ownedSkins.filter((id) => validSkins.has(id))),
  );
  if (!ownedSkins.includes('default')) ownedSkins.unshift('default');
  const skin = validSkins.has(src.skin) && ownedSkins.includes(src.skin) ? src.skin : 'default';

  const equippedSkills = src.equippedSkills
    .filter((id): id is SkillId => isSkillId(id) && skills[id] > 0)
    .slice(0, MAX_SKILL_SLOTS);
  let equippedUltimate: UltimateId | null = null;
  if (src.equippedUltimate && isUltimateId(src.equippedUltimate) && ultimates[src.equippedUltimate] > 0) {
    equippedUltimate = src.equippedUltimate;
  }
  if (!equippedUltimate) equippedUltimate = ultimateForSkin(skin);

  const clearedFloors = Array.from(
    new Set(
      src.clearedFloors.filter(
        (f): f is number => typeof f === 'number' && Number.isInteger(f) && f >= 1 && f <= MAX_FLOOR,
      ),
    ),
  ).sort((a, b) => a - b);
  const maxCleared = clearedFloors.length ? Math.max(...clearedFloors) : 0;
  const unlockedFloor = Math.max(
    1,
    Math.min(MAX_FLOOR, Math.floor(src.unlockedFloor) || 1),
    Math.min(MAX_FLOOR, maxCleared + 1),
  );

  const st = src.stats ?? {};
  const stat = (v: unknown, fallback = 0) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.floor(v)) : fallback;

  const profile: ProfileData = {
    walletUpdatedAt: stat(src.walletUpdatedAt, Date.now()),
    shards: Math.min(100000000, Math.max(0, Math.floor(src.shards) || 0)),
    totalShardsEarned: Math.min(100000000, Math.max(0, Math.floor(src.totalShardsEarned) || 0)),
    unlockedFloor,
    clearedFloors,
    arrow,
    skills,
    ultimates,
    equippedSkills,
    equippedUltimate,
    skin,
    ownedSkins,
    shopCurrency: Math.min(100000, Math.max(0, Math.floor(src.shopCurrency) || 0)),
    achievements: Array.isArray(src.achievements)
      ? src.achievements.filter((a): a is string => typeof a === 'string')
      : [],
    stats: {
      totalKills: stat(st.totalKills),
      totalMotes: stat(st.totalMotes),
      slicedBullets: stat(st.slicedBullets),
      bestChain: stat(st.bestChain),
      maxMult: Math.max(1, stat(st.maxMult, 1)),
      flawlessFloors: stat(st.flawlessFloors),
      bossKills: stat(st.bossKills),
    },
  };

  cache.saveCacheKey(payload.cacheKey ?? null);
  cache.markServerManaged();

  const s = loadSettings();
  saveSettings({
    ...s,
    bestScore: Math.max(0, Math.floor(src.bestScore) || 0),
    bestFloor: Math.max(1, unlockedFloor - 1),
    selectedFloor: Math.max(1, Math.min(unlockedFloor, s.selectedFloor || 1)),
  });
  saveProfile(profile);
  return profile;
}

/** Verifies the signed cache before the first server fetch. */
export async function verifyServerCache(): Promise<boolean> {
  if (!cache.isServerManaged()) return true;
  const raw = read(STORAGE_KEYS.profile);
  if (!raw) return true;
  const ok = await cache.verifyProfile(raw);
  if (!ok) {
    const base = createDefaultProfile();
    write(STORAGE_KEYS.profile, JSON.stringify(base));
    cache.clearSignature();
  }
  return ok;
}

// ---------------------------------------------------------------- server purchase bridge

/** What the UI did locally; the authoritative copy is requested from the server. */
export type ServerAction = { kind: 'upgrade' | 'item' | 'equip'; id: string };
let serverActionHandler: ((action: ServerAction) => void) | null = null;

export function setServerActionHandler(fn: ((action: ServerAction) => void) | null): void {
  serverActionHandler = fn;
}

function notifyServer(action: ServerAction): void {
  serverActionHandler?.(action);
}

/** Shop purchases are made against the latest saved wallet, then saved atomically. */
export function buySkin(id: string): { ok: boolean; profile: ProfileData } {
  const p = loadProfile();
  const skin = SKINS.find((s) => s.id === id);
  if (!skin || p.ownedSkins.includes(id) || p.stats.bossKills < skin.unlockBosses || p.shopCurrency < skin.cost) {
    return { ok: false, profile: p };
  }
  p.shopCurrency -= skin.cost;
  p.ownedSkins.push(id);
  p.skin = id;
  p.ultimates[skin.ultimateId] = Math.max(1, p.ultimates[skin.ultimateId]);
  p.equippedUltimate = skin.ultimateId;
  saveProfile(p);
  notifyServer({ kind: 'item', id });
  return { ok: true, profile: p };
}

export function equipSkin(id: string): { ok: boolean; profile: ProfileData } {
  const p = loadProfile();
  if (!p.ownedSkins.includes(id) || !SKINS.some((s) => s.id === id)) return { ok: false, profile: p };
  p.skin = id;
  p.equippedUltimate = ultimateForSkin(id);
  saveProfile(p);
  notifyServer({ kind: 'item', id });
  return { ok: true, profile: p };
}

const TOME_COSTS: Partial<Record<SkillId, number>> = {
  rift_step: 10,
  quantum_guard: 12,
  iron_will: 14,
  abyss_heart: 20,
};

export function buySkillTome(id: SkillId): { ok: boolean; profile: ProfileData } {
  const p = loadProfile();
  const cost = TOME_COSTS[id];
  if (cost === undefined || p.skills[id] > 0 || p.shopCurrency < cost) {
    return { ok: false, profile: p };
  }
  p.shopCurrency -= cost;
  p.skills[id] = 1;
  saveProfile(p);
  notifyServer({ kind: 'item', id });
  return { ok: true, profile: p };
}

export function upgradeArrowStat(id: ArrowStatId): {
  ok: boolean;
  profile: ProfileData;
  newlyUnlocked: AchievementDef[];
} {
  const p = loadProfile();
  const def = getArrowUpgrade(id);
  const lv = p.arrow[id] || 0;
  if (lv >= def.maxLevel) return { ok: false, profile: p, newlyUnlocked: [] };
  const cost = upgradeCost(def, lv);
  if (p.shards < cost) return { ok: false, profile: p, newlyUnlocked: [] };

  p.shards -= cost;
  p.arrow[id] = lv + 1;
  const { newlyUnlocked } = evaluateAchievements(p);
  saveProfile(p);
  notifyServer({ kind: 'upgrade', id });
  return { ok: true, profile: p, newlyUnlocked };
}

function levelUp(def: SkillDef, levels: Record<string, number>, p: ProfileData): boolean {
  const lv = levels[def.id] || 0;
  // Level 1 is granted by defeating the boss; it can never be bought.
  if (lv < 1 || lv >= def.maxLevel) return false;
  const cost = upgradeCost(def, lv);
  if (p.shards < cost) return false;
  p.shards -= cost;
  levels[def.id] = lv + 1;
  return true;
}

/** Upgrades an earned skill. Returns the new profile and any achievements unlocked. */
export function upgradeSkill(id: SkillId): {
  ok: boolean;
  profile: ProfileData;
  newlyUnlocked: AchievementDef[];
} {
  const p = loadProfile();
  if (!levelUp(getSkillDef(id), p.skills, p)) return { ok: false, profile: p, newlyUnlocked: [] };
  const { newlyUnlocked } = evaluateAchievements(p);
  saveProfile(p);
  notifyServer({ kind: 'upgrade', id });
  return { ok: true, profile: p, newlyUnlocked };
}

export function upgradeUltimate(id: UltimateId): {
  ok: boolean;
  profile: ProfileData;
  newlyUnlocked: AchievementDef[];
} {
  const p = loadProfile();
  if (!levelUp(getUltimateDef(id), p.ultimates, p)) return { ok: false, profile: p, newlyUnlocked: [] };
  const { newlyUnlocked } = evaluateAchievements(p);
  saveProfile(p);
  notifyServer({ kind: 'upgrade', id });
  return { ok: true, profile: p, newlyUnlocked };
}

/** Equips or unequips a skill. With three already equipped, the oldest one makes room. */
export function toggleEquipSkill(id: SkillId): ProfileData {
  const p = loadProfile();
  if (!(p.skills[id] > 0)) return p;
  if (p.equippedSkills.includes(id)) {
    p.equippedSkills = p.equippedSkills.filter((s) => s !== id);
  } else {
    if (p.equippedSkills.length >= MAX_SKILL_SLOTS) p.equippedSkills = p.equippedSkills.slice(1);
    p.equippedSkills = [...p.equippedSkills, id];
  }
  saveProfile(p);
  notifyServer({ kind: 'equip', id });
  return p;
}

/** Equips one ultimate. Choosing another simply replaces it. */
export function equipUltimate(id: UltimateId): ProfileData {
  const p = loadProfile();
  if (!(p.ultimates[id] > 0)) return p;
  p.equippedUltimate = id;
  saveProfile(p);
  notifyServer({ kind: 'equip', id });
  return p;
}

export interface FloorOutcomeReport {
  profile: ProfileData;
  newSkills: SkillDef[];
  firstClear: boolean;
  breakdown: ReturnType<typeof computeFloorShardBreakdown>;
  newlyUnlocked: AchievementDef[];
  achievementShards: number;
  totalShardsGained: number;
}

/** Commits a Floor Clear or Floor Failure to the profile, awards Shards + Achievements, and unlocks the next floor. */
export function commitFloorOutcome(opts: {
  floor: number;
  cleared: boolean;
  flawless: boolean;
  wasBoss: boolean;
  wasMiniBoss: boolean;
  kills: number;
  motes: number;
  slicedBullets: number;
  /** health removed from bosses this attempt; pays out even when the floor is lost */
  bossDamage?: number;
  bestChain: number;
  maxMult: number;
}): FloorOutcomeReport {
  const p = loadProfile();
  const newlyCleared = opts.cleared && !p.clearedFloors.includes(opts.floor);

  if (opts.cleared) {
    if (newlyCleared) {
      p.clearedFloors = [...p.clearedFloors, opts.floor].sort((a, b) => a - b);
    }
    p.unlockedFloor = Math.max(p.unlockedFloor, Math.min(MAX_FLOOR, opts.floor + 1));
    if (opts.flawless) p.stats.flawlessFloors += 1;
    if (opts.wasBoss || opts.wasMiniBoss) p.stats.bossKills += 1;
  }

  p.stats.totalKills += opts.kills;
  p.stats.totalMotes += opts.motes;
  p.stats.slicedBullets += opts.slicedBullets;
  if (opts.bestChain > p.stats.bestChain) p.stats.bestChain = opts.bestChain;
  if (opts.maxMult > p.stats.maxMult) p.stats.maxMult = opts.maxMult;

  const breakdown = computeFloorShardBreakdown({
    floor: opts.floor,
    cleared: opts.cleared,
    firstClear: opts.cleared, // retries also earn the clear bonus
    flawless: opts.flawless,
    wasBoss: opts.wasBoss,
    wasMiniBoss: opts.wasMiniBoss,
    kills: opts.kills,
    motes: opts.motes,
    bestChain: opts.bestChain,
  });

  p.shards += breakdown.subtotal;
  p.totalShardsEarned += breakdown.subtotal;

  // Shop currency (cores): earned from boss defeats, including retries.
  if (opts.cleared && (opts.wasBoss || opts.wasMiniBoss)) {
    p.shopCurrency += opts.wasBoss ? 3 : 2;
  }

  // Every level boss defeat grants its own skill or ultimate, free at Level 1.
  const newSkills = grantBossSkills(p);

  // Boss clears unlock skins for purchase in the shop; ownership is recorded there.
  if (!p.equippedUltimate) p.equippedUltimate = ultimateForSkin(p.skin);

  const { newlyUnlocked, rewardShards } = evaluateAchievements(p, {
    floor: opts.floor,
    cleared: opts.cleared,
    flawless: opts.flawless,
    wasBoss: opts.wasBoss,
    wasMiniBoss: opts.wasMiniBoss,
    bestChainOnFloor: opts.bestChain,
    maxMultOnFloor: opts.maxMult,
  });

  recordBestFloor(p.unlockedFloor);
  saveProfile(p);

  return {
    profile: p,
    newSkills,
    firstClear: newlyCleared,
    breakdown,
    newlyUnlocked,
    achievementShards: rewardShards,
    totalShardsGained: breakdown.subtotal + rewardShards,
  };
}

// ---------------------------------------------------------------- cloud save (Tier 1 cross-device progress sync)

export interface CloudSave {
  walletUpdatedAt?: number;
  bestScore: number;
  bestFloor: number;
  selectedFloor: number;
  unlockedFloor: number;
  clearedFloors: number[];
  shards: number;
  totalShardsEarned: number;
  arrow: Record<string, number>;
  skills: Record<string, number>;
  ultimates: Record<string, number>;
  equippedSkills: string[];
  equippedUltimate: string | null;
  skin?: string;
  ownedSkins?: string[];
  shopCurrency?: number;
  achievements: string[];
  stats?: {
    totalKills: number;
    totalMotes: number;
    slicedBullets: number;
    bestChain: number;
    maxMult: number;
    flawlessFloors: number;
    bossKills: number;
  };
  onboarded?: boolean;
  tutorial?: boolean;
}

function mergeNumMap(a: Record<string, number>, b?: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = { ...a };
  if (b) for (const k of Object.keys(b)) out[k] = Math.max(out[k] ?? 0, (b[k] as number) ?? 0);
  return out;
}

/** Serializes the device's current progress for upload to the shared board. */
export function snapshotSave(): CloudSave {
  const s = loadSettings();
  const p = loadProfile();
  return {
    walletUpdatedAt: p.walletUpdatedAt,
    bestScore: s.bestScore,
    bestFloor: s.bestFloor,
    selectedFloor: s.selectedFloor,
    unlockedFloor: p.unlockedFloor,
    clearedFloors: [...p.clearedFloors],
    shards: p.shards,
    totalShardsEarned: p.totalShardsEarned,
    arrow: { ...p.arrow },
    skills: { ...p.skills },
    ultimates: { ...p.ultimates },
    equippedSkills: [...p.equippedSkills],
    equippedUltimate: p.equippedUltimate,
    skin: p.skin,
    ownedSkins: [...p.ownedSkins],
    shopCurrency: p.shopCurrency,
    achievements: [...p.achievements],
    stats: { ...p.stats },
    onboarded: s.onboarded,
    tutorial: s.tutorial,
  };
}

/** Merges a cloud save into local storage, taking the best of each side. */
export function applySave(save: CloudSave | null | undefined): void {
  if (!save || typeof save !== 'object') return;
  const s = loadSettings();
  const nextSettings: Settings = {
    ...s,
    bestScore: Math.max(s.bestScore, typeof save.bestScore === 'number' ? save.bestScore : 0),
    bestFloor: Math.max(s.bestFloor, typeof save.bestFloor === 'number' ? save.bestFloor : 1),
    selectedFloor:
      typeof save.selectedFloor === 'number' && Number.isFinite(save.selectedFloor)
        ? Math.max(1, Math.min(MAX_FLOOR, Math.floor(save.selectedFloor)))
        : s.selectedFloor,
    onboarded: s.onboarded || !!save.onboarded,
    tutorial: s.tutorial || !!save.tutorial,
  };
  saveSettings(nextSettings);

  const p = loadProfile();
  const remoteWalletNewer = typeof save.walletUpdatedAt === 'number' && Number.isFinite(save.walletUpdatedAt) && save.walletUpdatedAt > p.walletUpdatedAt;
  const merged: ProfileData = {
    ...p,
    shards: (p.shards === 0 && typeof save.shards === 'number' && save.shards > 0)
      ? save.shards
      : remoteWalletNewer
        ? Math.max(0, save.shards || 0)
        : p.walletUpdatedAt > 0
          ? Math.max(p.shards, typeof save.shards === 'number' ? save.shards : 0)
          : Math.max(p.shards, typeof save.shards === 'number' ? save.shards : 0),
    totalShardsEarned: Math.max(
      p.totalShardsEarned,
      typeof save.totalShardsEarned === 'number' ? save.totalShardsEarned : 0,
    ),
    unlockedFloor: Math.max(p.unlockedFloor, typeof save.unlockedFloor === 'number' ? save.unlockedFloor : 1),
    clearedFloors: Array.from(
      new Set([...p.clearedFloors, ...(Array.isArray(save.clearedFloors) ? save.clearedFloors.filter((f) => typeof f === 'number') : [])]),
    ).sort((a, b) => a - b),
    arrow: mergeNumMap(p.arrow, save.arrow) as ProfileData['arrow'],
    skills: mergeNumMap(p.skills, save.skills) as ProfileData['skills'],
    ultimates: mergeNumMap(p.ultimates, save.ultimates) as ProfileData['ultimates'],
    equippedSkills:
      Array.isArray(save.equippedSkills) && save.equippedSkills.length > 0
        ? (save.equippedSkills.filter((s): s is string => typeof s === 'string') as ProfileData['equippedSkills'])
        : p.equippedSkills,
    equippedUltimate:
      typeof save.equippedUltimate === 'string' || save.equippedUltimate === null
        ? (save.equippedUltimate as ProfileData['equippedUltimate'])
        : p.equippedUltimate,
    skin: typeof save.skin === 'string' && SKINS.some((skin) => skin.id === save.skin) &&
      (p.ownedSkins.includes(save.skin) || (Array.isArray(save.ownedSkins) && save.ownedSkins.includes(save.skin)))
      ? save.skin
      : p.skin,
    ownedSkins: Array.from(new Set([...p.ownedSkins, ...(Array.isArray(save.ownedSkins) ? save.ownedSkins.filter((s): s is string => typeof s === 'string') : [])])),
    shopCurrency: remoteWalletNewer ? Math.max(0, save.shopCurrency || 0) : p.walletUpdatedAt > 0 ? p.shopCurrency : Math.max(p.shopCurrency, typeof save.shopCurrency === 'number' ? save.shopCurrency : 0),
    achievements: Array.from(new Set([...p.achievements, ...(Array.isArray(save.achievements) ? save.achievements.filter((a) => typeof a === 'string') : [])])),
    stats: save.stats && typeof save.stats === 'object' ? {
      totalKills: Math.max(p.stats.totalKills, save.stats.totalKills ?? 0),
      totalMotes: Math.max(p.stats.totalMotes, save.stats.totalMotes ?? 0),
      slicedBullets: Math.max(p.stats.slicedBullets, save.stats.slicedBullets ?? 0),
      bestChain: Math.max(p.stats.bestChain, save.stats.bestChain ?? 0),
      maxMult: Math.max(p.stats.maxMult, save.stats.maxMult ?? 1),
      flawlessFloors: Math.max(p.stats.flawlessFloors, save.stats.flawlessFloors ?? 0),
      bossKills: Math.max(p.stats.bossKills, save.stats.bossKills ?? 0),
    } : p.stats,
  };
  const maxCleared = merged.clearedFloors.length ? Math.max(...merged.clearedFloors) : 0;
  merged.unlockedFloor = Math.max(merged.unlockedFloor, Math.min(MAX_FLOOR, maxCleared + 1));
  // Local storage is untrusted: re-clamp every upgrade from either source.
  for (const u of ARROW_UPGRADES) merged.arrow[u.id] = Math.max(0, Math.min(u.maxLevel, Math.floor(merged.arrow[u.id] || 0)));
  for (const skill of SKILLS) merged.skills[skill.id as SkillId] = Math.max(0, Math.min(skill.maxLevel, Math.floor(merged.skills[skill.id as SkillId] || 0)));
  for (const ult of ULTIMATES) merged.ultimates[ult.id as UltimateId] = Math.max(0, Math.min(ult.maxLevel, Math.floor(merged.ultimates[ult.id as UltimateId] || 0)));
  merged.shopCurrency = Math.min(100000, Math.max(0, Math.floor(merged.shopCurrency || 0)));
  merged.shards = Math.min(100000000, Math.max(0, Math.floor(merged.shards || 0)));
  merged.totalShardsEarned = Math.min(100000000, Math.max(merged.shards, Math.floor(merged.totalShardsEarned || 0)));
  // Ensure skins and their ultimates are granted from merged boss progress.
  // Preserve purchases from either save. Boss milestones only make skins available.
  for (const skinId of merged.ownedSkins) {
    const ult = ultimateForSkin(skinId);
    if (merged.ultimates[ult] <= 0) merged.ultimates[ult] = 1;
  }
  if (!merged.equippedUltimate) merged.equippedUltimate = ultimateForSkin(merged.skin);
  saveProfile(merged);
}

export { SKILLS, ULTIMATES };
