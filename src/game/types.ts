export type Screen = 'title' | 'briefing' | 'playing' | 'paused' | 'dying' | 'floorclear' | 'gameover';

export interface Player {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** previous-frame position, for swept collision */
  px: number;
  py: number;
  angle: number;
  r: number;
  hp: number;
  maxHp: number;
  shield: boolean;
  /** dash charges, fractional while recharging */
  charges: number;
  maxCharges: number;
  dashT: number;
  dashGrace: number;
  dashDX: number;
  dashDY: number;
  invuln: number;
  alive: boolean;
  /** kills made during the current dash */
  chain: number;
  /** how long the chain stays "open" after a dash ends */
  chainT: number;
  /** flat [x0, y0, x1, y1, ...] history, newest last */
  trail: number[];
  moved: number;
  dashed: boolean;
  readyPulse: number;
  thrust: number;
  /** 0..3 visual upgrade evolution of the arrow */
  visualTier: number;
  /** cosmetic skin color */
  skin: string;
  /** active skill cooldown remaining (seconds) */
  skillCd: number;
  /** remaining teleport invulnerability/control lock */
  teleportT: number;
  skillMaxCd: number;
  /** Aegis Barrier passive shield recharge timer */
  aegisT: number;
  /** Soul Harvest kill counter toward next heal */
  harvestKills: number;
  dilationCd: number;
  tidalSlices: number;
  reborn: boolean;
  slowT: number;
  railT: number;
}

export interface Enemy {
  id: number;
  type: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  rot: number;
  state: number;
  t: number;
  armor: boolean;
  alive: boolean;
  seed: number;
  age: number;
  /** knockback velocity */
  kx: number;
  ky: number;
  aimX: number;
  aimY: number;
  flash: number;
  /** multi-hit health (fractional with upgraded slash damage) */
  hp: number;
  maxHp: number;
  bossKind: 'none' | 'mini' | 'boss';
  variant: number;
  name: string;
  sub: string;
  color: string;
  /** i-frame cooldown so a single dash registers one clean slash on a boss/multi-HP foe */
  hitCd: number;
  /** cooldown before Afterburn wake ticks again on this enemy */
  burnCd: number;
  /** current boss phase (0 = normal, 1+ = enraged thresholds) */
  phase: number;
  /** current attack pattern index & step counter */
  atk: number;
  atkStep: number;
  /** auxiliary timer for ranged shots / minion summons */
  shootT: number;
  /** boss summon cooldown */
  summonT?: number;
  /** telegraphed shockwave radius for boss slams */
  slamR: number;
  /** position in the mini-boss roster (names, music and lessons); level bosses use `variant` */
  index?: number;
  /** set once the boss has shown its FINAL PUSH warning */
  warned?: boolean;
  /** phantoms cannot be damaged while phased */
  phased?: boolean;
  /** a boss that has fought past its overload time hits faster and denser */
  overloaded?: boolean;
  /** how many times this boss has been revived into a new phase (special milestone bosses) */
  reviveCount?: number;
  /** whether this boss has used its ultimate (floors 101+) */
  ultUsed?: boolean;
  lastAttack?: string;
}

export interface Bullet {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  color: string;
  age: number;
  life: number;
  alive: boolean;
  turn?: number;
  delay?: number;
  /** radians per second the bolt steers toward the player */
  homing?: number;
}

/** Piercing light-arrow fired by the Phantom Blades active skill. */
export interface PlayerBlade {
  x: number;
  y: number;
  px: number;
  py: number;
  vx: number;
  vy: number;
  angle: number;
  dmg: number;
  life: number;
  alive: boolean;
  hitIds: Set<number>;
  color?: string;
}

/** Plasma ribbon node left behind by the Afterburn Wake passive skill. */
export interface WakeNode {
  x: number;
  y: number;
  r: number;
  dmg: number;
  life: number;
  maxLife: number;
}

/** Visual chain-lightning bolt drawn between slashed & arc-zapped targets. */
export interface LightningArc {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  life: number;
  maxLife: number;
  color: string;
}

/** Orbiting light wisp from the Seeker Wisps passive skill. */
export interface Wisp {
  angle: number;
  x: number;
  y: number;
  zapCd: number;
}

export interface Mote {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  gold: boolean;
  life: number;
  age: number;
  alive: boolean;
  seed: number;
}

export interface Pickup {
  kind: number;
  x: number;
  y: number;
  life: number;
  age: number;
}

export interface Spawn {
  type: number;
  x: number;
  y: number;
  /** negative while still waiting for the staggered delay */
  t: number;
  dur: number;
  elite?: boolean;
  bossKind?: 'none' | 'mini' | 'boss';
  floor?: number;
}

export interface Boom {
  x: number;
  y: number;
  r: number;
  t: number;
  credit: boolean;
}

export interface BossHazard {
  ownerId: number;
  shape: 'circle' | 'line' | 'gravity' | 'slow';
  x: number;
  y: number;
  x2: number;
  y2: number;
  r: number;
  age: number;
  warning: number;
  duration: number;
  color: string;
  burst: number;
  fired: boolean;
}

export interface World {
  w: number;
  h: number;
  time: number;
  player: Player;
  enemies: Enemy[];
  bullets: Bullet[];
  blades: PlayerBlade[];
  wakes: WakeNode[];
  arcs: LightningArc[];
  wisps: Wisp[];
  motes: Mote[];
  pickups: Pickup[];
  spawns: Spawn[];
  booms: Boom[];
  hazards: BossHazard[];
  /** remaining seconds for MAGNET, FRENZY, CHRONO */
  pw: number[];
  mult: number;
  heat: number;
  comboT: number;
  score: number;
  kills: number;
  motesCollected: number;
  slicedBullets: number;
  bossDamage: number;
  damageTaken: number;
  bestChain: number;
  maxMult: number;
  playTime: number;
  demo: boolean;
  victory: boolean;
  sector: number;
  /** index into BOSS_ARENAS for boss floors, -1 otherwise */
  arena: number;
}

/** Raw behavior from one attempt, folded into the persistent play analysis. */
export interface AttemptTelemetry {
  floor: number;
  cleared: boolean;
  bossFight: boolean;
  time: number;
  damageTaken: number;
  kills: number;
  slicedBullets: number;
  bestChain: number;
  maxMult: number;
  bossDamage: number;
  bossMaxHp: number;
  dashes: number;
  distance: number;
  slashHits: number;
  skillCasts: number;
  skillDamage: number;
  dashDamage: number;
  maxHp: number;
}

export interface FloorResult {
  score: number;
  wave: number;
  cleared: boolean;
  victory: boolean;
  wasBoss: boolean;
  wasMiniBoss: boolean;
  kills: number;
  motes: number;
  slicedBullets: number;
  /** total boss health removed this floor; pays a bounty even on a failed attempt */
  bossDamage: number;
  damageTaken: number;
  bestChain: number;
  maxMult: number;
  time: number;
  /** what the player actually did, used to adapt the next attempt */
  telemetry?: AttemptTelemetry;
  /** boss details, present when a boss or mini-boss was defeated on this floor */
  bossName?: string;
  bossSub?: string;
  bossTip?: string;
  bossColor?: string;
}

export interface View {
  vw: number;
  vh: number;
  dpr: number;
  /** css px per world unit */
  scale: number;
  ox: number;
  oy: number;
}

export interface HudModel {
  score: number;
  best: number;
  shards: number;
  wave: number;
  maxWave: number;
  sectorName: string;
  foesLeft: number;
  foesTotal: number;
  mult: number;
  /** 0..1 time left before the multiplier starts decaying */
  combo: number;
  /** 0..1 progress to the next multiplier level */
  heat: number;
  hp: number;
  maxHp: number;
  shield: boolean;
  charges: number;
  maxCharges: number;
  magnet: number;
  frenzy: number;
  chrono: number;
  hint: string;
  dashFlash: number;
  hasSkill: boolean;
  skillName: string;
  skillColor: string;
  /** 0..1 (1 = ready to cast) */
  skillReady: number;
  skillCdSec: number;
  bossName: string;
  bossTag: string;
  bossColor: string;
  /** 0..1 when a boss or mini-boss is active, 0 otherwise */
  bossHp: number;
  bossArmor: boolean;
  /** true when a boss is at or below 25% HP (final push) */
  bossFinal: boolean;
}
