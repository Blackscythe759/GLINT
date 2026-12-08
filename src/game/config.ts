// Global tuning constants, the shared palette, and the boss roster.
// Everything in the game is drawn in "world units"; the arena always has the
// same area, so phones (portrait) and desktops (landscape) get the same
// density of action.

export const WORLD_AREA = 600_000;
export const ASPECT_MIN = 0.42;
export const ASPECT_MAX = 2.4;

export const MAX_FLOOR = 200;

export const COL = {
  bg: '#05050d',
  grid: 'rgba(100, 116, 139, 0.22)',
  gridMid: 'rgba(148, 163, 184, 0.4)',
  gridHot: 'rgba(203, 213, 225, 0.85)',
  border: 'rgba(148, 163, 184, 0.5)',

  player: '#fde68a',
  playerEdge: '#f59e0b',
  playerGlow: '#fbbf24',
  trail: '#ea580c',

  mote: '#22d3ee',
  moteCore: '#cffafe',
  gold: '#fbbf24',
  goldCore: '#fff6d8',

  mite: '#ef4444',
  weaver: '#c77dff',
  lancer: '#ff6b3d',
  bomber: '#ffb03d',
  brute: '#ff2e4d',
  sentinel: '#38e8ff',
  miniBoss: '#ef4444',
  boss: '#fbbf24',
  armor: '#cfe3ff',

  magnet: '#22d3ee',
  nova: '#fff1a8',
  shield: '#7df9ff',
  frenzy: '#ea580c',
  chrono: '#a78bfa',
  heart: '#f87171',
} as const;

export const PLAYER = {
  r: 12,
  speed: 430,
  touchSpeedMul: 1.5,
  touchGain: 1.3,
  accel: 16,
  dashSpeed: 1500,
  dashTime: 0.17,
  dashGrace: 0.1,
  charges: 3,
  recharge: 2.0,
  maxHp: 3,
  hurtInvuln: 1.6,
  trailLen: 16,
} as const;

export const MOTE = {
  r: 7,
  target: 5,
  maxTotal: 32,
  magnetR: 125,
  goldChance: 0.08,
  goldLife: 6.5,
} as const;

export const ENEMY = {
  MITE: 0,
  WEAVER: 1,
  LANCER: 2,
  BOMBER: 3,
  BRUTE: 4,
  SENTINEL: 5,
  SPLITTER: 6,
  BULWARK: 7,
  BLINKER: 8,
  MORTAR: 9,
  LEECH: 10,
  ANCHOR: 11,
  BULL: 12,
  PHANTOM: 13,
  SNARE: 14,
  CARRIER: 15,
  SWARM: 16,
  PRIEST: 17,
  DRONE: 18,
  WARDEN: 19,
  ORBITER: 20,
  TETHER: 21,
  SHIELDER: 22,
  SEEKER: 23,
  NOVA: 24,
  MIMIC: 25,
  TESLA: 26,
  RAVAGER: 27,
  MINI_BOSS: 28,
  BOSS: 29,
} as const;

/** Roster enemies: one new type joins every five cleared floors, then eight elites in the second hundred. */
export const ROSTER_COUNT = 28;
/** Roster enemy k enters the spawn pool on its unlock floor, alongside every older type. */
export const ROSTER_UNLOCK_FLOOR: readonly number[] = [
  ...Array.from({ length: 20 }, (_, k) => k * 5 + 1),
  101, 111, 121, 131, 141, 151, 161, 171,
];

// Enemy behaviour states
export const ST = {
  SPAWN: 0,
  CHASE: 1,
  AIM: 2,
  CHARGE: 3,
  RECOVER: 4,
  FUSE: 5,
  SLAM: 6,
  VOLLEY: 7,
} as const;

export interface EnemyInfo {
  name: string;
  r: number;
  score: number;
  cost: number;
  hp: number;
  speed: number;
  color: string;
  armor?: boolean;
}

export const ENEMY_INFO: readonly EnemyInfo[] = [
  { name: 'MITE', r: 13, score: 100, cost: 1, hp: 1, speed: 148, color: COL.mite },
  { name: 'WEAVER', r: 12, score: 150, cost: 1.3, hp: 1, speed: 200, color: COL.weaver },
  { name: 'LANCER', r: 14, score: 200, cost: 2, hp: 1.2, speed: 135, color: COL.lancer },
  { name: 'BOMBER', r: 16, score: 200, cost: 2, hp: 1.2, speed: 166, color: COL.bomber },
  { name: 'BRUTE', r: 26, score: 400, cost: 4, hp: 3, speed: 96, color: COL.brute, armor: true },
  { name: 'SENTINEL', r: 15, score: 250, cost: 2.5, hp: 1.2, speed: 136, color: COL.sentinel },
  { name: 'SPLITTER', r: 18, score: 220, cost: 2, hp: 1.8, speed: 130, color: '#7dff9a' },
  { name: 'BULWARK', r: 23, score: 350, cost: 3.5, hp: 3, speed: 92, color: '#9aa8ff', armor: true },
  { name: 'BLINKER', r: 13, score: 260, cost: 2.2, hp: 1.2, speed: 150, color: '#ff7bf0' },
  { name: 'MORTAR', r: 16, score: 280, cost: 2.5, hp: 1.5, speed: 110, color: '#ffb347' },
  { name: 'LEECH', r: 11, score: 200, cost: 1.2, hp: 0.8, speed: 250, color: '#ff5c5c' },
  { name: 'ANCHOR', r: 20, score: 300, cost: 3, hp: 2.5, speed: 0, color: '#94a3b8' },
  { name: 'BULL', r: 17, score: 300, cost: 2.6, hp: 2, speed: 120, color: '#ff9d3c' },
  { name: 'PHANTOM', r: 14, score: 320, cost: 2.8, hp: 1.6, speed: 170, color: '#b8c8ff' },
  { name: 'SNARE', r: 15, score: 280, cost: 2.4, hp: 1.4, speed: 125, color: '#d7ff6a' },
  { name: 'CARRIER', r: 17, score: 300, cost: 2.6, hp: 2, speed: 140, color: '#ff6fb5' },
  { name: 'SWARM', r: 8, score: 80, cost: 0.5, hp: 0.5, speed: 228, color: '#ffe066' },
  { name: 'PRIEST', r: 15, score: 380, cost: 3.2, hp: 1.8, speed: 105, color: '#6affd0' },
  { name: 'DRONE', r: 15, score: 420, cost: 3.5, hp: 2.2, speed: 150, color: '#ff4d4d' },
  { name: 'WARDEN', r: 28, score: 600, cost: 5, hp: 5, speed: 80, color: '#ff2e4d', armor: true },
  { name: 'ORBITER', r: 15, score: 460, cost: 3.4, hp: 2.2, speed: 165, color: '#38bdf8' },
  { name: 'TETHER', r: 16, score: 500, cost: 3.6, hp: 2.4, speed: 118, color: '#c084fc' },
  { name: 'SHIELDER', r: 20, score: 560, cost: 4.2, hp: 3.2, speed: 100, color: '#34d399', armor: true },
  { name: 'SEEKER', r: 14, score: 520, cost: 3.8, hp: 2.0, speed: 155, color: '#fb7185' },
  { name: 'NOVA', r: 18, score: 580, cost: 4.0, hp: 2.6, speed: 110, color: '#fbbf24' },
  { name: 'MIMIC', r: 15, score: 540, cost: 3.9, hp: 2.2, speed: 175, color: '#a78bfa' },
  { name: 'TESLA', r: 17, score: 600, cost: 4.4, hp: 2.8, speed: 125, color: '#22d3ee' },
  { name: 'RAVAGER', r: 29, score: 760, cost: 6.5, hp: 5.5, speed: 86, color: '#ef4444', armor: true },
  { name: 'MINI-BOSS', r: 36, score: 1500, cost: 20, hp: 1, speed: 0, color: COL.miniBoss },
  { name: 'BOSS', r: 48, score: 4000, cost: 50, hp: 1, speed: 0, color: COL.boss },
];

/** Roster health grows with the floor, so late floors demand an upgraded arrow. */
export function rosterHpScale(floor: number): number {
  const f = floor <= 100 ? floor : 100 + (floor - 100) * 0.65;
  return 1 + 0.09 * Math.max(0, f - 8);
}

/** Floor 1 is the baseline; every floor after it starts at 1.5x and keeps growing. */
export function floorBudget(n: number, density = 1): number {
  const f = n <= 100 ? n : 100 + (n - 100) * 0.65;
  const base = f <= 1 ? 8 : 12 * (1 + 0.11 * (f - 2));
  return Math.max(6, Math.round(base * density));
}

/** The newest roster type arrives in force; every older type stays in the pool. */
export function rosterWeight(k: number, floor: number): number {
  const since = floor - ROSTER_UNLOCK_FLOOR[k];
  if (since < 0) return 0;
  return since < 5 ? 9 : 4 + Math.min(6, since * 0.06);
}

export const BLAST_R = 118;

// 10 Sectors across the 100 floors (10 floors per sector).
export const SECTORS = [
  { name: 'PRISM GATE', border: 'rgba(148, 163, 184, 0.58)', nebula: 'rgba(51, 65, 85, 0.58)', accent: '#94a3b8' },
  { name: 'ION VAULT', border: 'rgba(84, 214, 255, 0.58)', nebula: 'rgba(24, 96, 152, 0.55)', accent: '#6ce5ff' },
  { name: 'EMBER FORGE', border: 'rgba(255, 132, 84, 0.58)', nebula: 'rgba(138, 46, 32, 0.52)', accent: '#ff9e75' },
  { name: 'VOID SPIRE', border: 'rgba(214, 108, 255, 0.58)', nebula: 'rgba(108, 30, 145, 0.55)', accent: '#e09eff' },
  { name: 'CHRONO CORE', border: 'rgba(82, 242, 196, 0.58)', nebula: 'rgba(20, 112, 92, 0.52)', accent: '#75f7d0' },
  { name: 'SOLAR CITADEL', border: 'rgba(255, 196, 86, 0.60)', nebula: 'rgba(136, 88, 20, 0.52)', accent: '#ffd67a' },
  { name: 'ABYSSAL RIFT', border: 'rgba(92, 148, 255, 0.60)', nebula: 'rgba(24, 52, 148, 0.56)', accent: '#8cb4ff' },
  { name: 'NEBULA CROWN', border: 'rgba(255, 96, 152, 0.60)', nebula: 'rgba(138, 26, 76, 0.54)', accent: '#ff8ab5' },
  { name: 'HYPERION NEXUS', border: 'rgba(180, 220, 255, 0.62)', nebula: 'rgba(64, 88, 156, 0.56)', accent: '#d6ecff' },
  { name: 'THE APEX', border: 'rgba(255, 214, 112, 0.68)', nebula: 'rgba(148, 42, 68, 0.58)', accent: '#ffe49e' },
  { name: 'RIFT MARCH', border: 'rgba(96, 165, 250, 0.60)', nebula: 'rgba(24, 48, 128, 0.56)', accent: '#60a5fa' },
  { name: 'QUANTUM VAULT', border: 'rgba(192, 132, 252, 0.60)', nebula: 'rgba(76, 29, 149, 0.56)', accent: '#c084fc' },
  { name: 'IRON CITADEL', border: 'rgba(148, 163, 184, 0.60)', nebula: 'rgba(51, 65, 85, 0.56)', accent: '#cbd5e1' },
  { name: 'VOID ABYSS', border: 'rgba(129, 140, 248, 0.60)', nebula: 'rgba(49, 46, 129, 0.56)', accent: '#818cf8' },
  { name: 'STORM NEXUS', border: 'rgba(56, 189, 248, 0.60)', nebula: 'rgba(14, 116, 144, 0.56)', accent: '#38bdf8' },
  { name: 'FROST SPIRE', border: 'rgba(147, 197, 253, 0.60)', nebula: 'rgba(30, 64, 175, 0.56)', accent: '#93c5fd' },
  { name: 'BLOOD CROWN', border: 'rgba(248, 113, 113, 0.60)', nebula: 'rgba(127, 29, 29, 0.56)', accent: '#f87171' },
  { name: 'CRYSTAL DEEP', border: 'rgba(52, 211, 153, 0.60)', nebula: 'rgba(6, 95, 70, 0.56)', accent: '#34d399' },
  { name: 'SHADOW REALM', border: 'rgba(167, 139, 250, 0.60)', nebula: 'rgba(76, 29, 149, 0.56)', accent: '#a78bfa' },
  { name: 'OMEGA APEX', border: 'rgba(255, 214, 112, 0.72)', nebula: 'rgba(148, 42, 68, 0.62)', accent: '#ffe49e' },
] as const;

// ---------------------------------------------------------------- boss music recipes

export type BossMode = 'aeolian' | 'phrygian' | 'dorian' | 'harmonic';

/** A procedural boss theme. audio.ts turns this into a looping, layered track. */
export interface BossTheme {
  bpm: number;
  /** MIDI root note of the scale (keeps every boss in the game's A-minor family) */
  root: number;
  mode: BossMode;
  /** four chord roots (scale degrees 0..6), one per bar */
  prog: number[];
  lead: 'arp' | 'stab' | 'pulse';
  /** 0..1: how hard the filters and drums push */
  drive: number;
  /** the last boss gets an extra siren sweep */
  finale?: boolean;
}

export interface BossEntry {
  name: string;
  sub: string;
  /** shown after the boss falls: a lesson for the next fight */
  tip: string;
  color: string;
  r: number;
  music: BossTheme;
}

/** Mini-boss theme: same family as the level bosses, a little lighter. */
export function miniTheme(i: number): BossTheme {
  const roots = [45, 41, 43, 40, 38, 47, 36, 42, 39, 45];
  const modes: BossMode[] = ['aeolian', 'dorian', 'phrygian', 'harmonic'];
  const progs = [
    [0, 5, 3, 6],
    [0, 6, 5, 4],
    [0, 3, 4, 0],
    [0, 2, 5, 6],
  ];
  const leads: BossTheme['lead'][] = ['arp', 'pulse', 'stab'];
  return {
    bpm: 124 + (i % 4) * 4,
    root: roots[i % roots.length],
    mode: modes[i % modes.length],
    prog: progs[i % progs.length],
    lead: leads[i % leads.length],
    drive: 0.55 + (i % 5) * 0.08,
  };
}

// ---------------------------------------------------------------- mini-bosses (floors 5, 15, ..., 95)

const MINI_ROSTER: { name: string; sub: string; tip: string; color: string; r: number }[] = [
  {
    name: 'FLARE WRAITH',
    sub: 'CHAIN-LANCE PREDATOR',
    tip: 'It winds up a glowing lance. Dash sideways the moment it starts to charge.',
    color: '#ff477e',
    r: 34,
  },
  {
    name: 'OBSIDIAN TALON',
    sub: 'SHARD-CLAW HUNTER',
    tip: 'Its crystal shards fire on the beat. Slash through the gap between volleys.',
    color: '#ff8a4c',
    r: 36,
  },
  {
    name: 'VOLTAIC HOLLOW',
    sub: 'STORMGLASS SIEGE ENGINE',
    tip: 'It drops volatile mines behind itself. Keep moving and never idle near a drop.',
    color: '#38e8ff',
    r: 37,
  },
  {
    name: 'SOLAR MAULER',
    sub: 'DAWN-FORGED JUGGERNAUT',
    tip: 'It splits off Weavers at half health. Clear the flankers, then strike its back.',
    color: '#ffc247',
    r: 38,
  },
  {
    name: 'NOCTURNE BLADE',
    sub: 'SPIRAL PHANTOM',
    tip: 'Its crescents spin faster when hit. Stagger it, then dash again for double damage.',
    color: '#b57bff',
    r: 35,
  },
  {
    name: 'CINDER SENTINEL',
    sub: 'EMBER-CORE WATCHMAN',
    tip: 'It fires radial bursts. Wait for the ring to pass, then slip through the gap.',
    color: '#ff6a3d',
    r: 37,
  },
  {
    name: 'ZENITH SHRIKE',
    sub: 'SKY-HUNTING CRESCENT',
    tip: 'Fast and erratic. Herd it toward a wall, then dash the moment it turns.',
    color: '#7ef0ff',
    r: 35,
  },
  {
    name: 'TIDAL MONOLITH',
    sub: 'ABYSSAL WARD BEHEMOTH',
    tip: 'Slow, but its shell covers it. Break the armor first, then keep pressing.',
    color: '#3fd6a0',
    r: 39,
  },
  {
    name: 'ECHO VAULT',
    sub: 'CRYSTAL DREADNOUGHT',
    tip: 'It mirrors your last dash. Change your angle mid-dash to throw its aim off.',
    color: '#9ec5ff',
    r: 39,
  },
  {
    name: 'ABYSS HERALD',
    sub: 'VOID CRIER OF THE APEX',
    tip: 'The endgame starts here. Read its ring, dash through the gap and never stop moving.',
    color: '#e8407a',
    r: 40,
  },
  { name: 'RIFT STALKER', sub: 'VOID-HUNTING PREDATOR', tip: 'It phases between dashes. Track its silhouette and strike on recovery.', color: '#60a5fa', r: 36 },
  { name: 'QUANTUM WRAITH', sub: 'PROBABILITY PHANTOM', tip: 'It splits into two ghosts. Only the brighter one takes damage.', color: '#c084fc', r: 37 },
  { name: 'IRON COLOSSUS', sub: 'SIEGE-FORGED JUGGERNAUT', tip: 'Its shell is thick. Break the armor, then press the core.', color: '#cbd5e1', r: 42 },
  { name: 'VOID LEECH', sub: 'ENERGY-DRAINING PARASITE', tip: 'It steals your dash charge on hit. Keep your distance.', color: '#818cf8', r: 34 },
  { name: 'STORMCALLER', sub: 'THUNDER-SUMMONING ORACLE', tip: 'Lightning chains between its totems. Destroy them first.', color: '#38bdf8', r: 38 },
  { name: 'FROSTBITE HOUND', sub: 'CRYO-PACK HUNTER', tip: 'It slows you on contact. Dash away before the frost stacks.', color: '#93c5fd', r: 35 },
  { name: 'BLOOD ORBITAL', sub: 'CRIMSON SATELLITE', tip: 'Its orbit tightens as it loses health. Keep moving.', color: '#f87171', r: 37 },
  { name: 'CRYSTAL JUGGERNAUT', sub: 'REFRACTING BASTION', tip: 'Shards bounce off its facets. Aim for the gaps.', color: '#34d399', r: 40 },
  { name: 'SHADOW MANTIS', sub: 'BLADE-ARMED STALKER', tip: 'It strikes from behind. Watch your rear.', color: '#a78bfa', r: 36 },
  { name: 'ABYSSAL TITAN', sub: 'FINAL HERALD OF THE 200TH', tip: 'Everything you learned applies. Stay calm and strike the gaps.', color: '#ffe49e', r: 44 },
];

export const MINI_BOSSES: BossEntry[] = MINI_ROSTER.map((m, i) => ({ ...m, music: miniTheme(i) }));

// ---------------------------------------------------------------- level bosses (floors 10, 20, ..., 100)

export const LEVEL_BOSSES: BossEntry[] = [
  {
    name: 'ARCHON VESPER',
    sub: 'GUARDIAN OF THE PRISM GATE',
    tip: 'It staggers after every slam. Dash into it during that recovery for double damage.',
    color: '#ff5ca8',
    r: 46,
    music: { bpm: 132, root: 45, mode: 'aeolian', prog: [0, 5, 2, 6], lead: 'arp', drive: 0.62 },
  },
  {
    name: 'THUNDERMAW KRAKEN',
    sub: 'LORD OF THE ION VAULT',
    tip: 'Its tentacles chain lightning between each other. Arc Lightning pays off here.',
    color: '#45e6ff',
    r: 47,
    music: { bpm: 138, root: 38, mode: 'dorian', prog: [0, 3, 4, 0], lead: 'pulse', drive: 0.78 },
  },
  {
    name: 'MAGMA TYRANT',
    sub: 'HEART OF THE EMBER FORGE',
    tip: 'Its volleys come in rings. Dash through the seam between two rings, not the centre.',
    color: '#ff7b3d',
    r: 49,
    music: { bpm: 128, root: 40, mode: 'phrygian', prog: [0, 1, 0, 6], lead: 'stab', drive: 0.9 },
  },
  {
    name: 'UMBRA EMPRESS',
    sub: 'SOVEREIGN OF THE VOID SPIRE',
    tip: 'Her lunges leave a shadow lane. Stay outside her corridor and strike when she turns.',
    color: '#cf6eff',
    r: 48,
    music: { bpm: 124, root: 43, mode: 'harmonic', prog: [0, 6, 5, 4], lead: 'arp', drive: 0.72 },
  },
  {
    name: 'EON SHEPHERD',
    sub: 'KEEPER OF STOPPED TIME',
    tip: 'Time crawls while it charges. A Chrono Aegis window makes the best opener.',
    color: '#4ff5c3',
    r: 50,
    music: { bpm: 146, root: 47, mode: 'dorian', prog: [0, 2, 3, 0], lead: 'pulse', drive: 0.86 },
  },
  {
    name: 'HELIOS WRATHKING',
    sub: 'BLAZE OF THE SOLAR CITADEL',
    tip: 'Sunfire rains from above in phase two. Keep moving and let your shield soak a hit.',
    color: '#ffc447',
    r: 50,
    music: { bpm: 142, root: 41, mode: 'aeolian', prog: [0, 6, 5, 6], lead: 'stab', drive: 1 },
  },
  {
    name: 'CHARYBDIS MAW',
    sub: 'DEVOURER OF THE ABYSSAL RIFT',
    tip: 'Its pull drags motes away. Magnet Core upgrades reclaim them and keep dashes full.',
    color: '#6b9eff',
    r: 51,
    music: { bpm: 120, root: 36, mode: 'phrygian', prog: [0, 1, 6, 0], lead: 'arp', drive: 1 },
  },
  {
    name: 'SERAPH IGNIS',
    sub: 'CROWN OF ASH AND STARLIGHT',
    tip: 'Holy flame spirals outward from its crown. Weave between the spokes.',
    color: '#ff548e',
    r: 52,
    music: { bpm: 150, root: 39, mode: 'harmonic', prog: [0, 5, 6, 0], lead: 'pulse', drive: 0.95 },
  },
  {
    name: 'HYPERION ZENITH',
    sub: 'HERALD OF THE APEX',
    tip: 'It fires at where you were heading. Change your dash direction every time.',
    color: '#b8dcff',
    r: 53,
    music: { bpm: 156, root: 45, mode: 'dorian', prog: [0, 3, 6, 2], lead: 'stab', drive: 1 },
  },
  {
    name: 'OMEGA ECLIPSE',
    sub: 'FINAL LORD OF THE 100TH FLOOR',
    tip: 'It shifts phase at 75%, 50% and 25%. Each phase is faster: stay calm and strike the gaps.',
    color: '#ffd86b',
    r: 56,
    music: { bpm: 162, root: 33, mode: 'harmonic', prog: [0, 6, 4, 5], lead: 'arp', drive: 1, finale: true },
  },
  { name: 'NEBULA SOVEREIGN', sub: 'RULER OF THE RIFT MARCH', tip: 'It bends space around you. Break the distortion field first.', color: '#60a5fa', r: 52, music: { bpm: 140, root: 41, mode: 'dorian', prog: [0, 3, 5, 0], lead: 'pulse', drive: 0.9 } },
  { name: 'CHRONOS DESTROYER', sub: 'SHATTERER OF TIME', tip: 'It freezes your dashes. Keep moving and never stop.', color: '#c084fc', r: 53, music: { bpm: 148, root: 43, mode: 'phrygian', prog: [0, 1, 6, 0], lead: 'stab', drive: 0.95 } },
  { name: 'MAGMA HEART', sub: 'CORE OF THE IRON CITADEL', tip: 'The floor itself burns. Stay on the safe tiles.', color: '#cbd5e1', r: 54, music: { bpm: 136, root: 40, mode: 'aeolian', prog: [0, 5, 2, 6], lead: 'arp', drive: 1 } },
  { name: 'VOID EMPEROR', sub: 'SOVEREIGN OF THE ABYSS', tip: 'It pulls you in. Dash outward to escape.', color: '#818cf8', r: 55, music: { bpm: 152, root: 38, mode: 'harmonic', prog: [0, 6, 4, 5], lead: 'pulse', drive: 1 } },
  { name: 'SOLAR APEX', sub: 'BLAZE OF THE STORM NEXUS', tip: 'Sunfire rains from above. Keep moving and let your shield soak.', color: '#38bdf8', r: 55, music: { bpm: 158, root: 45, mode: 'dorian', prog: [0, 2, 3, 0], lead: 'stab', drive: 1 } },
  { name: 'ABYSSAL KRAKEN', sub: 'DEVOURER OF THE FROST SPIRE', tip: 'Its tentacles chain lightning. Arc Lightning pays off here.', color: '#93c5fd', r: 56, music: { bpm: 132, root: 36, mode: 'phrygian', prog: [0, 1, 6, 0], lead: 'arp', drive: 1 } },
  { name: 'SERAPH ASCENDANT', sub: 'CROWN OF THE BLOOD CROWN', tip: 'Holy flame spirals outward. Weave between the spokes.', color: '#f87171', r: 56, music: { bpm: 160, root: 39, mode: 'harmonic', prog: [0, 5, 6, 0], lead: 'pulse', drive: 1 } },
  { name: 'HYPERION OVERLORD', sub: 'HERALD OF THE CRYSTAL DEEP', tip: 'It fires at where you were heading. Change your dash direction.', color: '#34d399', r: 57, music: { bpm: 164, root: 45, mode: 'dorian', prog: [0, 3, 6, 2], lead: 'stab', drive: 1 } },
  { name: 'ECLIPSE AVATAR', sub: 'SHADOW OF THE SHADOW REALM', tip: 'It alternates light and void. Cross one ring at a time.', color: '#a78bfa', r: 57, music: { bpm: 168, root: 43, mode: 'harmonic', prog: [0, 6, 4, 5], lead: 'arp', drive: 1 } },
  { name: 'OMEGA APOCALYPSE', sub: 'FINAL LORD OF THE 200TH FLOOR', tip: 'Everything at once. Stay calm and strike the gaps.', color: '#ffe49e', r: 60, music: { bpm: 172, root: 33, mode: 'harmonic', prog: [0, 6, 4, 5], lead: 'arp', drive: 1, finale: true } },
];

// ---------------------------------------------------------------- boss HP: grows with every floor passed

/** Mini-boss HP keeps growing after 100 without a sudden difficulty spike. */
export function miniBossHp(floor: number): number {
  if (floor <= 100) return Math.round(28 + floor * 3.4);
  return Math.round(miniBossHp(100) + (floor - 100) * 3.4);
}

/** Existing bosses keep their patterns; their health rises steadily after 100. */
export function levelBossHp(floor: number): number {
  if (floor <= 100) return floor >= 100 ? 980 : Math.round(78 + floor * 5.8);
  return Math.round(980 + (Math.min(floor, MAX_FLOOR) - 100) * 4.8);
}

// ---------------------------------------------------------------- power-ups, rewards, storage

export const POWER = { MAGNET: 0, NOVA: 1, SHIELD: 2, FRENZY: 3, CHRONO: 4, HEART: 5 } as const;
export const POWER_INFO = [
  { name: 'MAGNET', color: COL.magnet, dur: 8 },
  { name: 'NOVA', color: COL.nova, dur: 0 },
  { name: 'SHIELD', color: COL.shield, dur: 0 },
  { name: 'FRENZY', color: COL.frenzy, dur: 6 },
  { name: 'CHRONO', color: COL.chrono, dur: 5 },
  { name: 'HEART', color: COL.heart, dur: 0 },
] as const;

// Heat needed to climb from multiplier n to n+1 grows with n, so x10 is a real achievement.
export const MULT = { max: 10, need: 8, needStep: 6, hold: 4.2, decay: 1.6 } as const;

export const CHAIN_WORDS = ['', '', 'DOUBLE', 'TRIPLE', 'QUAD', 'PENTA', 'HEXA', 'RAMPAGE'] as const;

export const STORAGE_KEYS = {
  clears: 'glint.clears.v1',
  settings: 'glint.settings.v1',
  profile: 'glint.profile.v1',
  analysis: 'glint.analysis.v1',
} as const;

  /** Shared board capacity. The menu pages through these and the game-over view shows the top few. */
export const MAX_CLEARS = 1000;
