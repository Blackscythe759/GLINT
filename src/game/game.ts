import type { AudioEngine } from './audio';
import { getBossEncounter } from './bosses';
import { updateBoss, updateBossHazards, type BossCombat } from './boss-combat';
import { BOSS_ARENAS } from './arenas';
import { onRosterDeath, updateRosterEnemy, type RosterCtx } from './roster';
import { castUltimate } from './ultimates';
import {
  ASPECT_MAX,
  ASPECT_MIN,
  floorBudget,
  ROSTER_COUNT,
  ROSTER_UNLOCK_FLOOR,
  rosterHpScale,
  CHAIN_WORDS,
  COL,
  ENEMY,
  ENEMY_INFO,
  LEVEL_BOSSES,
  MAX_FLOOR,
  MINI_BOSSES,
  MOTE,
  miniBossHp,
  levelBossHp,
  type BossEntry,
  MULT,
  PLAYER,
  POWER,
  POWER_INFO,
  SECTORS,
  ST,
  WORLD_AREA,
} from './config';
import { Fx } from './fx';
import { Grid } from './grid';
import type { Hud } from './hud';
import { Input } from './input';
import { TAU, angleDiff, angleLerp, clamp, damp, fmt, rand, randInt, segCircle } from './math';
import {
  computePlayerStats,
  createDefaultProfile,
  getUltimateDef,
  skinForId,
  MAX_HP_CAP,
  type SkillId,
  type ComputedPlayerStats,
  type ProfileData,
} from './progression';
import { render } from './render';
import * as adaptive from './adaptive';
import * as store from './storage';
import type { AttemptTelemetry, Enemy, FloorResult, Mote, Pickup, Screen, View, World } from './types';

const MAX_BULLETS = 96;
const MAX_BLADES = 36;
const MAX_WAKES = 48;

let nextEnemyId = 1;

function floorTip(n: number): string {
  const k = Math.floor((n - 1) / 5);
  if (k >= 1 && k < ROSTER_COUNT && ROSTER_UNLOCK_FLOOR[k] === n) return `NEW ENEMY · ${ENEMY_INFO[k].name}`;
  if (n === 1) return 'DASH THROUGH ALL FOES TO CLEAR';
  if (n === 2) return 'THE HORDE GROWS FROM HERE ON';
  return n % 10 === 1 ? SECTORS[Math.floor((n - 1) / 10)].name : '';
}

export function isLevelBossFloor(n: number): boolean {
  return Number.isInteger(n) && n > 0 && n <= MAX_FLOOR && n % 10 === 0;
}

export function isMiniBossFloor(n: number): boolean {
  return Number.isInteger(n) && n > 0 && n <= MAX_FLOOR && n % 5 === 0 && n % 10 !== 0;
}

function createWorld(
  w: number,
  h: number,
  demo: boolean,
  sector: number,
  stats: ComputedPlayerStats,
  profile: ProfileData,
): World {
  const wispLv = !demo && profile.equippedSkills.includes('seeker_wisps') ? profile.skills.seeker_wisps : 0;
  const wispCount = wispLv > 0 ? 1 + (wispLv >= 3 ? 1 : 0) + (wispLv >= 5 ? 1 : 0) : 0;
  const wisps = [];
  for (let i = 0; i < wispCount; i++) {
    const a = (i / wispCount) * TAU;
    wisps.push({
      angle: a,
      x: w / 2 + Math.cos(a) * 44,
      y: h / 2 + Math.sin(a) * 44,
      zapCd: 0,
    });
  }

  const ultId = demo ? null : profile.equippedUltimate;
  const skillMaxCd =
    ultId && profile.ultimates[ultId] > 0 ? (getUltimateDef(ultId).cooldown?.(profile.ultimates[ultId]) ?? 0) : 0;

  return {
    w,
    h,
    time: 0,
    player: {
      x: w / 2,
      y: h / 2,
      vx: 0,
      vy: 0,
      px: w / 2,
      py: h / 2,
      angle: -Math.PI / 2,
      r: PLAYER.r,
      hp: demo ? Math.min(PLAYER.maxHp, MAX_HP_CAP) : Math.min(stats.maxHp, MAX_HP_CAP),
      maxHp: demo ? Math.min(PLAYER.maxHp, MAX_HP_CAP) : Math.min(stats.maxHp, MAX_HP_CAP),
      shield: false,
      charges: demo ? PLAYER.charges : stats.maxCharges,
      maxCharges: demo ? PLAYER.charges : stats.maxCharges,
      dashT: 0,
      dashGrace: 0,
      dashDX: 0,
      dashDY: 0,
      invuln: 0,
      alive: true,
      chain: 0,
      chainT: 0,
      trail: [],
      moved: 0,
      dashed: false,
      readyPulse: 0,
      thrust: 0,
      visualTier: demo ? 0 : stats.visualTier,
      skin: demo ? COL.player : skinForId(profile.skin).color,
      skillCd: 0,
      skillMaxCd,
      teleportT: 0,
      aegisT: 0,
      harvestKills: 0,
      dilationCd: 0,
      tidalSlices: 0,
      reborn: false,
      slowT: 0,
      railT: 0,
    },
    enemies: [],
    bullets: [],
    blades: [],
    wakes: [],
    arcs: [],
    wisps,
    motes: [],
    pickups: [],
    spawns: [],
    booms: [],
    hazards: [],
    pw: [0, 0, 0, 0, 0, 0],
    mult: 1,
    heat: 0,
    comboT: 0,
    score: 0,
    kills: 0,
    motesCollected: 0,
    slicedBullets: 0,
    bossDamage: 0,
    damageTaken: 0,
    bestChain: 0,
    maxMult: 1,
    playTime: 0,
    demo,
    victory: false,
    sector,
    arena: -1,
  };
}

function makeEnemy(
  type: number,
  x: number,
  y: number,
  opts?: { elite?: boolean; bossKind?: 'none' | 'mini' | 'boss'; floor?: number },
): Enemy {
  const kind = opts?.bossKind ?? 'none';
  const floor = opts?.floor ?? 1;
  const id = nextEnemyId++;

  if (kind === 'mini') {
    const index = clamp(Math.floor((floor - 5) / 10), 0, MINI_BOSSES.length - 1);
    const arch = MINI_BOSSES[index];
    const variant = index;
    const hp = miniBossHp(floor);
    const startArmor = variant === 4 || floor >= 55;
    return {
      id,
      type: ENEMY.MINI_BOSS,
      x,
      y,
      vx: 0,
      vy: 0,
      r: arch.r,
      rot: rand(TAU),
      state: ST.SPAWN,
      t: 0,
      armor: startArmor,
      alive: true,
      seed: rand(TAU),
      age: 0,
      kx: 0,
      ky: 0,
      aimX: 0,
      aimY: 0,
      flash: 0,
      hp,
      maxHp: hp,
      bossKind: 'mini',
      variant,
      name: arch.name,
      index,
      sub: arch.sub,
      color: arch.color,
      hitCd: 0,
      burnCd: 0,
      phase: 0,
      atk: 0,
      atkStep: 0,
      shootT: 1.0,
      slamR: 150,
    };
  }

  if (kind === 'boss') {
    const variant = clamp(Math.floor(floor / 10) - 1, 0, LEVEL_BOSSES.length - 1);
    const data = LEVEL_BOSSES[variant];
    const hp = levelBossHp(floor);
    return {
      id,
      type: ENEMY.BOSS,
      x,
      y,
      vx: 0,
      vy: 0,
      r: data.r,
      rot: rand(TAU),
      state: ST.SPAWN,
      t: 0,
      armor: true,
      alive: true,
      seed: rand(TAU),
      age: 0,
      kx: 0,
      ky: 0,
      aimX: 0,
      aimY: 0,
      flash: 0,
      hp,
      maxHp: hp,
      bossKind: 'boss',
      variant,
      name: data.name,
      sub: data.sub,
      color: data.color,
      hitCd: 0,
      burnCd: 0,
      phase: 0,
      atk: 0,
      atkStep: 0,
      shootT: 1.2,
      slamR: 180,
    };
  }

  const info = ENEMY_INFO[type];
  const hp = info.hp * rosterHpScale(floor) * (opts?.elite ? 1.6 : 1);

  return {
    id,
    type,
    x,
    y,
    vx: 0,
    vy: 0,
    r: info.r,
    rot: rand(TAU),
    state: ST.SPAWN,
    t: 0,
    armor: !!info.armor || !!opts?.elite,
    alive: true,
    seed: rand(TAU),
    age: 0,
    kx: 0,
    ky: 0,
    aimX: 0,
    aimY: 0,
    flash: 0,
    hp,
    maxHp: hp,
    bossKind: 'none',
    variant: 0,
    name: info.name,
    sub: '',
    color: info.color,
    hitCd: 0,
    burnCd: 0,
    phase: 0,
    atk: 0,
    atkStep: 0,
    shootT: rand(0.7, 1.4),
    slamR: 0,
  };
}

const SPECIAL_BOSS_FLOORS = new Set([25, 50, 75, 100]);

export class Game {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  readonly fx = new Fx();
  readonly grid = new Grid();
  readonly input: Input;
  view: View = { vw: 1, vh: 1, dpr: 1, scale: 1, ox: 0, oy: 0 };
  world: World;
  screen: Screen = 'title';
  briefingFloor: number | null = null;
  private briefingKeepScore = false;
  best = 0;
  tutorial: boolean;
  bg: HTMLCanvasElement | null = null;

  onScreen: (s: Screen) => void = () => {};
  onFloorClear: (r: FloorResult) => void = () => {};
  onGameOver: (r: FloorResult) => void = () => {};
  onFloor: (floor: number) => void = () => {};
  onTutorialDone: () => void = () => {};
  /** A fresh climb started (score & leaderboard row reset). */
  onRunStart: () => void = () => {};
  /** The active climb is being abandoned (quit / retry) so it can be banked exactly once. */
  onRunAbandoned: () => void = () => {};

  private readonly audio: AudioEngine;
  private readonly hud: Hud;
  private profile: ProfileData = createDefaultProfile();
  private stats: ComputedPlayerStats = computePlayerStats(this.profile);
  private analysis: adaptive.PlayAnalysis = adaptive.loadAnalysis();
  private liveAnalysis: adaptive.PlayAnalysis = adaptive.loadAnalysis();
  private adaptive = adaptive.modifiersFor(this.analysis);
  private liveAdaptTimer = 2;
  /** per-attempt telemetry, folded into the play analysis when the floor ends */
  private tDashes = 0;
  private tDistance = 0;
  private tSlashHits = 0;
  private tSkillCasts = 0;
  private tSkillDamage = 0;
  private tDashDamage = 0;
  private tBossMaxHp = 0;
  private raf = 0;
  private last = 0;
  private running = false;
  /** hit-stop: seconds of frozen world time left */
  private freeze = 0;
  private timeScale = 1;
  private slowT = 0;
  private dyingT = 0;
  private clearCelebrationT = 0;
  private floorClearing = false;
  private overLock = 0;
  /** Current floor (1..MAX_FLOOR). */
  wave = 0;
  private currentStartFloor = 1;
  /** Cumulative score across consecutive cleared floors in a climb */
  runScore = 0;
  /** 0 = spawning queued packs, 1 = waiting for last enemies to die, 2 = brief intro before floor begins */
  private waveState: 0 | 1 | 2 = 2;
  private waveT = 0;
  private packQueue: { type: number; count: number }[] = [];
  private foesTotal = 0;
  private packT = 0;
  private moteT = 0;
  private speedMul = 1;
  private windupMul = 1;
  private wakeDist = 0;
  private hint = '';
  private musicLevel = -1;
  private demoSpawnT = 1.2;
  /** arena size relative to desktop; wave sizes scale with it */
  private density = 1;
  private firstPack = false;
  private aiDashT = 1.5;
  private aiDash = false;
  private aiX = 0;
  private aiY = 0;
  /** delayed callbacks, counted in real time so they survive slow-motion */
  private timeline: { at: number; fn: () => void }[] = [];
  private defeatedBoss: { name: string; sub: string; tip: string; color: string } | null = null;
  private runCommitted = false;
  private musicBossId = 0;
  private musicLayer = -1;

  constructor(canvas: HTMLCanvasElement, audio: AudioEngine, hud: Hud, tutorialDone: boolean) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('2D canvas is not available');
    this.ctx = ctx;
    this.audio = audio;
    this.hud = hud;
    this.tutorial = tutorialDone;
    this.profile = store.loadProfile();
    this.stats = computePlayerStats(this.profile);
    this.input = new Input(canvas);
    this.input.onPause = () => this.togglePause();
    this.input.onRestart = () => this.restart();
    this.input.onUnlock = () => this.audio.unlock();
    this.world = createWorld(1, 1, true, 0, this.stats, this.profile);
    this.resize();
    this.setupDemo();
    this.audio.startMusic();
    this.setMusic(0);
  }

  /** Reloads latest profile & upgraded Arrow/Skill stats from storage. */
  syncProfile(p?: ProfileData): void {
    this.profile = p ?? store.loadProfile();
    this.stats = computePlayerStats(this.profile);
    this.syncAnalysis(this.analysis);
  }

  /** Applies the latest learned play profile to every subsequent floor. */
  syncAnalysis(a?: adaptive.PlayAnalysis): void {
    this.analysis = adaptive.withPower(a ?? adaptive.loadAnalysis(), this.profile);
    this.liveAnalysis = this.analysis;
    this.adaptive = adaptive.modifiersFor(this.analysis);
  }

  /** Lets the current floor, including floor 1, answer live behavior instead of waiting for the next attempt. */
  private updateLiveAdaptation(dt: number): void {
    if (dt <= 0) return;
    this.liveAdaptTimer -= dt;
    if (this.liveAdaptTimer > 0) return;
    this.liveAdaptTimer = 1.5;
    const telemetry = this.attemptTelemetry(false);
    this.liveAnalysis = adaptive.liveAnalysis(this.analysis, telemetry, this.profile);
    this.adaptive = adaptive.modifiersFor(this.liveAnalysis);
    const diff = this.floorDifficulty(this.wave);
    this.speedMul = diff.speedMul;
    this.windupMul = diff.windupMul;
  }

  // ------------------------------------------------------------ lifecycle

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  destroy(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.input.destroy();
  }

  resize(): void {
    const vw = Math.max(1, window.innerWidth);
    const vh = Math.max(1, window.innerHeight);
    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    const maxPixels = 5_000_000;
    if (vw * vh * dpr * dpr > maxPixels) dpr = Math.sqrt(maxPixels / (vw * vh));
    const aspect = clamp(vw / vh, ASPECT_MIN, ASPECT_MAX);
    const density = aspect >= 1 ? 1 : 0.62 + 0.38 * clamp((aspect - 0.45) / 0.55, 0, 1);
    const area = WORLD_AREA * density;
    const h = Math.sqrt(area / aspect);
    const w = area / h;
    this.density = density;
    const scale = Math.min(vw / w, vh / h);
    this.view = { vw, vh, dpr, scale, ox: (vw - w * scale) / 2, oy: (vh - h * scale) / 2 };
    this.canvas.width = Math.round(vw * dpr);
    this.canvas.height = Math.round(vh * dpr);

    const world = this.world;
    world.w = w;
    world.h = h;
    const keep = (o: { x: number; y: number }, mx: number, my: number) => {
      o.x = clamp(o.x, mx, w - mx);
      o.y = clamp(o.y, my, h - my);
    };
    keep(world.player, 20, 20);
    world.enemies.forEach((e) => keep(e, e.r + 6, e.r + 6));
    world.bullets.forEach((b) => keep(b, 10, 10));
    world.motes.forEach((m) => keep(m, 40, 40));
    world.pickups.forEach((p) => keep(p, 50, 60));
    world.spawns.forEach((s) => keep(s, 30, 30));

    this.grid.resize(w, h, 2);
    const calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.fx.amp = clamp(Math.min(vw, vh) / 34, 5, 15) * (calm ? 0.3 : 1);
    this.makeBg();
  }

  private makeBg(): void {
    const c = document.createElement('canvas');
    c.width = this.canvas.width;
    c.height = this.canvas.height;
    const g = c.getContext('2d');
    if (!g) return;
    const W = c.width;
    const H = c.height;
    const sec = SECTORS[clamp(this.world.sector, 0, SECTORS.length - 1)];
    const arena = this.world.arena >= 0 ? BOSS_ARENAS[clamp(this.world.arena, 0, BOSS_ARENAS.length - 1)] : null;
    g.fillStyle = COL.bg;
    g.fillRect(0, 0, W, H);
    const cx = W / 2;
    const cy = H * 0.46;
    const R = Math.max(W, H) * 0.72;
    const grad = g.createRadialGradient(cx, cy, 0, cx, cy, R);
    grad.addColorStop(0, arena ? arena.glow : sec.nebula);
    grad.addColorStop(0.48, 'rgba(22, 18, 68, 0.38)');
    grad.addColorStop(1, 'rgba(5, 5, 13, 0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, W, H);
    const cloud = (x: number, y: number, r: number, color: string) => {
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, color);
      gr.addColorStop(1, 'rgba(0, 0, 0, 0)');
      g.fillStyle = gr;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    };
    cloud(W * 0.2, H * 0.25, Math.max(W, H) * 0.4, 'rgba(130, 60, 210, 0.10)');
    cloud(W * 0.85, H * 0.8, Math.max(W, H) * 0.45, 'rgba(40, 160, 190, 0.08)');
    const dpr = this.view.dpr;
    for (let i = 0; i < 80; i++) {
      const x = Math.random() * W;
      const y = Math.random() * H;
      g.fillStyle = `rgba(205, 200, 255, ${0.06 + Math.random() * 0.2})`;
      g.beginPath();
      g.arc(x, y, (0.5 + Math.random()) * dpr, 0, TAU);
      g.fill();
    }
    this.bg = c;
  }

  // ------------------------------------------------------------ screens & floor launch

  private setScreen(s: Screen): void {
    this.screen = s;
    this.input.enabled = s === 'playing';
    this.input.reset();
    this.onScreen(s);
  }

  private setMusic(level: number): void {
    if (level === this.musicLevel) return;
    this.musicLevel = level;
    this.audio.setIntensity(level);
  }

  /** Boss floors always stop at the briefing, including retries and replays. */
  startGame(floor = 1, keepRunScore = false): void {
    const target = clamp(Math.floor(floor) || 1, 1, MAX_FLOOR);
    if (getBossEncounter(target)) {
      this.briefingFloor = target;
      this.briefingKeepScore = keepRunScore;
      this.timeline = [];
      // a calm, empty arena sits behind the briefing; nothing runs until the player confirms
      this.setupDemo();
      this.audio.setBoss(null);
      this.audio.setDuck(.65);
      this.setMusic(0);
      this.setScreen('briefing');
      return;
    }
    this.briefingFloor = null;
    this.launchFloor(target, keepRunScore);
  }

  beginBossFight(): void {
    if (this.screen !== 'briefing' || this.briefingFloor === null) return;
    const floor = this.briefingFloor;
    this.briefingFloor = null;
    this.launchFloor(floor, this.briefingKeepScore);
  }

  private launchFloor(floor: number, keepRunScore: boolean): void {
    this.audio.unlock();
    this.syncProfile();
    const targetFloor = clamp(Math.floor(floor) || 1, 1, MAX_FLOOR);
    this.currentStartFloor = targetFloor;
    if (!keepRunScore) {
      this.runScore = 0;
      this.onRunStart();
    }

    const sector = clamp(Math.floor((targetFloor - 1) / 10), 0, SECTORS.length - 1);
    const { w, h } = this.world;
    this.world = createWorld(w, h, false, sector, this.stats, this.profile);
    this.world.score = this.runScore;
    const encounter = getBossEncounter(targetFloor);
    this.world.arena = encounter ? encounter.ordinal - 1 : -1;
    this.makeBg();
    this.fx.clear();

    this.tDashes = 0;
    this.tDistance = 0;
    this.tSlashHits = 0;
    this.tSkillCasts = 0;
    this.tSkillDamage = 0;
    this.tDashDamage = 0;
    this.tBossMaxHp = 0;
    this.liveAnalysis = this.analysis;
    this.liveAdaptTimer = 2;
    this.wave = targetFloor - 1;
    this.waveState = 2;
    this.waveT = 0.35;
    this.packQueue = [];
    this.foesTotal = 0;
    this.floorClearing = false;
    this.clearCelebrationT = 0;
    this.freeze = 0;
    this.timeScale = 1;
    this.slowT = 0;
    this.wakeDist = 0;
    this.hint = '';
    this.defeatedBoss = null;
    this.runCommitted = false;
    this.timeline = [];
    this.musicBossId = 0;
    this.musicLayer = -1;
    this.audio.setBoss(null);

    // 6 greeting motes to sweep up right as the floor begins
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU + rand(-0.25, 0.25);
      const r = rand(125, 220);
      this.addMote(
        clamp(w / 2 + Math.cos(a) * r, 50, w - 50),
        clamp(h / 2 + Math.sin(a) * r, 50, h - 50),
        false,
      );
    }

    this.audio.setDuck(1);
    this.audio.startMusic();
    this.setMusic(1);
    this.setScreen('playing');
  }

  /** Advance to the next floor after clearing the current one, carrying your climb score & fresh upgrades! */
  nextFloor(): void {
    if (this.wave >= MAX_FLOOR) return;
    this.startGame(this.wave + 1, true);
  }

  toTitle(): void {
    if (this.screen === 'playing' || this.screen === 'paused') this.onRunAbandoned();
    this.briefingFloor = null;
    this.timeline = [];
    this.audio.setBoss(null);
    this.musicBossId = 0;
    this.runScore = 0;
    this.setupDemo();
    this.audio.setDuck(1);
    this.audio.startMusic();
    this.setMusic(0);
    this.setScreen('title');
  }

  private setupDemo(): void {
    const { w, h } = this.world;
    this.world = createWorld(w, h, true, 0, this.stats, this.profile);
    this.makeBg();
    this.fx.clear();
    this.freeze = 0;
    this.timeScale = 1;
    this.slowT = 0;
    this.floorClearing = false;
    this.demoSpawnT = 1.2;
    this.speedMul = 1;
    this.windupMul = 1;
    for (let i = 0; i < 7; i++) this.spawnMote(5);
  }

  togglePause(): void {
    if (this.screen === 'playing' && !this.floorClearing) this.pause();
    else if (this.screen === 'paused') this.resume();
  }

  pause(): void {
    if (this.screen !== 'playing' || this.floorClearing) return;
    this.audio.setDuck(0.4);
    this.setScreen('paused');
  }

  resume(): void {
    if (this.screen !== 'paused') return;
    this.audio.setDuck(1);
    this.last = performance.now();
    this.setScreen('playing');
  }

  /** Instant retry of the current floor from play, pause, floorclear, or game over. */
  restart(): void {
    const s = this.screen;
    if (s === 'playing' || s === 'paused') this.onRunAbandoned();
    if (s === 'playing' || s === 'paused' || s === 'floorclear') {
      this.startGame(this.currentStartFloor, false);
    } else if (s === 'gameover' && this.overLock <= 0) {
      this.startGame(this.currentStartFloor, false);
    }
  }

  /**
   * Called when the page is closed mid-run. Returns the run's stats exactly once, so kills,
   * motes and combat Shards are saved instead of lost. Later calls return null.
   */
  takeQuitSnapshot(): FloorResult | null {
    const w = this.world;
    if (w.demo || this.runCommitted || this.wave < 1 || this.screen === 'title' || this.screen === 'briefing') return null;
    this.runCommitted = true;
    return {
      score: w.score,
      wave: this.wave,
      cleared: false,
      victory: false,
      wasBoss: isLevelBossFloor(this.wave),
      wasMiniBoss: isMiniBossFloor(this.wave),
      kills: w.kills,
      motes: w.motesCollected,
      slicedBullets: w.slicedBullets,
      bossDamage: w.bossDamage,
      damageTaken: w.damageTaken,
      bestChain: w.bestChain,
      maxMult: w.maxMult,
      time: w.playTime,
      telemetry: this.attemptTelemetry(false),
    };
  }

  /** Dash request from the on-screen touch button. */
  dash(): void {
    this.input.queueDash();
  }

  /** Active Skill request from the on-screen button. */
  castSkill(): void {
    this.input.queueSkill();
  }

  // ------------------------------------------------------------ main loop

  private frame = (now: number): void => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.frame);
    const realDt = clamp((now - this.last) / 1000, 0, 0.05);
    this.last = now;
    this.update(realDt);
    render(this);
  };

  private update(realDt: number): void {
    const w = this.world;
    this.fx.updateReal(realDt);
    if (this.screen === 'paused' || this.screen === 'briefing') return;
    if (this.timeline.length > 0) {
      for (const ev of this.timeline) ev.at -= realDt;
      const due = this.timeline.filter((ev) => ev.at <= 0);
      if (due.length > 0) {
        this.timeline = this.timeline.filter((ev) => ev.at > 0);
        for (const ev of due) ev.fn();
      }
    }
    let dt = 0;
    if (this.freeze > 0) {
      this.freeze -= realDt;
      this.input.dragX = 0;
      this.input.dragY = 0;
    } else {
      if (this.slowT > 0) {
        this.slowT -= realDt;
        if (this.slowT <= 0) this.timeScale = 1;
      }
      dt = realDt * this.timeScale;
    }
    w.time += dt;

    const s = this.screen;
    if (s === 'playing' || s === 'title') {
      this.step(dt, realDt);
    } else if (s === 'dying') {
      this.stepWorld(dt, false);
      this.dyingT -= realDt;
      if (this.dyingT <= 0) this.finishGameOver();
    } else if (s === 'floorclear') {
      // calm ambient drift behind the Floor Clear reward modal
      this.stepWorld(dt * 0.25, false);
      this.overLock -= realDt;
    } else if (s === 'gameover') {
      const p = w.player;
      const t = w.time;
      p.x = w.w / 2 + Math.cos(t * 0.4) * w.w * 0.3;
      p.y = w.h / 2 + Math.sin(t * 0.53) * w.h * 0.3;
      this.stepWorld(dt * 0.35, false);
      this.overLock -= realDt;
    }

    this.grid.update(dt);
    this.fx.update(dt);
    if (s === 'playing') this.pushHud();
  }

  private step(dt: number, realDt: number): void {
    if (this.screen === 'playing' && !this.world.demo && !this.floorClearing) this.updateLiveAdaptation(dt);
    if (dt <= 0 && !this.floorClearing) return;
    this.syncBossMusic();
    const w = this.world;
    if (w.demo) {
      this.demoDirector(dt);
    } else if (this.floorClearing) {
      this.clearCelebrationT -= realDt;
      if (this.clearCelebrationT <= 0) {
        this.finishFloorClear();
        return;
      }
    } else {
      this.director(dt);
      this.timers(dt);
      this.updateHint();
      w.playTime += dt;
      if (!w.demo && !this.floorClearing) {
        const p = w.player;
        if (p.teleportT > 0) {
          p.teleportT = Math.max(0, p.teleportT - dt);
          p.vx = 0; p.vy = 0; p.dashT = 0;
          this.input.enabled = false;
        } else {
          this.input.enabled = true;
        }
      }
      const bossActive = this.activeBoss() !== null;
      this.setMusic(
        bossActive ? 5 : Math.min(5, 1 + Math.floor(w.mult / 3) + Math.floor(this.wave / 15)),
      );
    }
    this.stepWorld(dt, true);
  }

  /** Keeps the adaptive boss theme in step with whichever boss (if any) is alive. */
  private syncBossMusic(): void {
    const boss = this.activeBoss();
    const id = boss ? boss.id : 0;
    if (id !== this.musicBossId) {
      this.musicBossId = id;
      this.musicLayer = -1;
      this.audio.setBoss(boss ? this.dataOf(boss).music : null);
    }
    if (boss) {
      const frac = boss.hp / Math.max(1, boss.maxHp);
      const layer = frac <= 0.25 ? 2 : boss.phase >= 1 ? 1 : 0;
      if (layer !== this.musicLayer) {
        this.musicLayer = layer;
        this.audio.setBossLayer(layer);
      }
    }
  }

  /** Name, colour, lesson and music for a mini-boss or level boss. */
  private dataOf(e: Enemy): BossEntry {
    return getBossEncounter(e.bossKind === 'boss' ? (e.variant + 1) * 10 : (e.index ?? 0) * 10 + 5)!;
  }

  /** Runs `fn` after `sec` seconds of real time (unaffected by slow-motion). */
  private after(sec: number, fn: () => void): void {
    this.timeline.push({ at: sec, fn });
  }

  /** Cinematic boss kill: freeze, slow-motion, rolling shockwaves and a victory roar. */
  private bossDeathSequence(e: Enemy): void {
    const big = e.bossKind === 'boss';
    const data = this.dataOf(e);
    this.clearBulletsNear(e.x, e.y, 2000);
    this.audio.bossDown(big);
    this.hitStop(big ? 0.24 : 0.15);
    this.slowMo(0.2, big ? 1.6 : 0.95);
    this.fx.flash = Math.max(this.fx.flash, big ? 0.8 : 0.5);
    this.fx.shake(big ? 1 : 0.7);
    this.fx.banner(
      big ? 'BOSS DOWN!' : 'MINI-BOSS DOWN!',
      data.name,
      e.color,
      '#ffffff',
      0.2,
      big ? 50 : 40,
      big ? 2.6 : 1.9,
    );
    const waves = big ? 5 : 3;
    for (let i = 1; i <= waves; i++) {
      this.after(0.22 * i, () => {
        const px = e.x + rand(-e.r * 0.6, e.r * 0.6);
        const py = e.y + rand(-e.r * 0.6, e.r * 0.6);
        this.fx.ring(px, py, i % 2 ? e.color : '#ffffff', e.r * 0.5, e.r + 140 + i * 50, 0.6, 5 + i);
        this.fx.burst(px, py, e.color, big ? 46 : 26, 620, 0.9, 2.6);
        this.fx.burst(px, py, '#ffffff', 12, 360, 0.5, 1.8);
        this.fx.debris(px, py, e.color, big ? 14 : 6, 420);
        this.grid.impulse(px, py, 360, 820);
        this.fx.shake(0.45);
        this.fx.flash = Math.max(this.fx.flash, 0.2);
      });
    }
    this.after(0.22 * waves + 0.3, () => {
      const w = this.world;
      const n = big ? 6 : 3;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU;
        this.addMote(
          clamp(e.x + Math.cos(a) * (e.r + 70), 50, w.w - 50),
          clamp(e.y + Math.sin(a) * (e.r + 70), 50, w.h - 50),
          true,
        );
      }
      this.fx.ring(e.x, e.y, COL.gold, 10, Math.hypot(w.w, w.h) * 0.6, 0.9, 10);
    });
  }

  private stepWorld(dt: number, active: boolean): void {
    if (dt <= 0) return;
    const w = this.world;
    if (active) this.updatePlayer(dt);
    this.updateWisps(dt, active);
    this.updateWakes(dt, active);
    this.updateBlades(dt, active);
    this.updateArcs(dt);
    this.updateSpawns(dt);
    this.updateEnemies(dt, active && !this.floorClearing);
    this.updateBullets(dt, active && !this.floorClearing);
    updateBossHazards(this.bossContext(), w.pw[POWER.CHRONO] > 0 ? dt * .32 : dt, active && !this.floorClearing);
    this.updateBooms(dt);
    this.updateMotes(dt, active);
    this.updatePickups(dt, active);

    const es = w.enemies;
    let n = 0;
    for (let i = 0; i < es.length; i++) if (es[i].alive) es[n++] = es[i];
    es.length = n;

    const bs = w.bullets;
    n = 0;
    for (let i = 0; i < bs.length; i++) if (bs[i].alive) bs[n++] = bs[i];
    bs.length = n;

    const bl = w.blades;
    n = 0;
    for (let i = 0; i < bl.length; i++) if (bl[i].alive) bl[n++] = bl[i];
    bl.length = n;

    const ms = w.motes;
    n = 0;
    for (let i = 0; i < ms.length; i++) if (ms[i].alive) ms[n++] = ms[i];
    ms.length = n;

    const ps = w.pickups;
    n = 0;
    for (let i = 0; i < ps.length; i++) if (ps[i].life > 0) ps[n++] = ps[i];
    ps.length = n;
  }

  private hitStop(t: number): void {
    if (t > this.freeze) this.freeze = t;
  }

  private slowMo(scale: number, dur: number): void {
    if (this.screen === 'dying') return;
    this.timeScale = scale;
    this.slowT = dur;
  }

  private activeBoss(): Enemy | null {
    const es = this.world.enemies;
    for (let i = 0; i < es.length; i++) {
      const e = es[i];
      if (e.alive && e.bossKind !== 'none') return e;
    }
    return null;
  }

  private foesRemaining(): number {
    const w = this.world;
    let queued = 0;
    for (let i = 0; i < this.packQueue.length; i++) queued += this.packQueue[i].count;
    return w.enemies.length + w.spawns.length + queued;
  }

  private has(id: SkillId): boolean {
    return this.profile.equippedSkills.includes(id) && this.profile.skills[id] > 0;
  }

  private lv(id: SkillId): number {
    return this.has(id) ? this.profile.skills[id] : 0;
  }

  private rosterCtx(credit = false): RosterCtx {
    const world = this.world;
    return {
      world,
      fx: this.fx,
      audio: this.audio,
      floor: this.wave,
      speed: this.speedMul,
      windup: this.windupMul,
      shot: (x, y, a, speed, color, r, options) => this.fireBullet(x, y, a, speed, color, r, options),
      hazard: (h) => {
        if (world.hazards.length < 32) world.hazards.push({ ...h, age: 0, fired: false });
      },
      boom: (x, y, r) => this.queueBoom(x, y, r, credit),
      spawn: (type, x, y) => {
        world.spawns.push({ type, x, y, t: 0, dur: 0.5, floor: this.wave });
        this.foesTotal += 1;
      },
      hurt: (x, y) => this.hurtPlayer(x, y),
    };
  }

  // ------------------------------------------------------------ player & skills

  private updatePlayer(dt: number): void {
    const w = this.world;
    const p = w.player;
    const frenzy = w.pw[POWER.FRENZY] > 0;
    const moveSpd = PLAYER.speed * (w.demo ? 1 : this.stats.speedMul) * (p.slowT > 0 ? 0.55 : 1);
    const dashSpd = PLAYER.dashSpeed * (w.demo ? 1 : this.stats.dashSpeedMul);
    let ix = 0;
    let iy = 0;
    let touch = false;

    if (w.demo) {
      this.ai(dt);
      ix = this.aiX;
      iy = this.aiY;
      if (this.aiDash) {
        this.aiDash = false;
        if (p.dashT <= 0 && p.charges >= 1) this.startDash(ix, iy, false);
      }
    } else {
      const inp = this.input;
      const wantDash = inp.takeDash();
      const wantSkill = inp.takeSkill();
      if (inp.joyActive) {
        ix = inp.joyX;
        iy = inp.joyY;
      } else if (inp.dragging) {
        touch = true;
        const k = PLAYER.touchGain / this.view.scale / dt;
        let vx = inp.dragX * k;
        let vy = inp.dragY * k;
        inp.dragX = 0;
        inp.dragY = 0;
        const sp = Math.hypot(vx, vy);
        const max = moveSpd * PLAYER.touchSpeedMul;
        if (sp > max) {
          vx *= max / sp;
          vy *= max / sp;
        }
        p.vx = vx;
        p.vy = vy;
      } else {
        const a = inp.axis();
        ix = a.x;
        iy = a.y;
      }
      if (wantDash && p.dashT <= 0 && (p.charges >= 1 || frenzy)) this.startDash(ix, iy, touch);
      if (wantSkill && !this.floorClearing) this.tryActivateSkill();
    }

    p.px = p.x;
    p.py = p.y;
    if (p.dashT > 0) {
      p.dashT -= dt;
      const k = 0.5 + 0.5 * Math.max(0, p.dashT / PLAYER.dashTime);
      p.vx = p.dashDX * dashSpd * k;
      p.vy = p.dashDY * dashSpd * k;
      this.fx.ghost(p.x, p.y, p.angle);

      // Afterburn Wake passive skill: leave scorching plasma nodes behind dash
      if (!w.demo && this.has('afterburn')) {
        const lv = this.lv('afterburn') || 0;
        if (lv > 0) {
          this.wakeDist += Math.hypot(p.vx, p.vy) * dt;
          if (this.wakeDist >= 26 && w.wakes.length < MAX_WAKES) {
            this.wakeDist = 0;
            const dur = 1.5 + lv * 0.25;
            w.wakes.push({
              x: p.x,
              y: p.y,
              r: 22 + lv * 2.5,
              dmg: (1.4 + lv * 0.65) * 0.25,
              life: dur,
              maxLife: dur,
            });
          }
        }
      }

      if (p.dashT <= 0) {
        p.vx = p.dashDX * moveSpd * 0.8;
        p.vy = p.dashDY * moveSpd * 0.8;
        p.chainT = 0.35;
        const echo = this.lv('shadow_step');
        if (echo > 0) {
          const radius = 90 + echo * 12;
          this.fx.ring(p.x, p.y, '#cf6eff', 10, radius, 0.3, 4);
          for (const e of w.enemies) {
            if (e.alive && !e.phased && Math.hypot(e.x - p.x, e.y - p.y) < radius + e.r) {
              this.damageEnemyBySkill(e, 1.5 + echo * 0.6, p.x, p.y, 260);
            }
          }
        }
        const molten = !w.demo && this.has('molten_heart') ? this.lv('molten_heart') : 0;
        if (molten > 0 && w.wakes.length < MAX_WAKES) {
          const duration = 3 + molten * .25;
          w.wakes.push({ x: p.x, y: p.y, r: 65 + molten * 7, dmg: (1.4 + molten * .4) * .25, life: duration, maxLife: duration });
          this.fx.ring(p.x, p.y, '#ff7b3d', 6, 65 + molten * 7, .4, 3);
        }
      }
    } else if (!touch) {
      const k = damp(PLAYER.accel, dt);
      const top = moveSpd * (frenzy ? 1.15 : 1);
      p.vx += (ix * top - p.vx) * k;
      p.vy += (iy * top - p.vy) * k;
    }
    p.x += p.vx * dt;
    p.y += p.vy * dt;

    const m = p.r + 6;
    if (p.x < m) {
      p.x = m;
      if (p.dashT > 0) this.bump(1, 0);
    } else if (p.x > w.w - m) {
      p.x = w.w - m;
      if (p.dashT > 0) this.bump(-1, 0);
    }
    if (p.y < m) {
      p.y = m;
      if (p.dashT > 0) this.bump(0, 1);
    } else if (p.y > w.h - m) {
      p.y = w.h - m;
      if (p.dashT > 0) this.bump(0, -1);
    }

    const moved = Math.hypot(p.x - p.px, p.y - p.py);
    p.moved += moved;
    if (!w.demo) this.tDistance += moved;
    if (moved > 1.5) {
      p.trail.push(p.x, p.y);
      const max = PLAYER.trailLen * 2;
      if (p.trail.length > max) p.trail.splice(0, p.trail.length - max);
    }

    const sp = Math.hypot(p.vx, p.vy);
    if (p.dashT <= 0 && sp > 30) p.angle = angleLerp(p.angle, Math.atan2(p.vy, p.vx), damp(22, dt));
    p.thrust = p.dashT > 0 ? 1 : clamp(sp / moveSpd, 0, 1);
    if (p.dashT <= 0 && p.thrust > 0.35 && Math.random() < dt * 42) {
      const back = p.angle + Math.PI;
      this.fx.burst(
        p.x + Math.cos(back) * 9,
        p.y + Math.sin(back) * 9,
        COL.trail,
        1,
        130,
        0.26,
        1.3,
        0.7,
        back,
      );
    }

    if (p.dashGrace > 0) p.dashGrace -= dt;
    if (p.slowT > 0) p.slowT -= dt;
    if (p.invuln > 0) p.invuln -= dt;
    if (p.chainT > 0) p.chainT -= dt;
    if (p.readyPulse > 0) p.readyPulse = Math.max(0, p.readyPulse - dt * 2.5);
    if (p.skillCd > 0) p.skillCd = Math.max(0, p.skillCd - dt);
    p.dilationCd = Math.max(0, p.dilationCd - dt);

    const rail = this.lv('railstorm');
    if (rail > 0) {
      p.railT -= dt;
      if (p.railT <= 0) {
        let target: Enemy | null = null;
        let best = 620;
        for (const e of w.enemies) {
          if (!e.alive || e.state === ST.SPAWN) continue;
          const d = Math.hypot(e.x - p.x, e.y - p.y);
          if (d < best) {
            best = d;
            target = e;
          }
        }
        if (target) {
          const a = Math.atan2(target.y - p.y, target.x - p.x);
          for (const off of [-0.04, 0.04]) {
            if (w.blades.length >= MAX_BLADES) break;
            w.blades.push({
              x: p.x, y: p.y, px: p.x, py: p.y,
              vx: Math.cos(a + off) * 1350, vy: Math.sin(a + off) * 1350,
              angle: a + off, dmg: 2 + rail * 0.5, life: 0.9, alive: true, hitIds: new Set(), color: '#b8dcff',
            });
          }
          this.audio.lunge();
          p.railT = 3.2 - rail * 0.3;
        } else {
          p.railT = 0.2;
        }
      }
    }

    const recharge = w.demo ? PLAYER.recharge : this.stats.recharge;
    const before = Math.floor(p.charges);
    p.charges = Math.min(p.maxCharges, p.charges + (dt / recharge) * (frenzy ? 3 : 1));
    if (Math.floor(p.charges) > before) {
      p.readyPulse = 1;
      this.fx.ring(p.x, p.y, COL.playerEdge, 10, 32, 0.25, 2);
      if (!w.demo) this.audio.charge();
    }
  }

  private tryActivateSkill(): void {
    const p = this.world.player;
    const id = this.profile.equippedUltimate;
    if (!id || p.skillCd > 0 || !p.alive || this.floorClearing) return;
    const level = this.profile.ultimates[id];
    if (!(level > 0)) return;
    const world = this.world;
    const def = getUltimateDef(id);
    if (
      !castUltimate(
        {
          world,
          fx: this.fx,
          grid: this.grid,
          audio: this.audio,
          level,
          damage: (e, amount, x, y, push) => this.damageEnemyBySkill(e, amount, x, y, push),
          clearPlasma: (x, y, r) => this.clearBulletsNear(x, y, r),
          later: (delay, fn) =>
            this.after(delay, () => {
              if (this.world === world && this.screen === 'playing' && !this.floorClearing) fn();
            }),
        },
        id,
      )
    ) {
      return;
    }
    p.skillCd = p.skillMaxCd = def.cooldown?.(level) ?? 30;
    p.invuln = Math.max(p.invuln, 0.6);
    this.tSkillCasts += 1;
  }

  private damageEnemyBySkill(e: Enemy, dmg: number, fromX: number, fromY: number, pushForce = 220): void {
    if (!e.alive || e.phased) return;
    const before = Math.max(0, e.hp);
    const dx = e.x - fromX;
    const dy = e.y - fromY;
    const d = Math.hypot(dx, dy) || 1;
    e.kx += (dx / d) * pushForce * (e.bossKind !== 'none' ? 0.35 : 1);
    e.ky += (dy / d) * pushForce * (e.bossKind !== 'none' ? 0.35 : 1);

    if (e.armor) {
      e.armor = false;
      e.flash = 1;
      this.fx.debris(e.x, e.y, COL.armor, 10, 360);
      this.fx.ring(e.x, e.y, COL.armor, e.r, e.r + 42, 0.25, 3);
      this.audio.clank();
      const rem = dmg - 1;
      if (rem > 0.1) e.hp -= rem;
    } else {
      const dealt = Math.min(dmg, e.hp);
      e.hp -= dmg;
      e.flash = 1;
      if (e.bossKind !== 'none') this.world.bossDamage += dealt;
    }

    this.tSkillDamage += Math.max(0, before - Math.max(0, e.hp));

    if (e.hp <= 0) {
      this.killEnemy(e, true);
    } else if (!this.world.demo) {
      const pts = Math.round(60 * this.world.mult);
      this.world.score += pts;
      this.fx.burst(e.x, e.y, e.color, 10, 320, 0.3, 1.6);
    }
  }

  private updateWisps(dt: number, active: boolean): void {
    const w = this.world;
    const p = w.player;
    if (w.wisps.length === 0 || !p.alive) return;
    const lv = this.lv('seeker_wisps');
    if (lv <= 0) return;
    const zapDmg = 0.65 + lv * 0.3;

    for (let i = 0; i < w.wisps.length; i++) {
      const wisp = w.wisps[i];
      wisp.angle += dt * 3.9;
      wisp.x = p.x + Math.cos(wisp.angle) * 44;
      wisp.y = p.y + Math.sin(wisp.angle) * 44;
      if (wisp.zapCd > 0) wisp.zapCd -= dt;
      if (!active || this.floorClearing) continue;

      // Intercept enemy bullets
      for (let j = 0; j < w.bullets.length; j++) {
        const b = w.bullets[j];
        if (!b.alive) continue;
        if (Math.hypot(b.x - wisp.x, b.y - wisp.y) <= b.r + 12) {
          b.alive = false;
          this.fx.burst(b.x, b.y, '#ff92d0', 6, 220, 0.22, 1.3);
          this.audio.slice();
        }
      }

      // Zap nearby enemies while flying or dashing
      const moving = Math.hypot(p.vx, p.vy) > 25 || p.dashT > 0;
      if (moving && wisp.zapCd <= 0) {
        for (let j = 0; j < w.enemies.length; j++) {
          const e = w.enemies[j];
          if (!e.alive || e.state === ST.SPAWN) continue;
          if (Math.hypot(e.x - wisp.x, e.y - wisp.y) <= e.r + 12) {
            wisp.zapCd = 0.85 - lv * 0.06;
            this.damageEnemyBySkill(e, zapDmg, wisp.x, wisp.y, 140);
            break;
          }
        }
      }
    }
  }

  private updateWakes(dt: number, active: boolean): void {
    const w = this.world;
    const wakes = w.wakes;
    for (let i = wakes.length - 1; i >= 0; i--) {
      const node = wakes[i];
      node.life -= dt;
      if (node.life <= 0) {
        wakes.splice(i, 1);
        continue;
      }
      if (!active || this.floorClearing) continue;
      for (let j = 0; j < w.enemies.length; j++) {
        const e = w.enemies[j];
        if (!e.alive || e.state === ST.SPAWN || e.burnCd > 0) continue;
        if (Math.hypot(e.x - node.x, e.y - node.y) <= e.r + node.r) {
          e.burnCd = 0.25;
          this.damageEnemyBySkill(e, node.dmg, node.x, node.y, 60);
        }
      }
    }
  }

  private updateBlades(dt: number, active: boolean): void {
    const w = this.world;
    const bs = w.blades;
    for (let i = 0; i < bs.length; i++) {
      const b = bs[i];
      if (!b.alive) continue;
      b.px = b.x;
      b.py = b.y;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.life -= dt;
      if (b.life <= 0 || b.x < -30 || b.x > w.w + 30 || b.y < -30 || b.y > w.h + 30) {
        b.alive = false;
        continue;
      }
      if (!active || this.floorClearing) continue;

      // Slice enemy bullets in path
      for (let j = 0; j < w.bullets.length; j++) {
        const eb = w.bullets[j];
        if (!eb.alive) continue;
        if (segCircle(b.px, b.py, b.x, b.y, eb.x, eb.y, eb.r + 12)) {
          eb.alive = false;
          this.fx.burst(eb.x, eb.y, COL.mote, 5, 220, 0.2, 1.2);
        }
      }

      // Pierce enemies
      for (let j = 0; j < w.enemies.length; j++) {
        const e = w.enemies[j];
        if (!e.alive || e.state === ST.SPAWN || b.hitIds.has(e.id)) continue;
        if (segCircle(b.px, b.py, b.x, b.y, e.x, e.y, e.r + 12)) {
          b.hitIds.add(e.id);
          this.damageEnemyBySkill(e, b.dmg, b.px, b.py, 200);
        }
      }
    }
  }

  private updateArcs(dt: number): void {
    const arcs = this.world.arcs;
    for (let i = arcs.length - 1; i >= 0; i--) {
      arcs[i].life -= dt;
      if (arcs[i].life <= 0) arcs.splice(i, 1);
    }
  }

  private triggerArcLightning(source: Enemy): void {
    const w = this.world;
    if (w.demo || !this.has('arc_chain')) return;
    const lv = this.lv('arc_chain') || 0;
    if (lv <= 0) return;

    const maxTargets = 1 + Math.floor((lv + 1) / 2);
    const range = 175 + lv * 22;
    const dmg = 0.7 + lv * 0.35;

    const candidates: { e: Enemy; d: number }[] = [];
    for (let i = 0; i < w.enemies.length; i++) {
      const o = w.enemies[i];
      if (!o.alive || o.id === source.id || o.state === ST.SPAWN) continue;
      const d = Math.hypot(o.x - source.x, o.y - source.y);
      if (d <= range + o.r) candidates.push({ e: o, d });
    }
    candidates.sort((a, b) => a.d - b.d);

    let prevX = source.x;
    let prevY = source.y;
    const hits = Math.min(maxTargets, candidates.length);
    for (let i = 0; i < hits; i++) {
      const target = candidates[i].e;
      w.arcs.push({
        x1: prevX,
        y1: prevY,
        x2: target.x,
        y2: target.y,
        life: 0.22,
        maxLife: 0.22,
        color: '#6ce5ff',
      });
      prevX = target.x;
      prevY = target.y;
      this.damageEnemyBySkill(target, dmg, source.x, source.y, 140);
    }
  }

  private startDash(ix: number, iy: number, touch: boolean): void {
    const w = this.world;
    const p = w.player;
    const dashSpd = PLAYER.dashSpeed * (w.demo ? 1 : this.stats.dashSpeedMul);
    let dx: number;
    let dy: number;
    const vl = Math.hypot(p.vx, p.vy);
    if (!touch && (ix !== 0 || iy !== 0)) {
      const l = Math.hypot(ix, iy);
      dx = ix / l;
      dy = iy / l;
    } else if (vl > 40) {
      dx = p.vx / vl;
      dy = p.vy / vl;
    } else {
      dx = Math.cos(p.angle);
      dy = Math.sin(p.angle);
    }
    if (!w.demo) this.tDashes += 1;
    if (w.pw[POWER.FRENZY] <= 0) p.charges -= 1;
    p.dashT = PLAYER.dashTime;
    p.dashGrace = PLAYER.dashGrace;
    p.dashDX = dx;
    p.dashDY = dy;
    p.angle = Math.atan2(dy, dx);
    p.chain = 0;
    p.dashed = true;
    this.wakeDist = 26; // drop first wake node right away if Afterburn equipped
    p.vx = dx * dashSpd;
    p.vy = dy * dashSpd;
    const back = Math.atan2(-dy, -dx);
    this.fx.burst(p.x, p.y, COL.player, 14, 520, 0.3, 1.8, 1.1, back);
    this.fx.burst(p.x, p.y, COL.trail, 10, 300, 0.4, 1.6, 1.4, back);
    this.fx.ring(p.x, p.y, COL.playerEdge, 8, 46, 0.22, 3);
    this.fx.kick(-dx * 7, -dy * 7);
    this.fx.shake(0.12);
    this.grid.impulse(p.x, p.y, 130, 260);
    if (!w.demo) this.audio.dash();
  }

  private bump(nx: number, ny: number): void {
    const p = this.world.player;
    p.dashT = 0;
    p.vx = nx * 160;
    p.vy = ny * 160;
    this.fx.burst(
      p.x - nx * p.r,
      p.y - ny * p.r,
      COL.playerEdge,
      10,
      300,
      0.3,
      1.6,
      1.6,
      Math.atan2(ny, nx),
    );
    this.fx.shake(0.15);
    this.grid.impulse(p.x, p.y, 120, 200);
  }

  // ------------------------------------------------------------ bullets

  private fireBullet(x: number, y: number, angle: number, speed: number, color: string, r = 6, options?: { turn?: number; delay?: number; homing?: number }): void {
    const bs = this.world.bullets;
    if (bs.length >= MAX_BULLETS) return;
    bs.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      r,
      color,
      age: 0,
      life: 4.5 + (options?.delay ?? 0),
      alive: true,
      turn: options?.turn,
      delay: options?.delay,
      homing: options?.homing,
    });
  }

  private updateBullets(dt: number, active: boolean): void {
    const w = this.world;
    const p = w.player;
    const bdt = w.pw[POWER.CHRONO] > 0 ? dt * 0.32 : dt;
    const slashing = p.dashT > 0 || p.dashGrace > 0;
    const reachBonus = w.demo ? 0 : this.stats.slashReachBonus * 0.5;
    const bs = w.bullets;

    for (let i = 0; i < bs.length; i++) {
      const b = bs[i];
      if (!b.alive) continue;
      b.age += bdt;
      b.life -= bdt;
      if (b.delay && b.delay > 0) { b.delay -= bdt; continue; }
      if (b.turn) {
        const a = b.turn * bdt, c = Math.cos(a), sn = Math.sin(a), vx = b.vx;
        b.vx = vx * c - b.vy * sn;
        b.vy = vx * sn + b.vy * c;
      }
      if (b.homing) {
        const cur = Math.atan2(b.vy, b.vx);
        const next = cur + clamp(angleDiff(cur, Math.atan2(p.y - b.y, p.x - b.x)), -b.homing * bdt, b.homing * bdt);
        const sp = Math.hypot(b.vx, b.vy);
        b.vx = Math.cos(next) * sp;
        b.vy = Math.sin(next) * sp;
      }
      b.x += b.vx * bdt;
      b.y += b.vy * bdt;
      if (b.life <= 0 || b.x < -16 || b.x > w.w + 16 || b.y < -16 || b.y > w.h + 16) {
        b.alive = false;
        continue;
      }
      if (!active || !p.alive) continue;
      if (segCircle(p.px, p.py, p.x, p.y, b.x, b.y, p.r + b.r + (slashing ? 7 + reachBonus : -2))) {
        b.alive = false;
        if (slashing) {
          this.fx.burst(b.x, b.y, b.color, 7, 260, 0.25, 1.4);
          if (!w.demo) {
            w.slicedBullets += 1;
            if (this.has('tidal_guard')) {
              p.tidalSlices++;
              if (p.tidalSlices >= 8 - this.lv('tidal_guard')) {
                p.tidalSlices = 0; p.shield = true;
                this.fx.ring(p.x, p.y, '#6b9eff', 8, 55, .4, 3);
                this.audio.power();
              }
            }
            const pts = 25 * w.mult;
            w.score += pts;
            this.addHeat(0.5);
            this.audio.slice();
          }
        } else if (p.invuln <= 0) {
          this.hurtPlayer(b.x, b.y);
        }
      }
    }
  }

  // ------------------------------------------------------------ enemies & bosses

  private updateSpawns(dt: number): void {
    const w = this.world;
    const sp = w.spawns;
    for (let i = sp.length - 1; i >= 0; i--) {
      const s = sp[i];
      s.t += dt;
      if (s.t < s.dur) continue;
      sp.splice(i, 1);
      const enemy = makeEnemy(s.type, s.x, s.y, {
        elite: s.elite,
        bossKind: s.bossKind,
        floor: s.floor,
      });
      const hpMul = enemy.bossKind !== 'none' ? this.adaptive.bossHpMul : this.adaptive.enemyHpMul;
      if (hpMul !== 1) {
        enemy.hp = Math.max(1, Math.round(enemy.hp * hpMul * 10) / 10);
        enemy.maxHp = enemy.hp;
      }
      if (enemy.bossKind !== 'none') this.tBossMaxHp = enemy.maxHp;
      w.enemies.push(enemy);
      this.fx.ring(s.x, s.y, enemy.color, 8, enemy.r * 2.2 + 24, 0.35, enemy.bossKind !== 'none' ? 5 : 3);
      if (enemy.bossKind !== 'none') {
        this.grid.impulse(s.x, s.y, 320, 680);
        this.fx.shake(enemy.bossKind === 'boss' ? 0.45 : 0.28);
      } else if (!w.demo) {
        this.audio.spawn();
      }
    }
  }

  private bossContext(): BossCombat {
    const world = this.world;
    return {
      world, fx: this.fx, grid: this.grid, audio: this.audio, floor: this.wave, speed: this.speedMul,
      tempo: this.adaptive.bossTempoMul,
      hazardWarning: this.adaptive.hazardWarningMul,
      hazardDuration: this.adaptive.hazardDurationMul,
      shot: (x, y, a, speed, color, r, options) =>
        this.fireBullet(x, y, a, speed * this.adaptive.bulletSpeedMul, color, r, options),
      later: (delay, action) => this.after(delay, () => {
        if (this.world === world && this.screen === 'playing' && !this.floorClearing) action();
      }),
      hurt: (x, y) => this.hurtPlayer(x, y),
    };
  }

  private updateEnemies(dt: number, active: boolean): void {
    const w = this.world;
    const p = w.player;
    const es = w.enemies;
    const edt = w.pw[POWER.CHRONO] > 0 ? dt * 0.32 : dt;

    for (let i = 0; i < es.length; i++) {
      const e = es[i];
      if (!e.alive) continue;
      e.age += edt;
      e.t += edt;
      if (e.flash > 0) e.flash = Math.max(0, e.flash - dt * 5);
      if (e.hitCd > 0) e.hitCd = Math.max(0, e.hitCd - dt);
      if (e.burnCd > 0) e.burnCd = Math.max(0, e.burnCd - dt);

      if (e.bossKind !== 'none') {
        if (e.summonT === undefined) e.summonT = 7;
        e.summonT -= edt;
        if (e.summonT <= 0 && e.alive && !this.floorClearing) {
          e.summonT = 9 + Math.random() * 4;
          const prevFloor = Math.max(1, this.wave - 1);
          const count = e.bossKind === 'boss' ? 4 : 3;
          const unlocked: number[] = [];
          for (let k = 0; k < ROSTER_COUNT; k++) if (ROSTER_UNLOCK_FLOOR[k] <= prevFloor) unlocked.push(k);
          for (let s = 0; s < count; s++) {
            const type = unlocked.length ? unlocked[Math.floor(Math.random() * unlocked.length)] : ENEMY.MITE;
            const enemy = makeEnemy(type, clamp(e.x + rand(-130, 130), 40, w.w - 40), clamp(e.y + rand(-130, 130), 40, w.h - 40), { elite: Math.random() < 0.25, floor: prevFloor });
            const hpMul = this.adaptive.enemyHpMul;
            if (hpMul !== 1) {
              enemy.hp = Math.max(1, Math.round(enemy.hp * hpMul * 10) / 10);
              enemy.maxHp = enemy.hp;
            }
            w.enemies.push(enemy);
          }
          this.fx.text(e.x, e.y - e.r - 34, 'SUMMON', e.color, 15);
          this.fx.ring(e.x, e.y, e.color, e.r, e.r + 150, 0.35, 4);
          this.audio.spawn();
        }
        updateBoss(this.bossContext(), e, edt, active);
      } else {
        updateRosterEnemy(this.rosterCtx(), e, edt, active);
      }

      e.x += (e.vx + e.kx) * edt;
      e.y += (e.vy + e.ky) * edt;
      const kd = Math.exp(-5 * edt);
      e.kx *= kd;
      e.ky *= kd;
      if (e.state !== ST.CHARGE) {
        e.x = clamp(e.x, e.r + 4, w.w - e.r - 4);
        e.y = clamp(e.y, e.r + 4, w.h - e.r - 4);
      }
    }

    // soft separation
    const soft = Math.min(1, edt * 18);
    for (let i = 0; i < es.length; i++) {
      const a = es[i];
      if (!a.alive) continue;
      for (let j = i + 1; j < es.length; j++) {
        const b = es[j];
        if (!b.alive) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const rr = a.r + b.r + 2;
        const d2 = dx * dx + dy * dy;
        if (d2 >= rr * rr || d2 < 0.0001) continue;
        const d = Math.sqrt(d2);
        const wa =
          a.bossKind !== 'none' || (a.type === ENEMY.BRUTE || a.type === ENEMY.BULWARK || a.type === ENEMY.WARDEN || a.type === ENEMY.ANCHOR) || a.state === ST.CHARGE || a.state === ST.FUSE
            ? 0
            : 1;
        const wb =
          b.bossKind !== 'none' || (b.type === ENEMY.BRUTE || b.type === ENEMY.BULWARK || b.type === ENEMY.WARDEN || b.type === ENEMY.ANCHOR) || b.state === ST.CHARGE || b.state === ST.FUSE
            ? 0
            : 1;
        if (wa + wb === 0) continue;
        const push = ((rr - d) * soft) / d;
        const fa = (wa * 2) / (wa + wb);
        const fb = (wb * 2) / (wa + wb);
        a.x -= dx * push * fa;
        a.y -= dy * push * fa;
        b.x += dx * push * fb;
        b.y += dy * push * fb;
      }
    }

    if (!active || !p.alive) return;
    const slashing = p.dashT > 0 || p.dashGrace > 0;
    const reachBonus = w.demo ? 0 : this.stats.slashReachBonus;
    for (let i = 0; i < es.length; i++) {
      const e = es[i];
      if (!e.alive) continue;
      const reach = p.r + e.r + (slashing ? 6 + reachBonus : -3);
      if (!segCircle(p.px, p.py, p.x, p.y, e.x, e.y, reach)) continue;
      if (slashing) {
        this.slashEnemy(e);
      } else if (p.invuln <= 0 && e.state !== ST.SPAWN && e.hitCd <= 0) {
        this.hurtPlayer(e.x, e.y);
        if (e.type === ENEMY.LEECH) p.charges = Math.max(0, p.charges - 1);
      }
    }
  }

  /** Handles player dash slash against any enemy, elite, mini-boss, or level boss, applying upgraded Arrow stats & Arc Lightning! */
  private slashEnemy(e: Enemy): void {
    if (e.hitCd > 0 || !e.alive || e.phased) return;
    const w = this.world;
    const p = w.player;
    if (!w.demo) this.tSlashHits += 1;
    const slashDmg = w.demo ? 1 : this.stats.slashDamage;
    const isBoss = e.bossKind !== 'none';

    if (!w.demo && this.has('time_dilation') && p.dilationCd <= 0) {
      const level = this.lv('time_dilation');
      if (level > 0) {
        p.dilationCd = 12 - level;
        w.pw[POWER.CHRONO] = Math.max(w.pw[POWER.CHRONO] || 0, 1.2 + level * .2);
        this.fx.ring(p.x, p.y, '#4ff5c3', 12, 160, .5, 2);
      }
    }

    // Arc Lightning passive skill chains on every slash!
    this.triggerArcLightning(e);

    if (isBoss) {
      e.hitCd = 0.24;
      p.invuln = Math.max(p.invuln, 0.55);
      p.charges = Math.min(p.maxCharges, p.charges + 0.25);
      for (let i = 0; i < 2; i++) {
        const a = rand(TAU);
        const mr = e.r + rand(40, 85);
        this.addMote(
          clamp(e.x + Math.cos(a) * mr, 50, w.w - 50),
          clamp(e.y + Math.sin(a) * mr, 50, w.h - 50),
          false,
        );
      }
    }

    if (e.armor) {
      this.breakArmor(e);
      // Armor Breaker upgrade bleeds pierce damage straight through to HP!
      const bleed = w.demo ? 0 : slashDmg * this.stats.armorPierceFrac;
      if (bleed > 0 && e.alive) {
        if (!w.demo) this.tDashDamage += Math.min(bleed, Math.max(0, e.hp));
        e.hp -= bleed;
        if (e.hp <= 0) this.killEnemy(e, true);
      }
      return;
    }

    // Stagger: a boss that has just attacked is open. A dash into it then deals double damage.
    const staggered = isBoss && e.state === ST.RECOVER;
    const dealt = slashDmg * (staggered ? 1.5 : 1);
    if (!w.demo) this.tDashDamage += Math.min(dealt, Math.max(0, e.hp));
    e.hp -= dealt;
    if (isBoss) w.bossDamage += Math.min(dealt, dealt + e.hp);
    e.flash = 1;
    if (staggered) {
      this.fx.text(e.x, e.y - e.r - 20, 'STAGGER ×1.5', '#ffffff', 18);
      this.fx.ring(e.x, e.y, '#ffffff', e.r, e.r + 90, 0.3, 5);
      this.fx.shake(0.3);
      this.hitStop(0.05);
    }
    // Final push: below a quarter of its health a boss overdrives, and the player is warned.
    if (isBoss && !e.warned && e.hp > 0 && e.hp <= e.maxHp * 0.25) {
      e.warned = true;
      this.fx.banner('FINAL PUSH!', 'ONE MORE DASH', e.color, '#ffffff', 0.2, 42, 1.6);
      this.fx.shake(0.6);
      this.hitStop(0.08);
      this.audio.bossPhase();
    }

    if (e.hp <= 0) {
      this.killEnemy(e, true);
      return;
    }

    // Multi-HP enemy or Boss survived the slash: knockback + post-slash grace
    e.hitCd = isBoss ? 0.24 : 0.18;
    p.invuln = Math.max(p.invuln, isBoss ? 0.55 : 0.36);
    e.kx += p.dashDX * (e.bossKind === 'boss' ? 160 : isBoss ? 280 : 420);
    e.ky += p.dashDY * (e.bossKind === 'boss' ? 160 : isBoss ? 280 : 420);

    this.fx.burst(e.x, e.y, e.color, isBoss ? 20 : 12, 440, 0.38, 1.8);
    this.fx.burst(e.x, e.y, '#ffffff', 6, 280, 0.25, 1.4);
    this.fx.ring(e.x, e.y, e.color, e.r * 0.7, e.r + 42, 0.24, 3);
    this.grid.impulse(e.x, e.y, 180, 340);
    this.fx.shake(isBoss ? 0.22 : 0.12);
    this.hitStop(0.032);

    if (!w.demo) {
      const chained = p.dashT > 0 || p.dashGrace > 0 || p.chainT > 0;
      p.chain = chained ? p.chain + 1 : 1;
      if (p.chain > w.bestChain) w.bestChain = p.chain;
      const pts = Math.round((isBoss ? 150 : 60) * w.mult * (1 + 0.3 * (p.chain - 1)));
      w.score += pts;
      this.addHeat(isBoss ? 3 : 1.5);
      this.fx.text(e.x + rand(-16, 16), e.y - e.r - 8, `+${pts}`, '#ffe9a8', 15);
      this.audio.bossHit();
    }
  }

  private queueBoom(x: number, y: number, r: number, credit: boolean, delay = 0.09): void {
    this.world.booms.push({ x, y, r, t: delay, credit });
  }

  private updateBooms(dt: number): void {
    const bs = this.world.booms;
    for (let i = bs.length - 1; i >= 0; i--) {
      const b = bs[i];
      b.t -= dt;
      if (b.t <= 0) {
        bs.splice(i, 1);
        this.explode(b.x, b.y, b.r, b.credit);
      }
    }
  }

  private explode(x: number, y: number, r: number, credit: boolean): void {
    const w = this.world;
    const p = w.player;
    this.fx.ring(x, y, '#fff1c2', 12, r, 0.3, 7);
    this.fx.ring(x, y, COL.bomber, 12, r * 0.8, 0.42, 4);
    this.fx.burst(x, y, COL.bomber, 34, 640, 0.6, 2.4);
    this.fx.burst(x, y, '#ffffff', 10, 300, 0.35, 1.6);
    this.fx.dot(x, y, '#ffd28a', r * 1.6, 0.25);
    this.grid.impulse(x, y, r * 2.4, 900);
    this.fx.shake(0.5);
    this.fx.flash = Math.max(this.fx.flash, 0.12);
    if (!w.demo) this.audio.boom();
    for (let i = 0; i < w.enemies.length; i++) {
      const e = w.enemies[i];
      if (!e.alive) continue;
      if (Math.hypot(e.x - x, e.y - y) < r + e.r) {
        if (e.bossKind !== 'none') {
          if (e.armor) e.armor = false;
          else e.hp -= 2.5;
          e.flash = 1;
          if (e.hp <= 0) this.killEnemy(e, credit);
        } else if (e.armor) {
          this.breakArmor(e);
        } else {
          this.killEnemy(e, credit);
        }
      }
    }
    if (!credit && p.alive && !w.demo && !this.floorClearing) {
      const dashing = p.dashT > 0 || p.dashGrace > 0;
      if (!dashing && p.invuln <= 0 && Math.hypot(p.x - x, p.y - y) < r + p.r - 4) this.hurtPlayer(x, y);
    }
  }

  private killEnemy(e: Enemy, credit: boolean): void {
    if (!e.alive) return;
    const isBoss = e.bossKind !== 'none';
    // Special milestone bosses get a second life: revive into Phase 2 instead of dying.
    if (isBoss && SPECIAL_BOSS_FLOORS.has(this.wave) && (e.reviveCount ?? 0) < 1) {
      e.reviveCount = 1;
      e.alive = true;
      const newHp = Math.round(e.maxHp * 1.2);
      e.hp = newHp;
      e.maxHp = newHp;
      e.phase = 1;
      e.overloaded = false;
      e.armor = e.bossKind === 'boss' ? true : (e.variant === 4 || this.wave >= 55);
      e.state = ST.CHASE;
      e.t = 0;
      e.age = 0;
      e.flash = 1;
      e.hitCd = 0;
      e.kx = 0;
      e.ky = 0;
      e.shootT = 1.0;
      this.fx.banner('PHASE 2', 'REVIVED', e.color, '#ffffff', 0.2, 46, 2.0);
      this.audio.bossPhase();
      this.fx.ring(e.x, e.y, e.color, e.r, e.r + 180, 0.6, 8);
      return;
    }
    e.alive = false;
    const w = this.world;
    const p = w.player;
    const info = ENEMY_INFO[e.type];
    const col = e.color;
    const big = isBoss || e.type === ENEMY.BRUTE;

    this.fx.burst(
      e.x,
      e.y,
      col,
      isBoss ? 68 : big ? 36 : 18,
      isBoss ? 760 : big ? 580 : 450,
      isBoss ? 0.9 : 0.55,
      2.2,
    );
    this.fx.burst(e.x, e.y, '#ffffff', isBoss ? 24 : big ? 10 : 6, 380, 0.4, 1.6);
    this.fx.debris(e.x, e.y, col, isBoss ? 22 : big ? 12 : 6, isBoss ? 480 : 320);
    this.fx.ring(e.x, e.y, col, e.r, e.r * 3.8 + (isBoss ? 120 : 24), isBoss ? 0.6 : 0.32, isBoss ? 6 : 3.5);
    this.fx.dot(e.x, e.y, col, e.r * (isBoss ? 6 : 5), isBoss ? 0.4 : 0.2);
    this.grid.impulse(e.x, e.y, 150 + e.r * 5, 280 + e.r * 20);

    if (isBoss) {
      const data = this.dataOf(e);
      this.defeatedBoss = { name: data.name, sub: data.sub, tip: data.tip, color: data.color };
      this.bossDeathSequence(e);
    }

    if (!isBoss) onRosterDeath(this.rosterCtx(credit), e);
    if (!credit) {
      this.fx.shake(0.1);
      return;
    }

    w.kills++;

    // Active skill cooldown reduction on kill!
    if (!w.demo && p.skillCd > 0 && this.has('time_dilation')) {
      p.skillCd = Math.max(0, p.skillCd - 0.45);
    }

    const chained = p.dashT > 0 || p.dashGrace > 0 || p.chainT > 0;
    p.chain = chained ? p.chain + 1 : 1;
    const baseScore =
      e.bossKind === 'boss'
        ? 2500 + this.wave * 60
        : e.bossKind === 'mini'
          ? 1000 + this.wave * 35
          : info.score;
    this.reward(e, baseScore, big);
  }

  private reward(e: Enemy, base: number, big: boolean): void {
    const w = this.world;
    const p = w.player;
    const chain = p.chain;
    if (chain > w.bestChain) w.bestChain = chain;
    const pts = Math.round(base * w.mult * (1 + 0.5 * (chain - 1)));
    w.score += pts;
    this.fx.text(
      e.x,
      e.y - e.r - 4,
      `+${fmt(pts)}`,
      e.bossKind !== 'none' || chain > 1 ? '#ffe9a8' : '#ffffff',
      e.bossKind !== 'none' ? 22 : chain > 1 ? 17 : 14,
    );
    this.addHeat(e.bossKind !== 'none' ? 8 : 2 + Math.min(chain, 2));
    this.fx.shake(0.1 + Math.min(chain, 5) * 0.045 + (big ? 0.16 : 0));
    if (!w.demo) this.audio.kill(chain, big);
    if (chain < 2) {
      this.hitStop(e.bossKind !== 'none' ? 0.07 : 0.028);
      return;
    }
    const word = chain < CHAIN_WORDS.length ? CHAIN_WORDS[chain] : `RAMPAGE ×${chain}`;
    let sub = '';
    if (chain >= 3) {
      if (chain % 2 === 1) {
        p.charges = Math.min(p.maxCharges, p.charges + 1);
        sub = '+1 DASH';
      }
      this.hitStop(0.05 + Math.min(chain, 6) * 0.008);
      this.slowMo(0.35, 0.2 + Math.min(chain, 6) * 0.02);
    }
    this.fx.banner(word, sub, '#fbbf24', '#ffffff', 0.36, chain >= 4 ? 44 : 36, 1.1);
  }

  private breakArmor(e: Enemy): void {
    const w = this.world;
    const p = w.player;
    e.armor = false;
    e.flash = 1;
    p.invuln = Math.max(p.invuln, 0.36);
    if (e.bossKind === 'none') {
      e.state = ST.RECOVER;
      e.t = 0;
      e.vx = 0;
      e.vy = 0;
      e.kx = p.dashDX * 520;
      e.ky = p.dashDY * 520;
    } else {
      e.kx += p.dashDX * 220;
      e.ky += p.dashDY * 220;
    }
    this.fx.debris(e.x, e.y, COL.armor, 14, 420);
    this.fx.burst(e.x, e.y, COL.armor, 20, 480, 0.4, 1.8);
    this.fx.ring(e.x, e.y, COL.armor, e.r + 8, e.r + 60, 0.3, 4);
    this.grid.impulse(e.x, e.y, 220, 420);

    // Armor Breaker Arrow Upgrade: kinetic shockwave damages nearby foes!
    if (!w.demo && this.stats.breakerBlastR > 0) {
      const br = this.stats.breakerBlastR;
      const bd = this.stats.breakerBlastDmg;
      this.fx.ring(e.x, e.y, '#9ec5ff', e.r, br, 0.32, 4.5);
      for (let i = 0; i < w.enemies.length; i++) {
        const o = w.enemies[i];
        if (!o.alive || o.id === e.id) continue;
        if (Math.hypot(o.x - e.x, o.y - e.y) <= br + o.r) {
          this.damageEnemyBySkill(o, bd, e.x, e.y, 280);
        }
      }
    }

    if (w.demo) return;
    const chained = p.dashT > 0 || p.dashGrace > 0 || p.chainT > 0;
    p.chain = chained ? p.chain + 1 : 1;
    this.reward(e, e.bossKind !== 'none' ? 250 : 100, false);
    this.audio.clank();
  }

  private clearBulletsNear(x: number, y: number, radius: number): void {
    for (const b of this.world.bullets) {
      if (!b.alive) continue;
      if (Math.hypot(b.x - x, b.y - y) <= radius) {
        b.alive = false;
        this.fx.burst(b.x, b.y, b.color, 4, 180, 0.22, 1.2);
      }
    }
  }

  private blast(x: number, y: number, killR: number, pushR: number, force: number): void {
    this.clearBulletsNear(x, y, killR + 60);
    for (const e of this.world.enemies) {
      if (!e.alive) continue;
      const dx = e.x - x;
      const dy = e.y - y;
      const d = Math.hypot(dx, dy) || 1;
      if (d < killR && e.bossKind === 'none' && (e.type === ENEMY.MITE || e.type === ENEMY.WEAVER)) {
        e.alive = false;
        const col = e.color;
        this.fx.burst(e.x, e.y, col, 12, 380, 0.45, 1.8);
        this.fx.ring(e.x, e.y, col, e.r, e.r * 3 + 16, 0.3, 3);
        continue;
      }
      if (d > pushR) continue;
      const f = force * (1 - 0.6 * (d / pushR)) * (e.bossKind !== 'none' ? 0.35 : 1);
      e.kx += (dx / d) * f;
      e.ky += (dy / d) * f;
      if (e.bossKind === 'none' && e.state !== ST.SPAWN) {
        e.state = ST.RECOVER;
        e.t = 0;
      }
    }
  }

  private pushEnemies(x: number, y: number, radius: number, force: number): void {
    this.clearBulletsNear(x, y, radius * 0.8);
    for (const e of this.world.enemies) {
      if (!e.alive) continue;
      const dx = e.x - x;
      const dy = e.y - y;
      const d = Math.hypot(dx, dy) || 1;
      if (d > radius) continue;
      const f = force * (1 - 0.6 * (d / radius)) * (e.bossKind !== 'none' ? 0.35 : 1);
      e.kx += (dx / d) * f;
      e.ky += (dy / d) * f;
      if (e.bossKind === 'none' && (e.state === ST.CHARGE || e.state === ST.AIM || e.state === ST.FUSE)) {
        e.state = ST.RECOVER;
        e.t = 0;
      }
    }
  }

  // ------------------------------------------------------------ damage, death & discrete floor clear

  private hurtPlayer(fromX: number, fromY: number): void {
    const w = this.world;
    const p = w.player;
    if (w.demo || !p.alive || this.floorClearing) return;
    if (p.shield) {
      p.shield = false;
      p.aegisT = 0;
      p.invuln = 0.85;
      this.audio.clank();
      this.fx.ring(p.x, p.y, COL.shield, 20, 160, 0.35, 5);
      this.fx.burst(p.x, p.y, COL.shield, 22, 420, 0.5, 2);
      this.pushEnemies(p.x, p.y, 260, 620);
      this.fx.shake(0.35);
      this.hitStop(0.06);
      return;
    }
    p.hp -= 1;
    w.damageTaken += 1;
    w.mult = 1;
    w.heat = 0;
    w.comboT = 0;
    p.dashT = 0;
    const dx = p.x - fromX;
    const dy = p.y - fromY;
    const d = Math.hypot(dx, dy) || 1;
    p.vx = (dx / d) * 520;
    p.vy = (dy / d) * 520;
    this.fx.hurt = 1;
    this.fx.shake(0.8);
    this.fx.flash = Math.max(this.fx.flash, 0.18);
    this.fx.ring(p.x, p.y, '#ff5c8a', 16, 240, 0.45, 6);
    this.fx.burst(p.x, p.y, '#ffd0dc', 30, 520, 0.6, 2.2);
    this.grid.impulse(p.x, p.y, 300, 520);
    this.hitStop(0.11);
    this.blast(p.x, p.y, 0, 330, 720);
    if (p.hp <= 0 && !p.reborn && this.has('phoenix_rebirth') && this.lv('phoenix_rebirth') > 0) {
      const level = this.lv('phoenix_rebirth');
      p.reborn = true;
      p.hp = Math.min(p.maxHp, 2 + Math.floor(level / 2));
      p.invuln = 2;
      this.clearBulletsNear(p.x, p.y, 10000);
      this.fx.ring(p.x, p.y, '#ff548e', 12, 280, .7, 7);
      this.fx.text(p.x, p.y - 30, 'PHOENIX REBIRTH', '#ff92d0', 20);
      for (const enemy of w.enemies) {
        if (enemy.alive && Math.hypot(enemy.x - p.x, enemy.y - p.y) < 260) {
          this.damageEnemyBySkill(enemy, 3 + level, p.x, p.y, 420);
        }
      }
      this.audio.heart();
    } else if (p.hp <= 0) this.die();
    else {
      p.invuln = this.stats.hurtInvuln;
      this.audio.hurt();
    }
  }

  private die(): void {
    const w = this.world;
    const p = w.player;
    p.alive = false;
    w.victory = false;
    this.audio.setBoss(null);
    this.audio.death();
    this.fx.burst(p.x, p.y, COL.player, 70, 760, 1.1, 2.4);
    this.fx.burst(p.x, p.y, COL.trail, 40, 420, 1.3, 2);
    this.fx.debris(p.x, p.y, COL.playerEdge, 16, 420);
    this.fx.ring(p.x, p.y, '#ffffff', 10, 420, 0.8, 8);
    this.fx.ring(p.x, p.y, COL.playerGlow, 10, 260, 0.6, 5);
    this.fx.dot(p.x, p.y, '#ffffff', 160, 0.5);
    this.fx.flash = 0.5;
    this.fx.shake(1);
    this.fx.hurt = 1;
    this.grid.impulse(p.x, p.y, 520, 1400);
    this.blast(p.x, p.y, 240, 440, 900);
    this.freeze = 0.12;
    this.timeScale = 0.18;
    this.slowT = 1.1;
    this.dyingT = 1.45;
    this.setScreen('dying');
  }

  /** Triggered when the final enemy on the floor is defeated! Celebrates briefly, then pauses on the Floor Clear screen. */
  private beginFloorClear(): void {
    if (this.floorClearing) return;
    const w = this.world;
    const p = w.player;
    const n = this.wave;
    this.floorClearing = true;

    w.bullets.length = 0;
    w.booms.length = 0;
    p.charges = p.maxCharges;

    // Vacuum any remaining motes into the player's score & mote tally
    for (const m of w.motes) {
      if (!m.alive) continue;
      m.alive = false;
      w.motesCollected += 1;
      w.score += (m.gold ? 50 : 10) * w.mult;
      this.fx.burst(m.x, m.y, m.gold ? COL.gold : COL.mote, 6, 220, 0.3, 1.4);
    }

    const isFinal = n >= MAX_FLOOR;
    const wasBoss = isLevelBossFloor(n);
    const wasMini = isMiniBossFloor(n);
    w.victory = isFinal;

    const bonus = isFinal
      ? 50_000 * w.mult
      : wasBoss
        ? 2500 * (n / 10)
        : wasMini
          ? 1200 * Math.ceil(n / 10)
          : 150 + 40 * n;
    w.score += bonus;
    this.runScore = w.score;

    if (isFinal) {
      this.audio.victory();
      this.fx.banner('TOWER CONQUERED!', `${MAX_FLOOR} FLOORS CLEARED · +${fmt(bonus)}`, '#fbbf24', '#22d3ee', 0.24, 42, 2.2);
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * TAU;
        const fx = w.w / 2 + Math.cos(a) * 160;
        const fy = w.h / 2 + Math.sin(a) * 120;
        this.fx.burst(fx, fy, i % 2 === 0 ? COL.gold : COL.mote, 36, 620, 1.2, 2.2);
        this.fx.ring(fx, fy, i % 2 === 0 ? COL.gold : COL.mote, 12, 240, 0.7, 5);
      }
      this.fx.flash = 0.42;
      this.fx.shake(0.75);
      this.clearCelebrationT = 1.45;
    } else {
      const label = wasBoss ? `CONGRATULATIONS!` : wasMini ? `MINI-BOSS DEFEATED` : `FLOOR ${n} CLEARED`;
      this.fx.banner(
        label,
        `+${fmt(bonus)} PTS`,
        wasBoss ? COL.gold : COL.mote,
        '#ffffff',
        wasBoss || wasMini ? 0.42 : 0.24,
        wasBoss ? 40 : 36,
        1.2,
      );
      this.fx.ring(p.x, p.y, wasBoss ? COL.gold : COL.mote, 14, 240, 0.45, 5);
      this.audio.waveClear();
      this.clearCelebrationT = wasBoss || wasMini ? 2.4 : 0.85;
    }

    this.pushHud();
  }

  private finishFloorClear(): void {
    const w = this.world;
    this.runCommitted = true;
    this.floorClearing = false;
    this.timeScale = 1;
    this.slowT = 0;
    this.overLock = 0.25;
    this.setMusic(0);

    const res: FloorResult = {
      score: w.score,
      wave: this.wave,
      cleared: true,
      victory: w.victory,
      wasBoss: isLevelBossFloor(this.wave),
      wasMiniBoss: isMiniBossFloor(this.wave),
      kills: w.kills,
      motes: w.motesCollected,
      slicedBullets: w.slicedBullets,
      bossDamage: w.bossDamage,
      damageTaken: w.damageTaken,
      bestChain: w.bestChain,
      maxMult: w.maxMult,
      time: w.playTime,
      telemetry: this.attemptTelemetry(true),
      bossName: this.defeatedBoss?.name,
      bossSub: this.defeatedBoss?.sub,
      bossTip: this.defeatedBoss?.tip,
      bossColor: this.defeatedBoss?.color,
    };

    if (w.victory) {
      this.setScreen('gameover');
      this.onGameOver(res);
    } else {
      this.setScreen('floorclear');
      this.onFloorClear(res);
    }
  }

  private finishGameOver(): void {
    const w = this.world;
    this.runCommitted = true;
    this.timeScale = 1;
    this.slowT = 0;
    this.overLock = 0.45;
    this.setMusic(0);
    if (!w.victory) this.audio.gameOver();
    this.fx.banner('YOU FELL!', 'GET STRONGER AND TRY AGAIN', '#ef4444', '#ffffff', 0.55, 46, 2.6);
    this.fx.shake(0.8);
    this.setScreen('gameover');
    this.onGameOver({
      score: w.score,
      wave: Math.max(1, this.wave),
      cleared: false,
      victory: false,
      wasBoss: isLevelBossFloor(this.wave),
      wasMiniBoss: isMiniBossFloor(this.wave),
      kills: w.kills,
      motes: w.motesCollected,
      slicedBullets: w.slicedBullets,
      bossDamage: w.bossDamage,
      damageTaken: w.damageTaken,
      bestChain: w.bestChain,
      maxMult: w.maxMult,
      time: w.playTime,
      telemetry: this.attemptTelemetry(false),
    });
  }

  /** Snapshot of behavior since the current floor began. */
  private attemptTelemetry(cleared: boolean): AttemptTelemetry {
    const w = this.world;
    return {
      floor: Math.max(1, this.wave),
      cleared,
      bossFight: isLevelBossFloor(this.wave) || isMiniBossFloor(this.wave),
      time: w.playTime,
      damageTaken: w.damageTaken,
      kills: w.kills,
      slicedBullets: w.slicedBullets,
      bestChain: w.bestChain,
      maxMult: w.maxMult,
      bossDamage: w.bossDamage,
      bossMaxHp: this.tBossMaxHp,
      dashes: this.tDashes,
      distance: this.tDistance,
      slashHits: this.tSlashHits,
      skillCasts: this.tSkillCasts,
      skillDamage: this.tSkillDamage,
      dashDamage: this.tDashDamage,
      maxHp: w.player.maxHp,
    };
  }

  // ------------------------------------------------------------ motes & power-ups

  private addMote(x: number, y: number, gold: boolean): void {
    const ms = this.world.motes;
    if (ms.length >= MOTE.maxTotal) {
      if (!gold) return;
      const idx = ms.findIndex((m) => !m.gold);
      if (idx >= 0) ms.splice(idx, 1);
      else return;
    }
    ms.push({
      x,
      y,
      vx: 0,
      vy: 0,
      r: MOTE.r,
      gold,
      life: gold ? MOTE.goldLife : Infinity,
      age: 0,
      alive: true,
      seed: rand(TAU),
    });
  }

  private spawnMote(wave: number): void {
    const w = this.world;
    const p = w.player;
    let x = 0;
    let y = 0;
    for (let tries = 0; tries < 12; tries++) {
      x = rand(56, w.w - 56);
      y = rand(56, w.h - 56);
      if (Math.hypot(x - p.x, y - p.y) < 120) continue;
      let ok = true;
      for (const m of w.motes) {
        if (Math.hypot(x - m.x, y - m.y) < 46) {
          ok = false;
          break;
        }
      }
      if (ok) break;
    }
    const goldChance = w.demo ? MOTE.goldChance : this.stats.goldChance;
    this.addMote(x, y, wave >= 2 && Math.random() < goldChance);
  }

  private updateMotes(dt: number, active: boolean): void {
    const w = this.world;
    const p = w.player;
    const magnetAll = w.pw[POWER.MAGNET] > 0;
    const pullRadius = w.demo ? MOTE.magnetR : this.stats.magnetRadius;

    for (let i = 0; i < w.motes.length; i++) {
      const m = w.motes[i];
      if (!m.alive) continue;
      m.age += dt;
      if (m.gold) {
        m.life -= dt;
        if (m.life <= 0) {
          m.alive = false;
          this.fx.burst(m.x, m.y, COL.gold, 8, 160, 0.4, 1.4);
          continue;
        }
      }
      if (!active || !p.alive) continue;
      const dx = p.x - m.x;
      const dy = p.y - m.y;
      const d = Math.hypot(dx, dy) || 1;
      if (d < p.r + m.r + 14) {
        this.collectMote(m);
        continue;
      }
      if (d < (magnetAll ? 1e9 : pullRadius + p.r)) {
        const acc = magnetAll ? 4200 : 3100;
        m.vx += (dx / d) * acc * dt;
        m.vy += (dy / d) * acc * dt;
        const sp = Math.hypot(m.vx, m.vy);
        // Slow motes as they get close so they don't overshoot and 'escape' past the player.
        const cap = magnetAll ? 950 : (d < 90 ? 320 : 780);
        if (sp > cap) {
          m.vx *= cap / sp;
          m.vy *= cap / sp;
        }
      } else {
        const k = Math.exp(-4 * dt);
        m.vx *= k;
        m.vy *= k;
      }
      m.x += m.vx * dt;
      m.y += m.vy * dt;
    }
  }

  private collectMote(m: Mote): void {
    const w = this.world;
    const p = w.player;
    m.alive = false;
    if (w.demo) {
      this.fx.burst(m.x, m.y, COL.mote, 5, 200, 0.3, 1.3);
      return;
    }
    w.motesCollected += 1;
    if (m.gold) {
      const pts = 50 * w.mult;
      w.score += pts;
      this.addHeat(this.heatNeed());
      p.charges = Math.min(p.maxCharges, p.charges + 1);
      this.fx.burst(m.x, m.y, COL.gold, 16, 380, 0.5, 1.8);
      this.fx.ring(m.x, m.y, COL.gold, 6, 60, 0.3, 3);
      this.fx.text(m.x, m.y - 8, `+${pts}`, COL.gold, 16);
      this.audio.gold();
    } else {
      const pts = 10 * w.mult;
      w.score += pts;
      this.addHeat(1);
      p.charges = Math.min(p.maxCharges, p.charges + this.stats.moteChargeGain);
      this.fx.burst(m.x, m.y, COL.mote, 7, 240, 0.32, 1.4);
      this.fx.ring(m.x, m.y, COL.mote, 4, 26, 0.2, 2);
      this.fx.text(m.x, m.y - 8, `+${pts}`, COL.mote, 12);
      this.audio.pickup();
    }
  }

  private heatNeed(): number {
    return MULT.need + MULT.needStep * (this.world.mult - 1);
  }

  private addHeat(n: number): void {
    const w = this.world;
    w.comboT = MULT.hold;
    if (w.mult >= MULT.max) return;
    w.heat += n;
    while (w.mult < MULT.max && w.heat >= this.heatNeed()) {
      w.heat -= this.heatNeed();
      w.mult++;
      if (!w.demo) this.audio.levelUp(w.mult);
    }
    if (w.mult >= MULT.max) w.heat = 0;
    if (w.mult > w.maxMult) w.maxMult = w.mult;
  }

  private spawnPickup(kind: number): void {
    const w = this.world;
    const p = w.player;
    if (kind < 0) {
      // HEART is rare, and noticeably more likely when the player actually needs one.
      const weights = [3, 4, p.shield ? 0.4 : 3, 5, 2, p.hp < p.maxHp ? 1.4 : 0.25];
      let total = 0;
      for (const x of weights) total += x;
      let r = Math.random() * total;
      kind = 0;
      for (let i = 0; i < weights.length; i++) {
        r -= weights[i];
        if (r <= 0) {
          kind = i;
          break;
        }
      }
    }
    let x = w.w / 2;
    let y = w.h / 2;
    for (let tries = 0; tries < 12; tries++) {
      x = rand(70, w.w - 70);
      y = rand(90, w.h - 90);
      if (Math.hypot(x - p.x, y - p.y) > 170) break;
    }
    const pickup: Pickup = { kind, x, y, life: 12, age: 0 };
    w.pickups.push(pickup);
    this.fx.ring(x, y, POWER_INFO[kind].color, 60, 20, 0.4, 3);
  }

  private updatePickups(dt: number, active: boolean): void {
    const w = this.world;
    const p = w.player;
    for (let i = 0; i < w.pickups.length; i++) {
      const k = w.pickups[i];
      k.age += dt;
      k.life -= dt;
      if (k.life <= 0) continue;
      if (active && p.alive && Math.hypot(k.x - p.x, k.y - p.y) < p.r + 26) this.collectPickup(k);
    }
  }

  private collectPickup(k: Pickup): void {
    const w = this.world;
    const p = w.player;
    k.life = 0;
    const info = POWER_INFO[k.kind];
    this.fx.ring(k.x, k.y, info.color, 14, 120, 0.4, 5);
    this.fx.burst(k.x, k.y, info.color, 24, 420, 0.5, 2);
    this.fx.dot(k.x, k.y, info.color, 90, 0.3);
    this.grid.impulse(k.x, k.y, 240, 420);
    if (w.demo) return;
    this.fx.text(p.x, p.y - 30, info.name, info.color, 19);
    switch (k.kind) {
      case POWER.MAGNET:
        w.pw[POWER.MAGNET] = info.dur;
        this.audio.power();
        break;
      case POWER.NOVA:
        this.pickupNova();
        break;
      case POWER.SHIELD:
        if (p.shield) w.score += 500;
        p.shield = true;
        this.audio.power();
        break;
      case POWER.FRENZY:
        w.pw[POWER.FRENZY] = info.dur;
        p.charges = p.maxCharges;
        this.audio.power();
        break;
      case POWER.CHRONO:
        w.pw[POWER.CHRONO] = info.dur;
        this.audio.power();
        break;
      case POWER.HEART:
        if (p.hp < p.maxHp) {
          p.hp++;
          this.audio.heart();
        } else {
          w.score += 500;
          this.audio.gold();
        }
        break;
    }
  }

  private pickupNova(): void {
    const w = this.world;
    const p = w.player;
    p.chain = 0;
    p.chainT = 0.6;
    this.clearBulletsNear(p.x, p.y, 2000);
    this.fx.ring(p.x, p.y, '#ffffff', 20, Math.hypot(w.w, w.h), 0.7, 12);
    this.fx.ring(p.x, p.y, COL.nova, 20, Math.hypot(w.w, w.h) * 0.7, 0.6, 6);
    this.fx.flash = Math.max(this.fx.flash, 0.4);
    this.fx.shake(0.9);
    this.grid.impulse(p.x, p.y, 800, 1700);
    this.audio.nova();
    for (let i = 0; i < w.enemies.length; i++) {
      const e = w.enemies[i];
      if (!e.alive) continue;
      if (e.bossKind !== 'none') {
        e.armor = false;
        e.hp -= 4.5;
        e.flash = 1;
        if (e.hp <= 0) this.killEnemy(e, true);
      } else if (e.armor) {
        this.breakArmor(e);
      } else {
        this.killEnemy(e, true);
      }
    }
  }

  // ------------------------------------------------------------ discrete 100-floor director

  /** Per-floor pressure grows after 100, with enough warning and room to react. */
  floorDifficulty(n: number): {
    speedMul: number;
    windupMul: number;
    eliteChance: number;
    budget: number;
    interval: number;
    cap: number;
  } {
    const f = n <= 100 ? n : 100 + (n - 100) * 0.65;
    const a = this.adaptive;
    const speedMul = Math.min(2.9, (1 + 0.017 * (f - 1)) * a.speedMul);
    const windupMul = Math.max(0.56, clamp(1 - 0.0065 * (f - 1), 0.5, 1) * a.windupMul);
    const eliteChance = clamp((f < 11 ? 0 : clamp(0.08 + (f - 11) * 0.008, 0, 0.72)) + a.eliteBonus, 0, 0.86);
    const budget = floorBudget(f, this.density) * a.countMul;
    const interval = Math.max(0.72, (2.35 - 0.018 * f) / a.paceMul);
    const cap = Math.max(6, Math.round(Math.min(42, 7 + 0.35 * f) * this.density * a.countMul));
    return { speedMul, windupMul, eliteChance, budget, interval, cap };
  }

  private buildFloorPackQueue(n: number, budget: number): { type: number; count: number }[] {
    const queue: { type: number; count: number }[] = [];
    let rem = budget;
    let first = n === 1;

    const weights = Array.from({ length: ROSTER_COUNT }, (_, k) => adaptive.encounterWeight(k, n, this.liveAnalysis.style));

    let safety = 0;
    while (rem > 0 && safety++ < 160) {
      let total = 0;
      for (let k = 0; k < weights.length; k++) {
        if (weights[k] > 0 && ENEMY_INFO[k].cost <= rem) total += weights[k];
      }
      if (total <= 0) break;

      let type = 0;
      let r = Math.random() * total;
      for (let k = 0; k < weights.length; k++) {
        if (weights[k] <= 0 || ENEMY_INFO[k].cost > rem) continue;
        r -= weights[k];
        if (r <= 0) {
          type = k;
          break;
        }
      }
      const info = ENEMY_INFO[type];
      let count =
        type === ENEMY.MITE
          ? randInt(2, n >= 20 ? 5 : 4)
          : type === ENEMY.SWARM
            ? randInt(4, 7)
            : type === ENEMY.WEAVER
              ? randInt(2, 3)
              : type === ENEMY.SPLITTER
                ? randInt(1, 2)
                : 1;

      if (first) {
        type = ENEMY.MITE;
        count = Math.min(2, rem);
        first = false;
      } else {
        count = Math.min(count, Math.floor(rem / info.cost));
      }
      if (count <= 0) break;
      rem -= count * ENEMY_INFO[type].cost;
      queue.push({ type, count });
    }
    return queue;
  }

  private director(dt: number): void {
    const w = this.world;
    this.moteT -= dt;
    if (w.motes.length < MOTE.target && this.moteT <= 0) {
      this.spawnMote(this.wave);
      this.moteT = 0.26;
    }

    if (this.waveState === 2) {
      this.waveT -= dt;
      if (this.waveT <= 0) this.startWave(this.wave + 1);
      return;
    }

    const aliveOnField = w.enemies.length + w.spawns.length;

    if (this.waveState === 0) {
      if (aliveOnField === 0 && this.packT > 0.4) this.packT = 0.4;
      this.packT -= dt;
      if (this.packT <= 0) {
        const { cap, interval } = this.floorDifficulty(this.wave);
        if (this.packQueue.length > 0 && aliveOnField < cap) {
          this.releaseNextPack(this.wave, cap);
        }
        this.packT = interval;
      }
      if (this.packQueue.length === 0) {
        this.waveState = 1;
      }
    } else if (aliveOnField === 0) {
      // Every enemy on this floor has been defeated -> Floor Clear!
      this.beginFloorClear();
    }
  }

  private startWave(n: number): void {
    const w = this.world;
    this.wave = clamp(n, 1, MAX_FLOOR);
    this.onFloor(this.wave);

    const nextSector = clamp(Math.floor((this.wave - 1) / 10), 0, SECTORS.length - 1);
    if (nextSector !== w.sector) {
      w.sector = nextSector;
      this.makeBg();
    }

    const diff = this.floorDifficulty(this.wave);
    this.speedMul = diff.speedMul;
    this.windupMul = diff.windupMul;

    // Mid-floor tactical powerup drop on longer floors
    if (this.wave >= 3 && Math.random() < 0.75) {
      this.spawnPickup(-1);
    }

    // Bosses always drop a couple of tactical powerups so novas and frenzy are available.
    if (isLevelBossFloor(this.wave) || isMiniBossFloor(this.wave)) {
      this.spawnPickup(-1);
      this.spawnPickup(-1);
    }

    if (isLevelBossFloor(this.wave)) {
      this.waveState = 1;
      this.packQueue = [];
      this.foesTotal = 1;
      const data = LEVEL_BOSSES[clamp(Math.floor(this.wave / 10) - 1, 0, LEVEL_BOSSES.length - 1)];
      const [bx, by] = this.bossSpawnPoint();
      w.spawns.push({
        type: ENEMY.BOSS,
        x: bx,
        y: by,
        t: 0,
        dur: 1.15,
        bossKind: 'boss',
        floor: this.wave,
      });
      this.fx.banner(
        this.wave === MAX_FLOOR ? `FLOOR ${MAX_FLOOR} · FINAL BOSS` : `FLOOR ${this.wave} · BOSS`,
        data.name,
        data.color,
        '#ffffff',
        0.2,
        40,
        2.3,
      );
      this.audio.bossIntro(true);
      return;
    }

    if (isMiniBossFloor(this.wave)) {
      this.waveState = 1;
      this.packQueue = [];
      const arch = MINI_BOSSES[Math.floor((this.wave - 5) / 10) % MINI_BOSSES.length];
      const [bx, by] = this.bossSpawnPoint();
      w.spawns.push({
        type: ENEMY.MINI_BOSS,
        x: bx,
        y: by,
        t: 0,
        dur: 1.0,
        bossKind: 'mini',
        floor: this.wave,
      });
      let total = 1;
      if (this.wave >= 25) {
        const flanker = clamp(Math.floor((this.wave - 1) / 5) - 1, 0, ROSTER_COUNT - 1);
        for (let i = 0; i < 2; i++) {
          const [ex, ey] = this.edgePoint();
          w.spawns.push({
            type: flanker,
            x: ex,
            y: ey,
            t: -0.35 - i * 0.15,
            dur: 0.85,
            floor: this.wave,
          });
          total += 1;
        }
      }
      this.foesTotal = total;
      this.fx.banner(
        `FLOOR ${this.wave} · MINI-BOSS`,
        arch.name,
        arch.color,
        '#ffffff',
        0.2,
        38,
        2.1,
      );
      this.audio.bossIntro(false);
      return;
    }

    // Standard escalating floor
    this.waveState = 0;
    this.packQueue = this.buildFloorPackQueue(this.wave, diff.budget);
    let total = 0;
    for (const pk of this.packQueue) total += pk.count;
    this.foesTotal = total;
    this.packT = 0.65;
    this.firstPack = this.wave === 1;

    const sec = SECTORS[w.sector];
    const sub = floorTip(this.wave) || sec.name;
    this.fx.banner(`FLOOR ${this.wave}`, sub, '#ffffff', sec.accent, 0.2, 38, 1.65);
    this.audio.wave();
  }

  private releaseNextPack(n: number, cap: number): void {
    const w = this.world;
    if (this.packQueue.length === 0) return;
    const room = cap - (w.enemies.length + w.spawns.length);
    if (room <= 0) return;

    const pk = this.packQueue[0];
    const spawnCount = Math.min(pk.count, room);
    pk.count -= spawnCount;
    if (pk.count <= 0) this.packQueue.shift();

    const { eliteChance } = this.floorDifficulty(n);
    const first = this.firstPack;
    this.firstPack = false;
    const [ax, ay] = first ? this.nearPoint() : this.edgePoint();

    for (let i = 0; i < spawnCount; i++) {
      const a = rand(TAU);
      const rr = i === 0 ? 0 : rand(36, 76);
      const elite = !ENEMY_INFO[pk.type].armor && Math.random() < eliteChance;
      w.spawns.push({
        type: pk.type,
        x: clamp(ax + Math.cos(a) * rr, 32, w.w - 32),
        y: clamp(ay + Math.sin(a) * rr, 32, w.h - 32),
        t: -i * 0.13,
        dur: 0.8,
        elite,
        floor: n,
      });
    }

    // Occasional helpful powerup mid-floor when half the queue has deployed
    if (this.packQueue.length === 2 && w.pickups.length === 0 && Math.random() < 0.85) {
      this.spawnPickup(-1);
    }
  }

  private bossSpawnPoint(): [number, number] {
    const w = this.world;
    const p = w.player;
    const cx = p.x < w.w * 0.5 ? w.w * 0.68 : w.w * 0.32;
    const cy = p.y < w.h * 0.5 ? w.h * 0.65 : w.h * 0.35;
    return [clamp(cx, 90, w.w - 90), clamp(cy, 90, w.h - 90)];
  }

  private nearPoint(): [number, number] {
    const w = this.world;
    const p = w.player;
    for (let tries = 0; tries < 16; tries++) {
      const a = rand(TAU);
      const d = rand(230, 300);
      const x = p.x + Math.cos(a) * d;
      const y = p.y + Math.sin(a) * d;
      if (x > 60 && x < w.w - 60 && y > 60 && y < w.h - 60) return [x, y];
    }
    return this.edgePoint();
  }

  private edgePoint(): [number, number] {
    const w = this.world;
    const p = w.player;
    let x = 34;
    let y = 34;
    for (let tries = 0; tries < 10; tries++) {
      if (Math.random() < w.w / (w.w + w.h)) {
        x = Math.random() < 0.5 ? 36 : w.w - 36;
        y = rand(50, w.h - 50);
      } else {
        y = Math.random() < 0.5 ? 36 : w.h - 36;
        x = rand(50, w.w - 50);
      }
      if (Math.hypot(x - p.x, y - p.y) > 230) break;
    }
    return [x, y];
  }

  private timers(dt: number): void {
    const w = this.world;
    if (w.mult > 1 || w.heat > 0) {
      w.comboT -= dt;
      if (w.comboT <= 0) {
        w.heat = 0;
        // Eclipse Heart keeps the multiplier from decaying below its floor
        const floor = this.has('eclipse_heart') ? Math.min(3, 1 + this.lv('eclipse_heart')) : 1;
        if (w.mult > floor) {
          w.mult--;
          w.comboT = MULT.decay;
        } else {
          w.comboT = 0;
        }
      }
    }
    for (let i = 0; i < w.pw.length; i++) if (w.pw[i] > 0) w.pw[i] = Math.max(0, w.pw[i] - dt);
  }

  private updateHint(): void {
    if (this.tutorial) return;
    const p = this.world.player;
    if (p.moved < 140) {
      this.hint = this.input.isTouch ? 'DRAG TO MOVE' : 'WASD / ARROWS TO MOVE';
    } else if (!p.dashed) {
      this.hint = this.input.isTouch ? 'TAP TO DASH THROUGH ENEMIES' : 'SPACE TO DASH THROUGH ENEMIES';
    } else {
      this.hint = '';
      this.tutorial = true;
      this.onTutorialDone();
    }
  }

  // ------------------------------------------------------------ attract mode

  private demoDirector(dt: number): void {
    const w = this.world;
    this.moteT -= dt;
    if (w.motes.length < 6 && this.moteT <= 0) {
      this.spawnMote(1);
      this.moteT = 0.4;
    }
    this.demoSpawnT -= dt;
    if (this.demoSpawnT <= 0) {
      this.demoSpawnT = 2.4;
      if (w.enemies.length + w.spawns.length < 7) {
        const types = [ENEMY.MITE, ENEMY.WEAVER, ENEMY.LANCER, ENEMY.SENTINEL];
        const t = types[randInt(0, types.length - 1)];
        const count = t === ENEMY.MITE ? 3 : 2;
        const [ax, ay] = this.edgePoint();
        for (let i = 0; i < count; i++) {
          const a = rand(TAU);
          const rr = i === 0 ? 0 : rand(36, 70);
          w.spawns.push({
            type: t,
            x: clamp(ax + Math.cos(a) * rr, 32, w.w - 32),
            y: clamp(ay + Math.sin(a) * rr, 32, w.h - 32),
            t: -i * 0.14,
            dur: 0.85,
            floor: 4,
          });
        }
      }
    }
  }

  private ai(dt: number): void {
    const w = this.world;
    const p = w.player;
    let tx = w.w / 2;
    let ty = w.h / 2;
    let best = 1e9;
    for (const m of w.motes) {
      const d = Math.hypot(m.x - p.x, m.y - p.y);
      if (d < best) {
        best = d;
        tx = m.x;
        ty = m.y;
      }
    }
    let sx = tx - p.x;
    let sy = ty - p.y;
    const sd = Math.hypot(sx, sy) || 1;
    sx /= sd;
    sy /= sd;
    let ax = 0;
    let ay = 0;
    for (const e of w.enemies) {
      if (!e.alive) continue;
      const ex = p.x - e.x;
      const ey = p.y - e.y;
      const ed = Math.hypot(ex, ey) || 1;
      const R = e.type === ENEMY.BOMBER ? 200 : 130;
      if (ed < R) {
        const f = (R - ed) / R;
        ax += (ex / ed) * f;
        ay += (ey / ed) * f;
      }
    }
    let ix = sx + ax * 2.4;
    let iy = sy + ay * 2.4;
    const l = Math.hypot(ix, iy);
    if (l > 1) {
      ix /= l;
      iy /= l;
    }
    this.aiDashT -= dt;
    if (p.charges >= 1 && p.dashT <= 0 && this.aiDashT <= 0) {
      for (const e of w.enemies) {
        if (!e.alive || e.state === ST.SPAWN) continue;
        const ex = e.x - p.x;
        const ey = e.y - p.y;
        const ed = Math.hypot(ex, ey) || 1;
        if (ed < 210 && ed > 45) {
          ix = ex / ed;
          iy = ey / ed;
          this.aiDash = true;
          this.aiDashT = 1.1 + Math.random() * 1.3;
          break;
        }
      }
    }
    this.aiX = ix;
    this.aiY = iy;
  }

  // ------------------------------------------------------------ HUD

  private pushHud(): void {
    const w = this.world;
    const p = w.player;
    const live = w.mult > 1 || w.heat > 0;
    const boss = this.activeBoss();
    const sec = SECTORS[clamp(w.sector, 0, SECTORS.length - 1)];
    const foesLeft = this.foesRemaining();

    const activeId = this.profile.equippedUltimate;
    const activeSkill = activeId ? getUltimateDef(activeId) : null;
    const skillReady =
      activeSkill && p.skillMaxCd > 0 ? clamp(1 - p.skillCd / p.skillMaxCd, 0, 1) : activeSkill ? 1 : 0;

    this.hud.update({
      score: w.score,
      best: Math.max(this.best, w.score),
      shards: this.profile.shards,
      wave: this.wave,
      maxWave: MAX_FLOOR,
      sectorName: this.wave > 0 ? sec.name : '',
      foesLeft,
      foesTotal: Math.max(this.foesTotal, foesLeft),
      mult: w.mult,
      combo: live ? clamp(w.comboT / MULT.hold, 0, 1) : 0,
      heat: w.heat / this.heatNeed(),
      hp: p.hp,
      maxHp: p.maxHp,
      shield: p.shield,
      charges: p.charges,
      maxCharges: p.maxCharges,
      magnet: w.pw[POWER.MAGNET],
      frenzy: w.pw[POWER.FRENZY],
      chrono: w.pw[POWER.CHRONO],
      hint: this.hint,
      dashFlash: p.readyPulse,
      hasSkill: !!activeSkill,
      skillName: activeSkill ? activeSkill.name : '',
      skillColor: activeSkill ? activeSkill.color : '#fff1a8',
      skillReady,
      skillCdSec: p.skillCd,
      bossName: boss ? boss.name : '',
      bossTag: boss ? (boss.bossKind === 'boss' ? `FLOOR ${this.wave} BOSS` : `MINI-BOSS`) : '',
      bossColor: boss ? boss.color : '#fbbf24',
      bossHp: boss ? clamp(boss.hp / Math.max(1, boss.maxHp), 0, 1) : 0,
      bossArmor: boss ? boss.armor : false,
      bossFinal: boss ? boss.hp / Math.max(1, boss.maxHp) <= 0.25 : false,
    });
  }
}
