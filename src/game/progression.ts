import { MAX_FLOOR, PLAYER } from './config';

// ---------------------------------------------------------------- types

export type ArrowStatId = 'edge' | 'thruster' | 'hull' | 'wings' | 'magnet' | 'breaker' | 'force' | 'precision' | 'overcharge' | 'overdrive' | 'capacitor' | 'aegis' | 'aerodynamics' | 'siphon' | 'shred';

export type SkillId =
  | 'arc_chain'
  | 'seeker_wisps'
  | 'afterburn'
  | 'shadow_step'
  | 'time_dilation'
  | 'molten_heart'
  | 'tidal_guard'
  | 'phoenix_rebirth'
  | 'railstorm'
  | 'eclipse_heart'
  | 'rift_step'
  | 'quantum_guard'
  | 'iron_will'
  | 'void_siphon'
  | 'storm_call'
  | 'frost_aura'
  | 'blood_pact'
  | 'crystal_shield'
  | 'shadow_cloak'
  | 'abyss_heart';

export type UltimateId = 'ult_starfall' | 'ult_singularity' | 'ult_cathedral' | 'ult_judgement' | 'ult_rift' | 'ult_chronos' | 'ult_apocalypse' | 'ult_omega' | 'ult_phase' | 'ult_teleport';

export interface ArrowUpgradeDef {
  id: ArrowStatId;
  name: string;
  short: string;
  summary: string;
  category: 'health' | 'attack' | 'defence';
  color: string;
  maxLevel: number;
  costs: readonly number[];
  describe: (lv: number) => string;
}

export interface SkillDef {
  id: SkillId | UltimateId;
  name: string;
  slot: 'skill' | 'ultimate';
  tag: string;
  color: string;
  maxLevel: number;
  /** the level boss on this floor grants the skill, free at Level 1 */
  unlockFloor: number;
  /** costs[0] is the free grant; costs[1..4] are the Level 2..5 upgrades */
  costs: readonly number[];
  summary: string;
  describeLevel: (lv: number) => string;
  cooldown?: (lv: number) => number;
}

export interface AchievementDef {
  id: string;
  name: string;
  desc: string;
  reward: number;
  check: (p: ProfileData, ctx?: FloorEvalContext) => { unlocked: boolean; progress?: string };
}

export interface ProfileData {
  walletUpdatedAt: number;
  shards: number;
  totalShardsEarned: number;
  unlockedFloor: number;
  clearedFloors: number[];
  arrow: Record<ArrowStatId, number>;
  skills: Record<SkillId, number>;
  ultimates: Record<UltimateId, number>;
  /** up to three skills travel with the player */
  equippedSkills: SkillId[];
  /** separate shop currency earned from boss defeats */
  shopCurrency: number;
  /** one ultimate, changeable at any time */
  equippedUltimate: UltimateId | null;
  /** selected cosmetic skin id */
  skin: string;
  /** owned cosmetic skin ids */
  ownedSkins: string[];
  achievements: string[];
  stats: {
    totalKills: number;
    totalMotes: number;
    slicedBullets: number;
    bestChain: number;
    maxMult: number;
    flawlessFloors: number;
    bossKills: number;
  };
}

export interface FloorEvalContext {
  floor: number;
  cleared: boolean;
  flawless: boolean;
  wasBoss: boolean;
  wasMiniBoss: boolean;
  bestChainOnFloor: number;
  maxMultOnFloor: number;
}

export interface ComputedPlayerStats {
  maxHp: number;
  maxCharges: number;
  recharge: number;
  speedMul: number;
  dashSpeedMul: number;
  slashDamage: number;
  slashReachBonus: number;
  magnetRadius: number;
  moteChargeGain: number;
  goldChance: number;
  hurtInvuln: number;
  breakerBlastR: number;
  breakerBlastDmg: number;
  armorPierceFrac: number;
  visualTier: number;
}

export const MAX_SKILL_SLOTS = 3;

// ---------------------------------------------------------------- arrow upgrades

export const ARROW_UPGRADES: readonly ArrowUpgradeDef[] = [
  {
    id: 'edge',
    name: 'BLADE EDGE',
    short: 'Slash Damage',
    summary: 'Increases slash damage.',
    category: 'attack',
    color: '#f59e0b',
    maxLevel: 12,
    costs: [65, 110, 185, 280, 410, 575, 800, 1090],
    describe: (lv) => `${(1 + lv * 0.35).toFixed(2)}× slash damage`,
  },
  {
    id: 'thruster',
    name: 'THRUSTER CORE',
    short: 'Dash & Cooldown',
    summary: 'Adds dash charges and shortens recharge.',
    category: 'defence',
    color: '#ea580c',
    maxLevel: 12,
    costs: [70, 130, 215, 310, 455, 640, 895, 1200],
    describe: (lv) => {
      const charges = 3 + (lv >= 3 ? 1 : 0) + (lv >= 7 ? 1 : 0);
      const cd = (PLAYER.recharge * Math.pow(0.92, lv)).toFixed(2);
      return `${charges} dashes · ${cd}s recharge`;
    },
  },
  {
    id: 'hull',
    name: 'HULL PLATING',
    short: 'Max Lives',
    summary: 'Increases max lives and grace time.',
    category: 'health',
    color: '#f87171',
    maxLevel: 8,
    costs: [105, 210, 370, 590, 895],
    describe: (lv) => `${3 + lv} max lives · ${(PLAYER.hurtInvuln + lv * 0.12).toFixed(2)}s grace`,
  },
  {
    id: 'wings',
    name: 'WINGSPAN',
    short: 'Reach & Speed',
    summary: 'Increases slash reach and flight speed.',
    category: 'attack',
    color: '#fbbf24',
    maxLevel: 12,
    costs: [55, 105, 170, 255, 375, 530, 735, 1010],
    describe: (lv) => `+${lv * 3}u slash width · +${lv * 4}% flight speed`,
  },
  {
    id: 'magnet',
    name: 'STARLIGHT CORE',
    short: 'Mote Pull & Charge',
    summary: 'Improves mote pull, charge gain, and gold chance.',
    category: 'defence',
    color: '#22d3ee',
    maxLevel: 12,
    costs: [55, 95, 160, 240, 350, 495, 690, 945],
    describe: (lv) => `${125 + lv * 28}u pull · +${Math.round((0.25 + lv * 0.04) * 100)}% dash/mote`,
  },
  {
    id: 'breaker',
    name: 'ARMOR BREAKER',
    short: 'Pierce & Blast',
    summary: 'Adds pierce shockwave and armor bleed.',
    category: 'attack',
    color: '#9ec5ff',
    maxLevel: 12,
    costs: [80, 150, 255, 400, 600, 865],
    describe: (lv) =>
      lv === 0
        ? 'No pierce shockwave yet'
        : `${90 + lv * 22}u shockwave · ${Math.min(100, lv * 18)}% armor bleed`,
  },
  {
    id: 'force',
    name: 'FORCE CORE',
    short: 'Slash Force',
    summary: 'Adds slash damage and knockback.',
    category: 'attack',
    color: '#f97316',
    maxLevel: 12,
    costs: [75, 135, 220, 320, 465, 660, 920, 1250],
    describe: (lv) => `+${lv * 15}% slash damage · heavier knockback`,
  },
  {
    id: 'precision',
    name: 'FOCUS LENS',
    short: 'Slash Reach',
    summary: 'Increases slash reach and aim tightness.',
    category: 'attack',
    color: '#a78bfa',
    maxLevel: 12,
    costs: [60, 115, 190, 285, 420, 595, 830, 1140],
    describe: (lv) => `+${lv * 2}u slash width · tighter aim`,
  },
  {
    id: 'overcharge',
    name: 'OVERCHARGE COIL',
    short: 'Mote Charge',
    summary: 'Improves mote charge gain and pull radius.',
    category: 'defence',
    color: '#34d399',
    maxLevel: 12,
    costs: [55, 100, 170, 250, 365, 515, 720, 990],
    describe: (lv) => `+${Math.round(lv * 3)}% mote charge · +${lv * 12}u pull`,
  },
  {
    id: 'overdrive',
    name: 'OVERDRIVE EDGE',
    short: 'Slash Power',
    summary: 'Adds extra slash damage.',
    category: 'attack',
    color: '#f97316',
    maxLevel: 12,
    costs: [70, 120, 190, 280, 400, 560, 760, 1000, 1300, 1650, 2050, 2500],
    describe: (lv) => `+${lv * 5}% slash damage`,
  },
  {
    id: 'capacitor',
    name: 'DASH CAPACITOR',
    short: 'Extra Dashes',
    summary: 'Grants extra dash charges at higher levels.',
    category: 'defence',
    color: '#0ea5e9',
    maxLevel: 12,
    costs: [75, 125, 195, 290, 410, 575, 785, 1030, 1330, 1680, 2080, 2530],
    describe: (lv) => `+${Math.floor(lv / 4)} dash charge${Math.floor(lv / 4) === 1 ? '' : 's'}`,
  },
  {
    id: 'aegis',
    name: 'AEGIS PLATING',
    short: 'HP & Grace',
    summary: 'Increases max HP and grace time.',
    category: 'health',
    color: '#34d399',
    maxLevel: 8,
    costs: [80, 135, 205, 300, 425, 590, 800, 1045, 1345, 1700, 2105, 2560],
    describe: (lv) => `+${Math.floor(lv / 2)} max HP · +${(lv * 0.05).toFixed(2)}s grace`,
  },
  {
    id: 'aerodynamics',
    name: 'AERODYNAMICS',
    short: 'Flight Speed',
    summary: 'Increases flight and dash speed.',
    category: 'defence',
    color: '#fbbf24',
    maxLevel: 12,
    costs: [65, 110, 175, 260, 375, 530, 725, 960, 1245, 1580, 1965, 2400],
    describe: (lv) => `+${lv * 2}% flight & dash speed`,
  },
  {
    id: 'siphon',
    name: 'MOTE SIPHON',
    short: 'Mote Charge',
    summary: 'Improves mote charge gain.',
    category: 'defence',
    color: '#a78bfa',
    maxLevel: 12,
    costs: [60, 105, 170, 250, 360, 510, 700, 930, 1210, 1540, 1920, 2350],
    describe: (lv) => `+${lv * 2}% mote charge`,
  },
  {
    id: 'shred',
    name: 'ARMOR SHRED',
    short: 'Armor Pierce',
    summary: 'Increases armor pierce.',
    category: 'attack',
    color: '#f87171',
    maxLevel: 12,
    costs: [85, 145, 215, 315, 445, 615, 825, 1075, 1375, 1725, 2125, 2575],
    describe: (lv) => `+${lv * 5}% armor pierce`,
  },
] as const;

// ---------------------------------------------------------------- skills (one per level boss, floors 10-90)

export const SKILLS: readonly SkillDef[] = [
  {
    id: 'arc_chain',
    name: 'ARC LIGHTNING',
    slot: 'skill',
    tag: 'CHAIN ZAP',
    color: '#6ce5ff',
    maxLevel: 10,
    unlockFloor: 10,
    costs: [0, 145, 240, 385, 575],
    summary: 'Every dash slash arcs chain lightning to nearby enemies, stripping armor and zapping swarms.',
    describeLevel: (lv) =>
      `Arcs to ${1 + Math.floor((lv + 1) / 2)} foes (${175 + lv * 22}u) · ${(0.7 + lv * 0.35).toFixed(2)} dmg`,
  },
  {
    id: 'seeker_wisps',
    name: 'SEEKER WISPS',
    slot: 'skill',
    tag: 'ORBITAL GUARD',
    color: '#ff92d0',
    maxLevel: 10,
    unlockFloor: 20,
    costs: [0, 175, 290, 450, 655],
    summary: 'Summons orbiting light wisps that intercept enemy plasma and zap foes while you fly.',
    describeLevel: (lv) => {
      const count = 1 + (lv >= 3 ? 1 : 0) + (lv >= 5 ? 1 : 0);
      return `${count} orbiting wisp${count > 1 ? 's' : ''} · ${(0.65 + lv * 0.3).toFixed(2)} zap dmg`;
    },
  },
  {
    id: 'afterburn',
    name: 'AFTERBURN WAKE',
    slot: 'skill',
    tag: 'PLASMA TRAIL',
    color: '#ea580c',
    maxLevel: 10,
    unlockFloor: 30,
    costs: [0, 210, 335, 510, 735],
    summary: 'Dashing leaves a blazing plasma ribbon behind your arrow that scorches pursuing enemies.',
    describeLevel: (lv) => `${(1.5 + lv * 0.25).toFixed(2)}s trail · ${(1.4 + lv * 0.65).toFixed(1)} burn DPS`,
  },
  {
    id: 'shadow_step',
    name: 'UMBRAL ECHO',
    slot: 'skill',
    tag: 'SHADOW BURST',
    color: '#cf6eff',
    maxLevel: 10,
    unlockFloor: 40,
    costs: [0, 240, 385, 575, 815],
    summary: 'Every dash ends in a shadow burst that cuts everything around you.',
    describeLevel: (lv) => `${90 + lv * 12}u burst · ${(1.5 + lv * 0.6).toFixed(1)} dmg after each dash`,
  },
  {
    id: 'time_dilation',
    name: 'TIME DILATION',
    slot: 'skill',
    tag: 'SLASH-TRIGGERED SLOW',
    color: '#4ff5c3',
    maxLevel: 10,
    unlockFloor: 0,
    costs: [0, 270, 430, 640, 895],
    summary: 'A successful dash slash slows all enemies and hostile shots. Recharges independently of your ultimate.',
    describeLevel: (lv) => `${(1.2 + lv * 0.2).toFixed(1)}s slow · ${12 - lv}s recharge`,
  },
  {
    id: 'molten_heart',
    name: 'MOLTEN HEART',
    slot: 'skill',
    tag: 'LAVA LANDING',
    color: '#ff7b3d',
    maxLevel: 10,
    unlockFloor: 60,
    costs: [0, 305, 480, 705, 975],
    summary: 'Every dash ends in a wide molten pool that burns pursuing enemies for several seconds.',
    describeLevel: (lv) => `${65 + lv * 7}u pool · ${(1.4 + lv * 0.4).toFixed(1)} DPS · ${(3 + lv * 0.25).toFixed(2)}s`,
  },
  {
    id: 'tidal_guard',
    name: 'TIDAL GUARD',
    slot: 'skill',
    tag: 'PLASMA RECYCLER',
    color: '#6b9eff',
    maxLevel: 10,
    unlockFloor: 70,
    costs: [0, 335, 530, 770, 1055],
    summary: 'Recycle plasma sliced by your dash into a new Energy Shield. Progress carries between dashes on the same floor.',
    describeLevel: (lv) => `Restore a shield every ${8 - lv} sliced bolts`,
  },
  {
    id: 'phoenix_rebirth',
    name: 'PHOENIX REBIRTH',
    slot: 'skill',
    tag: 'SECOND CHANCE',
    color: '#ff548e',
    maxLevel: 10,
    unlockFloor: 80,
    costs: [0, 370, 575, 830, 1135],
    summary: 'Survive one lethal hit per floor, restore lives, and release a bullet-clearing resurrection blast.',
    describeLevel: (lv) => `Once per floor · ${2 + Math.floor(lv / 2)} lives restored · ${3 + lv} blast dmg`,
  },
  {
    id: 'railstorm',
    name: 'RAILSTORM',
    slot: 'skill',
    tag: 'AUTO SALVO',
    color: '#b8dcff',
    maxLevel: 10,
    unlockFloor: 90,
    costs: [0, 400, 625, 895, 1215],
    summary: 'Twin piercing rails fire automatically at the nearest enemy, even while you line up a dash.',
    describeLevel: (lv) => `Every ${(3.2 - lv * 0.3).toFixed(1)}s · ${(2 + lv * 0.5).toFixed(1)} dmg per rail`,
  },
  {
    id: 'eclipse_heart',
    name: 'ECLIPSE HEART',
    slot: 'skill',
    tag: 'MULTIPLIER FLOOR',
    color: '#ffd86b',
    maxLevel: 10,
    unlockFloor: 0,
    costs: [0, 575, 865, 1185, 1535],
    summary: 'Your score multiplier no longer decays below a floor. Taking a hit still resets it.',
    describeLevel: (lv) => `Multiplier never decays below ×${Math.min(5, 1 + lv)}`,
  },
  { id: 'rift_step', name: 'RIFT STEP', slot: 'skill', tag: 'PHASE DASH', color: '#60a5fa', maxLevel: 10, unlockFloor: 110, costs: [0, 420, 650, 900, 1200], summary: 'Your dash briefly phases through enemies.', describeLevel: (lv) => `${(0.3 + lv * 0.1).toFixed(1)}s phase · +${lv * 5}% speed` },
  { id: 'quantum_guard', name: 'QUANTUM GUARD', slot: 'skill', tag: 'PROBABILITY SHIELD', color: '#c084fc', maxLevel: 10, unlockFloor: 120, costs: [0, 450, 690, 950, 1280], summary: 'A chance to ignore a hit.', describeLevel: (lv) => `${Math.min(40, 10 + lv * 6)}% dodge chance` },
  { id: 'iron_will', name: 'IRON WILL', slot: 'skill', tag: 'DAMAGE REDUCTION', color: '#cbd5e1', maxLevel: 10, unlockFloor: 130, costs: [0, 480, 730, 1000, 1350], summary: 'Reduces damage taken.', describeLevel: (lv) => `${Math.min(40, 8 + lv * 6)}% less damage` },
  { id: 'void_siphon', name: 'VOID SIPHON', slot: 'skill', tag: 'LIFE STEAL', color: '#818cf8', maxLevel: 10, unlockFloor: 140, costs: [0, 510, 770, 1050, 1420], summary: 'Heals on kill.', describeLevel: (lv) => `+${(0.5 + lv * 0.3).toFixed(1)} HP per 10 kills` },
  { id: 'storm_call', name: 'STORM CALL', slot: 'skill', tag: 'LIGHTNING AURA', color: '#38bdf8', maxLevel: 10, unlockFloor: 150, costs: [0, 540, 810, 1100, 1490], summary: 'Periodic lightning around you.', describeLevel: (lv) => `${(1.2 + lv * 0.2).toFixed(1)}s interval · ${(1 + lv * 0.4).toFixed(1)} dmg` },
  { id: 'frost_aura', name: 'FROST AURA', slot: 'skill', tag: 'SLOWING FIELD', color: '#93c5fd', maxLevel: 10, unlockFloor: 160, costs: [0, 570, 850, 1150, 1560], summary: 'Slows nearby enemies.', describeLevel: (lv) => `${80 + lv * 10}u radius · ${(0.2 + lv * 0.05).toFixed(2)} slow` },
  { id: 'blood_pact', name: 'BLOOD PACT', slot: 'skill', tag: 'HIGH RISK', color: '#f87171', maxLevel: 10, unlockFloor: 170, costs: [0, 600, 900, 1220, 1650], summary: 'More damage, less max HP.', describeLevel: (lv) => `+${lv * 8}% damage · -${lv} max HP` },
  { id: 'crystal_shield', name: 'CRYSTAL SHIELD', slot: 'skill', tag: 'REFLECT', color: '#34d399', maxLevel: 10, unlockFloor: 180, costs: [0, 630, 940, 1280, 1720], summary: 'Reflects bullets while shielded.', describeLevel: (lv) => `${Math.min(60, 20 + lv * 8)}% reflect` },
  { id: 'shadow_cloak', name: 'SHADOW CLOAK', slot: 'skill', tag: 'STEALTH', color: '#a78bfa', maxLevel: 10, unlockFloor: 190, costs: [0, 660, 980, 1340, 1800], summary: 'Brief invisibility on dash.', describeLevel: (lv) => `${(0.4 + lv * 0.15).toFixed(2)}s cloak` },
  { id: 'abyss_heart', name: 'ABYSS HEART', slot: 'skill', tag: 'DAMAGE AMP', color: '#ffe49e', maxLevel: 10, unlockFloor: 200, costs: [0, 700, 1040, 1420, 1900], summary: 'Amplifies all damage on low HP.', describeLevel: (lv) => `+${lv * 10}% damage below 30% HP` },
];

// ---------------------------------------------------------------- ultimates (floors 25, 50, 75, 100)

export const ULTIMATES: readonly SkillDef[] = [
  {
    id: 'ult_starfall',
    name: 'STARFALL REQUIEM',
    slot: 'ultimate',
    tag: 'METEOR BARRAGE',
    color: '#ffd86b',
    maxLevel: 7,
    unlockFloor: 0,
    costs: [0, 350, 545, 770, 1040],
    summary: 'Fourteen meteors fall on your enemies one after another, each blast vaporising nearby plasma.',
    cooldown: (lv) => 40 - lv * 3,
    describeLevel: (lv) => `14 meteors · ${4 + lv} dmg each · ${40 - lv * 3}s cooldown`,
  },
  {
    id: 'ult_singularity',
    name: 'CHRONO SINGULARITY',
    slot: 'ultimate',
    tag: 'TIME FREEZE',
    color: '#4ff5c3',
    maxLevel: 7,
    unlockFloor: 0,
    costs: [0, 415, 640, 895, 1200],
    summary: 'Stops the swarm and every bolt in place, refills your dashes, then shatters everything.',
    cooldown: (lv) => 45 - lv * 3,
    describeLevel: (lv) => `${(3.5 + lv * 0.4).toFixed(1)}s freeze · ${6 + lv * 2} shatter dmg · ${45 - lv * 3}s cooldown`,
  },
  {
    id: 'ult_cathedral',
    name: 'SUPERNOVA CATHEDRAL',
    slot: 'ultimate',
    tag: 'SCREEN-WIDE NOVA',
    color: '#ff8ab5',
    maxLevel: 7,
    unlockFloor: 0,
    costs: [0, 480, 735, 1025, 1360],
    summary: 'A screen-wide supernova that erases every bolt, crushes every foe, and grants a Shield and Frenzy.',
    cooldown: (lv) => 50 - lv * 3,
    describeLevel: (lv) => `${12 + lv * 3} dmg to all · Shield + 3s Frenzy · ${50 - lv * 3}s cooldown`,
  },
  {
    id: 'ult_judgement',
    name: 'OMEGA JUDGEMENT',
    slot: 'ultimate',
    tag: 'FINAL VERDICT',
    color: '#fff0b8',
    maxLevel: 7,
    unlockFloor: 0,
    costs: [0, 545, 830, 1150, 1520],
    summary: 'Five waves of judgement sweep the arena, then a final verdict strikes every enemy at once.',
    cooldown: (lv) => 55 - lv * 3,
    describeLevel: (lv) => `5 waves (${5 + lv} dmg) · ${20 + lv * 4} final dmg · ${55 - lv * 3}s cooldown`,
  },
  { id: 'ult_rift', name: 'RIFT COLLAPSE', slot: 'ultimate', tag: 'SPACE TEAR', color: '#60a5fa', maxLevel: 7, unlockFloor: 0, costs: [0, 600, 900, 1250, 1650], summary: 'Tears space, damaging all enemies in a line.', cooldown: (lv) => 58 - lv * 3, describeLevel: (lv) => `Line tear · ${14 + lv * 3} dmg · ${58 - lv * 3}s cooldown` },
  { id: 'ult_chronos', name: 'CHRONOS VERDICT', slot: 'ultimate', tag: 'TIME STOP', color: '#c084fc', maxLevel: 7, unlockFloor: 0, costs: [0, 660, 980, 1350, 1800], summary: 'Stops time and shatters all.', cooldown: (lv) => 62 - lv * 3, describeLevel: (lv) => `${(4 + lv * 0.4).toFixed(1)}s freeze · ${8 + lv * 2} shatter dmg · ${62 - lv * 3}s cooldown` },
  { id: 'ult_apocalypse', name: 'APOCALYPSE NOVA', slot: 'ultimate', tag: 'SCREEN WIPE', color: '#f87171', maxLevel: 7, unlockFloor: 0, costs: [0, 720, 1080, 1480, 1950], summary: 'A screen-wide nova that erases everything.', cooldown: (lv) => 66 - lv * 3, describeLevel: (lv) => `${16 + lv * 4} dmg to all · Shield · ${66 - lv * 3}s cooldown` },
  { id: 'ult_omega', name: 'OMEGA FINALITY', slot: 'ultimate', tag: 'FINAL VERDICT', color: '#ffe49e', maxLevel: 7, unlockFloor: 0, costs: [0, 780, 1180, 1600, 2100], summary: 'The final verdict. Five waves then a devastating strike.', cooldown: (lv) => 70 - lv * 3, describeLevel: (lv) => `5 waves (${6 + lv} dmg) · ${24 + lv * 5} final dmg · ${70 - lv * 3}s cooldown` },
  { id: 'ult_phase', name: 'PHASE WALK', slot: 'ultimate', tag: 'BLINK', color: '#60a5fa', maxLevel: 7, unlockFloor: 0, costs: [0, 620, 920, 1280, 1700], summary: 'Blink through enemies and leave a shockwave.', cooldown: (lv) => 48 - lv * 2, describeLevel: (lv) => `${6 + lv * 2} blink dmg · ${(1.2 + lv * 0.2).toFixed(1)}s i-frames · ${48 - lv * 2}s cooldown` },
  { id: 'ult_teleport', name: 'TELEPORT VEIL', slot: 'ultimate', tag: 'TELEPORT', color: '#a78bfa', maxLevel: 7, unlockFloor: 0, costs: [0, 700, 1040, 1420, 1900], summary: 'Teleport to safety; while teleporting you cannot act.', cooldown: (lv) => 55 - lv * 2, describeLevel: (lv) => `${(1.8 + lv * 0.25).toFixed(2)}s teleport · ${8 + lv * 2} burst dmg · ${55 - lv * 2}s cooldown` },
];

/**
 * Costs of skills that were replaced by the boss-legacy system. Existing saves get
 * every Shard they spent on these back, so no progress is lost by the change.
 */
export const LEGACY_SKILL_COSTS: Record<string, readonly number[]> = {
  nova: [0, 75, 140, 240, 380],
  blades: [55, 90, 155, 255, 395],
  chrono_aegis: [75, 110, 180, 280, 430],
  soul_harvest: [55, 95, 160, 255, 390],
  prism_lance: [0, 100, 180, 290, 430],
  storm_conduit: [0, 130, 210, 330, 480],
  sunbreaker: [0, 250, 370, 520, 710],
  eclipse_crown: [0, 370, 530, 720, 950],
};

export function isSkillId(id: string): id is SkillId {
  return SKILLS.some((s) => s.id === id);
}

export function isUltimateId(id: string): id is UltimateId {
  return ULTIMATES.some((s) => s.id === id);
}

export function getArrowUpgrade(id: ArrowStatId): ArrowUpgradeDef {
  return ARROW_UPGRADES.find((u) => u.id === id)!;
}

export function getSkillDef(id: SkillId): SkillDef {
  return SKILLS.find((s) => s.id === id)!;
}

export function getUltimateDef(id: UltimateId): SkillDef {
  return ULTIMATES.find((s) => s.id === id)!;
}

// ---------------------------------------------------------------- skins (each skin carries its own ultimate)

export interface SkinDef {
  id: string;
  name: string;
  cost: number;
  ultimateId: UltimateId;
  unlockBosses: number;
  color: string;
}

export const SKINS: readonly SkinDef[] = [
  { id: 'default', name: 'DEFAULT SKIN', cost: 0, ultimateId: 'ult_starfall', unlockBosses: 0, color: '#fde68a' },
  { id: 'abyss', name: 'ABYSS SKIN', cost: 8, ultimateId: 'ult_rift', unlockBosses: 4, color: '#60a5fa' },
  { id: 'singularity', name: 'SINGULARITY SKIN', cost: 16, ultimateId: 'ult_singularity', unlockBosses: 8, color: '#4ff5c3' },
  { id: 'cathedral', name: 'CATHEDRAL SKIN', cost: 24, ultimateId: 'ult_cathedral', unlockBosses: 12, color: '#ff8ab5' },
  { id: 'solar', name: 'SOLAR SKIN', cost: 32, ultimateId: 'ult_chronos', unlockBosses: 16, color: '#c084fc' },
  { id: 'judgement', name: 'JUDGEMENT SKIN', cost: 40, ultimateId: 'ult_judgement', unlockBosses: 20, color: '#fff0b8' },
  { id: 'void', name: 'VOID SKIN', cost: 48, ultimateId: 'ult_apocalypse', unlockBosses: 24, color: '#f87171' },
  { id: 'omega', name: 'OMEGA SKIN', cost: 56, ultimateId: 'ult_omega', unlockBosses: 28, color: '#ffe49e' },
  { id: 'phase', name: 'PHASE SKIN', cost: 64, ultimateId: 'ult_phase', unlockBosses: 32, color: '#60a5fa' },
  { id: 'teleport', name: 'TELEPORT SKIN', cost: 72, ultimateId: 'ult_teleport', unlockBosses: 36, color: '#a78bfa' },
];

export function skinForId(id: string): SkinDef {
  return SKINS.find((s) => s.id === id) ?? SKINS[0];
}

export function ultimateForSkin(id: string): UltimateId {
  return skinForId(id).ultimateId;
}

/** The unlock a boss floor grants: a skill on floors 10-200. Ultimates come from skins. */
export function unlockForFloor(floor: number): SkillDef | undefined {
  return SKILLS.find((s) => s.unlockFloor === floor);
}

export function totalArrowLevels(p: ProfileData): number {
  return Object.values(p.arrow).reduce((sum, v) => sum + v, 0);
}

export function unlockedSkillCount(p: ProfileData): number {
  return Object.values(p.skills).filter((lv) => lv > 0).length;
}

/**
 * Grants every skill and ultimate whose level boss has already been defeated.
 * Also used to migrate existing saves; never removes a purchased level or rewrites a loadout.
 */
export function grantBossSkills(p: ProfileData): SkillDef[] {
  const awarded: SkillDef[] = [];
  for (const def of SKILLS) {
    if (def.unlockFloor <= 0 || !p.clearedFloors.includes(def.unlockFloor)) continue;
    const id = def.id as SkillId;
    if (p.skills[id] > 0) continue;
    p.skills[id] = 1;
    awarded.push(def);
  }
  return awarded;
}

export const MAX_HP_CAP = 11;

export function computePlayerStats(p: ProfileData): ComputedPlayerStats {
  const edge = p.arrow.edge || 0;
  const thruster = p.arrow.thruster || 0;
  const hull = p.arrow.hull || 0;
  const wings = p.arrow.wings || 0;
  const magnet = p.arrow.magnet || 0;
  const breaker = p.arrow.breaker || 0;
  const force = p.arrow.force || 0;
  const precision = p.arrow.precision || 0;
  const overcharge = p.arrow.overcharge || 0;
  const overdrive = p.arrow.overdrive || 0;
  const capacitor = p.arrow.capacitor || 0;
  const aegis = p.arrow.aegis || 0;
  const aerodynamics = p.arrow.aerodynamics || 0;
  const siphon = p.arrow.siphon || 0;
  const shred = p.arrow.shred || 0;
  const total = edge + thruster + hull + wings + magnet + breaker + force + precision + overcharge + overdrive + capacitor + aegis + aerodynamics + siphon + shred;

  return {
    maxHp: Math.min(MAX_HP_CAP, PLAYER.maxHp + hull + Math.floor(aegis / 2)),
    maxCharges: PLAYER.charges + (thruster >= 3 ? 1 : 0) + (thruster >= 7 ? 1 : 0) + (capacitor >= 4 ? 1 : 0) + (capacitor >= 8 ? 1 : 0),
    recharge: PLAYER.recharge * Math.pow(0.92, thruster),
    speedMul: 1 + wings * 0.04 + aerodynamics * 0.02,
    dashSpeedMul: 1 + wings * 0.03 + aerodynamics * 0.02,
    slashDamage: 1 + edge * 0.35 + force * 0.15 + overdrive * 0.05,
    slashReachBonus: wings * 3 + precision * 2,
    magnetRadius: 150 + magnet * 30 + overcharge * 12,
    moteChargeGain: 0.25 + magnet * 0.04 + overcharge * 0.03 + siphon * 0.02,
    goldChance: 0.08 + magnet * 0.015,
    hurtInvuln: PLAYER.hurtInvuln + hull * 0.12 + aegis * 0.05,
    breakerBlastR: breaker > 0 ? 90 + breaker * 22 : 0,
    breakerBlastDmg: breaker > 0 ? 0.55 + breaker * 0.35 : 0,
    armorPierceFrac: Math.min(1, (breaker > 0 ? breaker * 0.18 : 0) + shred * 0.05),
    visualTier: total >= 72 ? 3 : total >= 36 ? 2 : total >= 12 ? 1 : 0,
  };
}

// ---------------------------------------------------------------- achievements

export const ACHIEVEMENTS: readonly AchievementDef[] = [
  {
    id: 'first_clear',
    name: 'FIRST SPARK',
    desc: 'Clear Floor 1.',
    reward: 40,
    check: (p) => ({ unlocked: p.clearedFloors.includes(1) }),
  },
  {
    id: 'mini_slayer',
    name: 'GATEBREAKER',
    desc: 'Defeat the Floor 5 Mini-Boss.',
    reward: 90,
    check: (p) => ({ unlocked: p.clearedFloors.includes(5) }),
  },
  {
    id: 'boss_10',
    name: 'ARCHON SLAYER',
    desc: 'Defeat Archon Vesper on Floor 10.',
    reward: 160,
    check: (p) => ({ unlocked: p.clearedFloors.includes(10) }),
  },
  {
    id: 'floor_25',
    name: 'VANGUARD',
    desc: 'Clear Floor 25.',
    reward: 240,
    check: (p) => ({
      unlocked: p.clearedFloors.includes(25),
      progress: `${Math.min(25, Math.max(0, ...p.clearedFloors, 0))}/25`,
    }),
  },
  {
    id: 'floor_50',
    name: 'HALFWAY TO HEAVEN',
    desc: 'Clear Floor 50.',
    reward: 400,
    check: (p) => ({
      unlocked: p.clearedFloors.includes(50),
      progress: `${Math.min(50, Math.max(0, ...p.clearedFloors, 0))}/50`,
    }),
  },
  {
    id: 'floor_75',
    name: 'STARFORGED',
    desc: 'Clear Floor 75.',
    reward: 600,
    check: (p) => ({
      unlocked: p.clearedFloors.includes(75),
      progress: `${Math.min(75, Math.max(0, ...p.clearedFloors, 0))}/75`,
    }),
  },
  {
    id: 'floor_125',
    name: 'NEBULA BREAKER',
    desc: 'Clear Floor 125.',
    reward: 900,
    check: (p) => ({
      unlocked: p.clearedFloors.includes(125),
      progress: `${Math.min(125, Math.max(0, ...p.clearedFloors, 0))}/125`,
    }),
  },
  {
    id: 'floor_150',
    name: 'VOID WALKER',
    desc: 'Clear Floor 150.',
    reward: 1100,
    check: (p) => ({
      unlocked: p.clearedFloors.includes(150),
      progress: `${Math.min(150, Math.max(0, ...p.clearedFloors, 0))}/150`,
    }),
  },
  {
    id: 'floor_175',
    name: 'STARLIGHT SOVEREIGN',
    desc: 'Clear Floor 175.',
    reward: 1300,
    check: (p) => ({
      unlocked: p.clearedFloors.includes(175),
      progress: `${Math.min(175, Math.max(0, ...p.clearedFloors, 0))}/175`,
    }),
  },
  {
    id: 'floor_100',
    name: 'OMEGA CONQUEROR',
    desc: `Conquer Floor ${MAX_FLOOR} and defeat Omega Eclipse.`,
    reward: 1200,
    check: (p) => ({
      unlocked: p.clearedFloors.includes(MAX_FLOOR),
      progress: `${Math.min(MAX_FLOOR, Math.max(0, ...p.clearedFloors, 0))}/${MAX_FLOOR}`,
    }),
  },
  {
    id: 'flawless',
    name: 'UNTOUCHABLE',
    desc: 'Clear any floor without taking damage.',
    reward: 75,
    check: (p, ctx) => ({
      unlocked: p.stats.flawlessFloors >= 1 || !!(ctx?.cleared && ctx.flawless),
    }),
  },
  {
    id: 'flawless_boss',
    name: 'PERFECT DUEL',
    desc: 'Defeat a Mini-Boss or Level Boss without taking damage.',
    reward: 200,
    check: (_p, ctx) => ({
      unlocked: !!(ctx?.cleared && ctx.flawless && (ctx.wasBoss || ctx.wasMiniBoss)),
    }),
  },
  {
    id: 'chain_5',
    name: 'RAMPAGE STREAK',
    desc: 'Land a ×5 or higher dash kill chain.',
    reward: 110,
    check: (p, ctx) => ({
      unlocked: Math.max(p.stats.bestChain, ctx?.bestChainOnFloor ?? 0) >= 5,
      progress: `${Math.min(5, p.stats.bestChain)}/5`,
    }),
  },
  {
    id: 'mult_10',
    name: 'OVERDRIVE ×10',
    desc: 'Reach the maximum ×10 score multiplier.',
    reward: 130,
    check: (p, ctx) => ({
      unlocked: Math.max(p.stats.maxMult, ctx?.maxMultOnFloor ?? 1) >= 10,
      progress: `×${Math.min(10, p.stats.maxMult)}/×10`,
    }),
  },
  {
    id: 'bullet_slicer',
    name: 'PLASMA SLICER',
    desc: 'Slice through 25 enemy plasma bolts with your dash.',
    reward: 100,
    check: (p) => ({
      unlocked: p.stats.slicedBullets >= 25,
      progress: `${Math.min(25, p.stats.slicedBullets)}/25`,
    }),
  },
  {
    id: 'arrow_smith',
    name: 'ARROWSMITH',
    desc: 'Upgrade any Arrow attribute to Level 4.',
    reward: 120,
    check: (p) => {
      const m = Math.max(0, ...Object.values(p.arrow));
      return { unlocked: m >= 4, progress: `Lv ${Math.min(4, m)}/4` };
    },
  },
  {
    id: 'master_forged',
    name: 'MASTERWORK DART',
    desc: 'Reach 15 total Arrow upgrade levels.',
    reward: 220,
    check: (p) => {
      const t = totalArrowLevels(p);
      return { unlocked: t >= 15, progress: `${Math.min(15, t)}/15` };
    },
  },
  {
    id: 'skill_collector',
    name: 'ARCANE ARSENAL',
    desc: 'Earn 5 boss skills.',
    reward: 150,
    check: (p) => {
      const c = unlockedSkillCount(p);
      return { unlocked: c >= 5, progress: `${Math.min(5, c)}/5` };
    },
  },
  {
    id: 'slayer_200',
    name: 'CENTURION',
    desc: 'Defeat 200 enemies across your career.',
    reward: 140,
    check: (p) => ({
      unlocked: p.stats.totalKills >= 200,
      progress: `${Math.min(200, p.stats.totalKills)}/200`,
    }),
  },
] as const;

export function createDefaultProfile(): ProfileData {
  return {
    walletUpdatedAt: 0,
    shards: 0,
    totalShardsEarned: 0,
    unlockedFloor: 1,
    clearedFloors: [],
    arrow: {
      edge: 0,
      thruster: 0,
      hull: 0,
      wings: 0,
      magnet: 0,
      breaker: 0,
      force: 0,
      precision: 0,
      overcharge: 0,
      overdrive: 0,
      capacitor: 0,
      aegis: 0,
      aerodynamics: 0,
      siphon: 0,
      shred: 0,
    },
    skills: {
      arc_chain: 0,
      seeker_wisps: 0,
      afterburn: 0,
      shadow_step: 0,
      time_dilation: 0,
      molten_heart: 0,
      tidal_guard: 0,
      phoenix_rebirth: 0,
      railstorm: 0,
      eclipse_heart: 0,
      rift_step: 0,
      quantum_guard: 0,
      iron_will: 0,
      void_siphon: 0,
      storm_call: 0,
      frost_aura: 0,
      blood_pact: 0,
      crystal_shield: 0,
      shadow_cloak: 0,
      abyss_heart: 0,
    },
    ultimates: {
      ult_starfall: 1,
      ult_singularity: 0,
      ult_cathedral: 0,
      ult_judgement: 0,
      ult_rift: 0,
      ult_chronos: 0,
      ult_apocalypse: 0,
      ult_omega: 0,
      ult_phase: 0,
      ult_teleport: 0,
    },
    equippedSkills: [],
    equippedUltimate: 'ult_starfall',
    shopCurrency: 0,
    skin: 'default',
    ownedSkins: ['default'],
    achievements: [],
    stats: {
      totalKills: 0,
      totalMotes: 0,
      slicedBullets: 0,
      bestChain: 0,
      maxMult: 1,
      flawlessFloors: 0,
      bossKills: 0,
    },
  };
}

/** The extra Shards a guardian pays out on top of the normal floor clear. */
export function bossBountyFor(floor: number, kind: 'boss' | 'mini'): number {
  return kind === 'boss' ? 220 + floor * 6 : 110 + floor * 4;
}

/** Floor clear Shard calculation. */
export function computeFloorShardBreakdown(opts: {
  floor: number;
  cleared: boolean;
  firstClear: boolean;
  flawless: boolean;
  wasBoss: boolean;
  wasMiniBoss: boolean;
  kills: number;
  motes: number;
  /** health removed from bosses this attempt; pays out even when the floor is lost */
  bossDamage?: number;
  bestChain: number;
}): {
  clearShards: number;
  firstClearShards: number;
  flawlessShards: number;
  combatShards: number;
  bossBounty: number;
  subtotal: number;
} {
  const { floor, cleared, firstClear, flawless, wasBoss, wasMiniBoss, kills, motes, bestChain } = opts;
  // Every attempt that hurts a boss is paid for, so a lost duel still funds the upgrades for the next one.
  const bossDamageShards = Math.round((opts.bossDamage ?? 0) * (0.75 + floor * 0.075));

  const combatShards = Math.max(
    cleared ? 6 : 0,
    Math.round(kills * 0.9 + motes * 0.6 + (bestChain >= 3 ? bestChain * 1.5 : 0)) + bossDamageShards,
  );

  if (!cleared) {
    // Even on a failed attempt, keep combat shards so every attempt brings upgrades closer!
    return {
      clearShards: 0,
      bossBounty: 0,
      firstClearShards: 0,
      flawlessShards: 0,
      combatShards,
      subtotal: combatShards,
    };
  }

  // Boss bounties are the big payday for beating a boss, and they grow with the floor it was beaten on.
  const bossBounty = wasBoss ? bossBountyFor(floor, 'boss') : wasMiniBoss ? bossBountyFor(floor, 'mini') : 0;
  const clearShards = 24 + floor * 5;
  const firstClearShards = firstClear ? 22 + floor * 3 + (wasBoss ? 60 : wasMiniBoss ? 30 : 0) : 0;
  const flawlessShards = flawless ? 16 + floor * 2 + (wasBoss ? 45 : wasMiniBoss ? 22 : 0) : 0;
  const subtotal = clearShards + bossBounty + firstClearShards + flawlessShards + combatShards;

  return { clearShards, bossBounty, firstClearShards, flawlessShards, combatShards, subtotal };
}

/** Evaluates all achievements against `profile`, unlocks new ones, grants their Shard rewards, and returns newly unlocked IDs. */
export function evaluateAchievements(
  profile: ProfileData,
  ctx?: FloorEvalContext,
): { newlyUnlocked: AchievementDef[]; rewardShards: number } {
  const newlyUnlocked: AchievementDef[] = [];
  let rewardShards = 0;

  for (const ach of ACHIEVEMENTS) {
    if (profile.achievements.includes(ach.id)) continue;
    const res = ach.check(profile, ctx);
    if (res.unlocked) {
      profile.achievements.push(ach.id);
      profile.shards += ach.reward;
      profile.totalShardsEarned += ach.reward;
      rewardShards += ach.reward;
      newlyUnlocked.push(ach);
    }
  }
  return { newlyUnlocked, rewardShards };
}

/** Cost of the next upgrade level for an arrow stat, skill, or ultimate. Extrapolates beyond the authored cost table so raised level caps stay affordable-priced. */
export function upgradeCost(def: { costs: readonly number[] }, level: number): number {
  if (level < def.costs.length) return def.costs[level];
  const last = def.costs[def.costs.length - 1];
  return Math.round(last * Math.pow(1.35, level - def.costs.length + 1));
}

/** Count how many upgrades the player can currently afford. */
export function countAffordableActions(p: ProfileData): number {
  let n = 0;
  for (const u of ARROW_UPGRADES) {
    const lv = p.arrow[u.id] || 0;
    if (lv < u.maxLevel && p.shards >= upgradeCost(u, lv)) n++;
  }
  for (const s of SKILLS) {
    const lv = p.skills[s.id as SkillId];
    if (lv > 0 && lv < s.maxLevel && p.shards >= upgradeCost(s, lv)) n++;
  }
  for (const s of ULTIMATES) {
    const lv = p.ultimates[s.id as UltimateId];
    if (lv > 0 && lv < s.maxLevel && p.shards >= upgradeCost(s, lv)) n++;
  }
  return n;
}
