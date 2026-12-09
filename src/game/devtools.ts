import { MAX_FLOOR } from './config';
import {
  ARROW_UPGRADES,
  SKILLS,
  SKINS,
  ULTIMATES,
  type ProfileData,
} from './progression';
import { loadProfile, loadSettings, saveProfile, saveSettings } from './storage';

/**
 * Development-only save builder. It never talks to Supabase; it only writes the
 * local profile. Production builds do not include the menu button that calls it.
 */
export function applyDevTools(): { profile: ProfileData; settings: ReturnType<typeof loadSettings> } {
  const profile = loadProfile();
  profile.shards = 100_000_000;
  profile.totalShardsEarned = 100_000_000;
  profile.shopCurrency = 100_000;
  profile.unlockedFloor = MAX_FLOOR;
  profile.clearedFloors = Array.from({ length: MAX_FLOOR }, (_, i) => i + 1);
  for (const upgrade of ARROW_UPGRADES) profile.arrow[upgrade.id] = upgrade.maxLevel;
  for (const skill of SKILLS) profile.skills[skill.id as keyof ProfileData['skills']] = skill.maxLevel;
  for (const ultimate of ULTIMATES) profile.ultimates[ultimate.id as keyof ProfileData['ultimates']] = ultimate.maxLevel;
  profile.equippedSkills = SKILLS.slice(0, 3).map((skill) => skill.id) as ProfileData['equippedSkills'];
  profile.equippedUltimate = ULTIMATES[0].id as ProfileData['equippedUltimate'];
  profile.ownedSkins = SKINS.map((skin) => skin.id);
  profile.skin = profile.ownedSkins[profile.ownedSkins.length - 1];
  profile.stats.bossKills = Math.max(profile.stats.bossKills, 40);
  saveProfile(profile);

  const settings = { ...loadSettings(), selectedFloor: MAX_FLOOR, bestFloor: MAX_FLOOR };
  saveSettings(settings);
  return { profile, settings };
}
