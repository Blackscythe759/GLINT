import { LEVEL_BOSSES, MINI_BOSSES, MAX_FLOOR, levelBossHp, miniBossHp, type BossEntry } from './config';

export type BossSignature =
  | 'twin-lunge' | 'shard-fans' | 'arc-mines' | 'solar-cross' | 'crescent-sweep'
  | 'cinder-cage' | 'zigzag-dive' | 'tidal-walls' | 'echo-mirror' | 'abyss-spiral'
  | 'prism-lattice' | 'storm-tethers' | 'ember-meteors' | 'shadow-steps' | 'time-mines'
  | 'solar-rain' | 'gravity-well' | 'phoenix-orbit' | 'rail-predictions' | 'eclipse-event'
  | 'rift-strike' | 'quantum-split' | 'iron-siege' | 'void-leech' | 'storm-totem'
  | 'frost-pack' | 'blood-orbit' | 'crystal-bastion' | 'shadow-mantis' | 'abyss-titan'
  | 'nebula-bend' | 'chrono-shatter' | 'magma-floor' | 'void-pull' | 'solar-downpour2'
  | 'abyssal-kraken2' | 'seraph-flame2' | 'hyperion-rail2' | 'eclipse-avatar2' | 'omega-apoc';

export interface BossAbility {
  name: string;
  description: string;
}

export interface BossEncounter extends BossEntry {
  id: BossSignature;
  floor: number;
  kind: 'mini' | 'boss';
  ordinal: number;
  description: string;
  abilities: readonly BossAbility[];
  hp: number;
  armored: boolean;
  silhouette: number;
}

interface Dossier {
  id: BossSignature;
  description: string;
  abilities: readonly BossAbility[];
  tip: string;
}

const MINI_DOSSIERS: readonly Dossier[] = [
  {
    id: 'twin-lunge',
    description: 'A three-bladed hunter that turns the arena into a chase. Its second strike is the trap.',
    abilities: [
      { name: 'Twin Lunge', description: 'Marks a charge corridor, lunges, then aims a second time before striking again.' },
      { name: 'Flare Shrapnel', description: 'Throws sparks sideways at the end of each charge. Both lunges end in a vulnerable recovery.' },
    ],
    tip: 'Dodge across the marked corridor twice. Strike during recovery for bonus slash damage.',
  },
  {
    id: 'shard-fans',
    description: 'An orbiting crystal raptor. Its claws launch measured volleys instead of chasing blindly.',
    abilities: [
      { name: 'Obsidian Fan', description: 'Fires three five-shard spreads, re-aiming at your position between bursts.' },
      { name: 'Hunter Orbit', description: 'Circles at mid-range. Below half health, the interval between volleys shortens.' },
    ],
    tip: 'Keep moving laterally between volleys; dash through the shards to reach the core.',
  },
  {
    id: 'arc-mines',
    description: 'A hollow storm engine that plants charged mines where you were standing.',
    abilities: [
      { name: 'Tripwire Mines', description: 'Marks three circular mine zones around your position. They detonate after a visible countdown.' },
      { name: 'Conductive Burst', description: 'Each detonation releases a small radial spray of plasma.' },
    ],
    tip: 'Leave marked circles before they fill. Do not double back into the next mine.',
  },
  {
    id: 'solar-cross',
    description: 'A sun-forged hammer whose reach spans the room. Four burning arms form its signature cross.',
    abilities: [
      { name: 'Dawn Cruciform', description: 'Telegraphs four long cross-shaped lanes before igniting them together.' },
      { name: 'Turning Hammer', description: 'Rotates the cross with each attack; the spaces between its arms remain safe.' },
    ],
    tip: 'Stand in a diagonal gap, then close the distance after the cross fades.',
  },
  {
    id: 'crescent-sweep',
    description: 'A paired crescent duelist. Its shots bend in opposite directions around a deceptively quiet center.',
    abilities: [
      { name: 'Moonblade Sweep', description: 'Launches two curving crescents of projectiles that sweep outward in opposite spirals.' },
      { name: 'Night Orbit', description: 'Strafes around you while the crescents travel; later waves turn more sharply.' },
    ],
    tip: 'Read the curves, not just the launch direction. Cross a crescent with a dash.',
  },
  {
    id: 'cinder-cage',
    description: 'An ember reactor wrapped in six furnace petals. It closes the arena with a cage of fire.',
    abilities: [
      { name: 'Furnace Cage', description: 'Releases three expanding rings. Each ring leaves one wide escape opening.' },
      { name: 'Shifting Vent', description: 'The opening rotates between rings, forcing a new route instead of a fixed safe spot.' },
    ],
    tip: 'Follow the rotating opening, or save a dash to slice through the next ring.',
  },
  {
    id: 'zigzag-dive',
    description: 'A fork-winged interceptor that reads your momentum and cuts across your escape route.',
    abilities: [
      { name: 'Three-Point Dive', description: 'Performs three predicted charges with alternating angled approaches.' },
      { name: 'Feather Wake', description: 'Sheds curved feather bolts to both sides after every dive.' },
    ],
    tip: 'Change direction during each warning. Counterattack after the third dive.',
  },
  {
    id: 'tidal-walls',
    description: 'An armored sea-stone fortress. Its tides arrive from the arena edges, not from its core.',
    abilities: [
      { name: 'Opposing Tides', description: 'Sends two plasma walls inward from opposite edges, with an open passage through each.' },
      { name: 'Crosscurrent', description: 'Alternates horizontal and vertical walls on successive attacks.' },
    ],
    tip: 'Watch the edges. Move into the open passage before the walls meet.',
  },
  {
    id: 'echo-mirror',
    description: 'A mirrored vault that records your heading and turns your own approach into a weapon.',
    abilities: [
      { name: 'Recorded Vector', description: 'Snapshots your heading and marks a long strike lane through your current position.' },
      { name: 'Parallel Echo', description: 'Two offset copies ignite beside that lane. The warning does not follow you afterward.' },
    ],
    tip: 'As soon as the lanes appear, move perpendicular to your previous heading.',
  },
  {
    id: 'abyss-spiral',
    description: 'The final mini-boss folds distant plasma inward, making the center of the room a dangerous refuge.',
    abilities: [
      { name: 'Inward Invocation', description: 'Summons a ring of bolts far from its core; they spiral inward instead of expanding.' },
      { name: 'Hollow Escape', description: 'A moving gap remains in the ring. Half health adds a faster second invocation.' },
    ],
    tip: 'Move outward through the gap before the spiral collapses toward the core.',
  },
  { id: 'rift-strike', description: 'A phase-shifting hunter that strikes between your dashes.', abilities: [{ name: 'Phase Strike', description: 'Teleports behind you and lunges twice.' }, { name: 'Rift Wake', description: 'Leaves a damaging rift along its path.' }], tip: 'Track its silhouette and strike on recovery.' },
  { id: 'quantum-split', description: 'A phantom that divides into two ghosts.', abilities: [{ name: 'Quantum Twin', description: 'Splits into two copies; only one is real.' }, { name: 'Probability Collapse', description: 'The false copy detonates on contact.' }], tip: 'Strike the brighter copy.' },
  { id: 'iron-siege', description: 'A siege engine wrapped in thick armor.', abilities: [{ name: 'Siege Shell', description: 'Reduces incoming damage until the shell breaks.' }, { name: 'Heavy Slam', description: 'A wide telegraphed slam.' }], tip: 'Break the armor, then press the core.' },
  { id: 'void-leech', description: 'A parasite that drains your dash charge.', abilities: [{ name: 'Charge Drain', description: 'Steals a dash charge on hit.' }, { name: 'Leech Beam', description: 'A slow tracking beam.' }], tip: 'Keep your distance.' },
  { id: 'storm-totem', description: 'An oracle that summons thunder totems.', abilities: [{ name: 'Totem Summon', description: 'Spawns totems that chain lightning.' }, { name: 'Stormcaller', description: 'Empowers nearby totems.' }], tip: 'Destroy the totems first.' },
  { id: 'frost-pack', description: 'A cryo hound that slows on contact.', abilities: [{ name: 'Frost Bite', description: 'Slows you for several seconds.' }, { name: 'Pack Howl', description: 'Summons two flankers.' }], tip: 'Dash away before frost stacks.' },
  { id: 'blood-orbit', description: 'A crimson satellite that tightens its orbit.', abilities: [{ name: 'Tightening Orbit', description: 'Orbit radius shrinks as health drops.' }, { name: 'Crimson Burst', description: 'A radial burst on phase change.' }], tip: 'Keep moving.' },
  { id: 'crystal-bastion', description: 'A refracting bastion that bounces shards.', abilities: [{ name: 'Refraction', description: 'Shards bounce off its facets.' }, { name: 'Crystal Wall', description: 'Creates a wall of crystals.' }], tip: 'Aim for the gaps.' },
  { id: 'shadow-mantis', description: 'A blade-armed stalker that strikes from behind.', abilities: [{ name: 'Rear Strike', description: 'Dashes behind you and slashes.' }, { name: 'Blade Fan', description: 'A fan of blades forward.' }], tip: 'Watch your rear.' },
  { id: 'abyss-titan', description: 'The final herald of the 200th floor.', abilities: [{ name: 'Titan Slam', description: 'Arena-wide slam with safe gaps.' }, { name: 'Abyss Ring', description: 'An inward collapsing ring.' }], tip: 'Stay calm and strike the gaps.' },
];

const LEVEL_DOSSIERS: readonly Dossier[] = [
  {
    id: 'prism-lattice',
    description: 'The gatekeeper refracts its power into a triangular lattice. Learn its geometry to claim your first boss legacy.',
    abilities: [
      { name: 'Prismatic Lattice', description: 'Marks three intersecting rays, then fires them as a rotating triangular laser lattice.' },
      { name: 'Shard Bloom', description: 'Scatters radial shards after the rays. At half health its armor reforms and attacks accelerate.' },
    ],
    tip: 'Stay between the three marked rays. Dash into the exposed core during recovery.',
  },
  {
    id: 'storm-tethers',
    description: 'Four electric arms anchor this leviathan to the arena. Its lightning is strongest along those tethers.',
    abilities: [
      { name: 'Kraken Tethers', description: 'Telegraphs four electric links from its core to distant anchors, then energizes them.' },
      { name: 'Forked Discharge', description: 'The anchors fire aimed three-bolt forks toward you after the links flash.' },
    ],
    tip: 'Avoid the marked tethers and move sideways when the anchors discharge.',
  },
  {
    id: 'ember-meteors',
    description: 'A walking forge that bombards the ground with molten impacts. The fire remains after the first explosion.',
    abilities: [
      { name: 'Tyrant Meteors', description: 'Marks several impact circles around you. The staggered impacts leave short-lived burning ground.' },
      { name: 'Molten Crown', description: 'Ejects a ring of fire from its body while the meteors land.' },
    ],
    tip: 'Keep moving out of impact circles. Do not dash back into the lingering fire.',
  },
  {
    id: 'shadow-steps',
    description: 'The empress disappears into a shadow route before cutting back into the fight from another side.',
    abilities: [
      { name: 'Umbral Passage', description: 'Marks a lane between two positions, teleports along it, then ignites the abandoned route.' },
      { name: 'Shadow Knives', description: 'Fires an aimed fan from the new position. Her destination is visibly marked first.' },
    ],
    tip: 'Leave the shadow route; track the marked destination instead of chasing her old position.',
  },
  {
    id: 'time-mines',
    description: 'A clockwork shepherd that suspends projectiles in time. A still bolt is not a safe bolt.',
    abilities: [
      { name: 'Suspended Seconds', description: 'Places three clock marks that release stationary radial bolts before the bolts accelerate.' },
      { name: 'Broken Rhythm', description: 'The clocks release in sequence, producing overlapping delayed bursts.' },
    ],
    tip: 'Move past dormant bolts before their delay ends. Keep a dash for overlapping bursts.',
  },
  {
    id: 'solar-rain',
    description: 'The sun king attacks from above. Its falling curtains leave narrow but deliberate escape routes.',
    abilities: [
      { name: 'Solar Downpour', description: 'Sends three staggered curtains of flame from the top edge, each with a shifting open lane.' },
      { name: 'Dawn Reversal', description: 'Below half health, an answering curtain rises from the bottom edge.' },
    ],
    tip: 'Watch both edges once enraged. Move into each open lane before the curtain reaches you.',
  },
  {
    id: 'gravity-well',
    description: 'A vast mouth at the center of a gravitational trap. The pull is gentle until you stop resisting.',
    abilities: [
      { name: 'Abyssal Undertow', description: 'Forms a marked gravity well that pulls you toward its core while you are inside it.' },
      { name: 'Maw Spiral', description: 'Curving bolts orbit outward through the well; dashing temporarily ignores the pull.' },
    ],
    tip: 'Move against the pull and dash across the rim. Do not linger beside the core.',
  },
  {
    id: 'phoenix-orbit',
    description: 'A five-winged seraph circles its victims with starfire. Its feathers curve back into the battle.',
    abilities: [
      { name: 'Phoenix Constellation', description: 'Marks five star-points around you; each blooms into a curving fan of feathers.' },
      { name: 'Counter-Orbit', description: 'Reverses the feather spiral on alternating attacks, with shorter gaps when enraged.' },
    ],
    tip: 'Leave the constellation before it blooms, then watch which way the feathers curve.',
  },
  {
    id: 'rail-predictions',
    description: 'The tower\'s marksman leads its shots. Straight-line movement gives it exactly the answer it wants.',
    abilities: [
      { name: 'Predictive Rail', description: 'Marks three rail lanes toward your projected positions, then fires them in sequence.' },
      { name: 'Vector Pursuit', description: 'Adds a fast aimed bolt fan after the final rail shot.' },
    ],
    tip: 'Change heading when each rail is marked. The locked lanes cannot track your next move.',
  },
  {
    id: 'eclipse-event',
    description: 'The final sovereign alternates light and void. Four phases turn the whole arena into an eclipse.',
    abilities: [
      { name: 'Binary Eclipse', description: 'Pairs an outward solar ring with an inward void ring. Their escape gaps face opposite directions.' },
      { name: 'Totality', description: 'At 75%, 50% and 25% HP, armor reforms. Later phases add a rotating, telegraphed eclipse cross.' },
    ],
    tip: 'Cross one ring at a time. Save your dash for the opposing ring and strike during recovery.',
  },
  { id: 'nebula-bend', description: 'A sovereign that bends space.', abilities: [{ name: 'Space Bend', description: 'Distorts the arena edges.' }, { name: 'Nebula Burst', description: 'A radial nebula burst.' }], tip: 'Break the distortion field first.' },
  { id: 'chrono-shatter', description: 'A destroyer that shatters time.', abilities: [{ name: 'Time Shatter', description: 'Freezes your dashes briefly.' }, { name: 'Chrono Blast', description: 'A delayed blast.' }], tip: 'Keep moving and never stop.' },
  { id: 'magma-floor', description: 'A heart that burns the floor.', abilities: [{ name: 'Molten Floor', description: 'Burns safe tiles away.' }, { name: 'Magma Core', description: 'A core eruption.' }], tip: 'Stay on the safe tiles.' },
  { id: 'void-pull', description: 'An emperor that pulls you in.', abilities: [{ name: 'Void Pull', description: 'Drags you toward the core.' }, { name: 'Void Ring', description: 'An inward ring.' }], tip: 'Dash outward to escape.' },
  { id: 'solar-downpour2', description: 'An apex that rains sunfire.', abilities: [{ name: 'Solar Cascade', description: 'Curtains of flame from above.' }, { name: 'Dusk Reversal', description: 'An answering curtain from below.' }], tip: 'Keep moving and let your shield soak.' },
  { id: 'abyssal-kraken2', description: 'A kraken with chaining tentacles.', abilities: [{ name: 'Tentacle Chain', description: 'Lightning chains between tentacles.' }, { name: 'Maw Pull', description: 'A pull toward the maw.' }], tip: 'Arc Lightning pays off here.' },
  { id: 'seraph-flame2', description: 'A seraph with spiraling holy flame.', abilities: [{ name: 'Holy Spiral', description: 'Flame spirals outward.' }, { name: 'Starfire', description: 'A starfire fan.' }], tip: 'Weave between the spokes.' },
  { id: 'hyperion-rail2', description: 'An overlord that leads its shots.', abilities: [{ name: 'Overlord Rail', description: 'Marks rail lanes toward you.' }, { name: 'Vector Hunt', description: 'A fast aimed fan.' }], tip: 'Change heading when marked.' },
  { id: 'eclipse-avatar2', description: 'An avatar that alternates light and void.', abilities: [{ name: 'Avatar Eclipse', description: 'Paired solar and void rings.' }, { name: 'Totality Surge', description: 'Armor reforms at thresholds.' }], tip: 'Cross one ring at a time.' },
  { id: 'omega-apoc', description: 'The final lord of the 200th floor.', abilities: [{ name: 'Apocalypse', description: 'Everything at once.' }, { name: 'Final Verdict', description: 'A final strike on all.' }], tip: 'Stay calm and strike the gaps.' },
];

export const BOSS_ENCOUNTERS: readonly BossEncounter[] = Array.from({ length: 40 }, (_, ordinal) => {
  const major = ordinal % 2 === 1;
  const index = Math.floor(ordinal / 2);
  const floor = (ordinal + 1) * 5;
  const base = major ? LEVEL_BOSSES[index] : MINI_BOSSES[index];
  const dossier = major ? LEVEL_DOSSIERS[index] : MINI_DOSSIERS[index];
  return {
    ...base,
    ...dossier,
    floor,
    ordinal: ordinal + 1,
    kind: major ? 'boss' : 'mini',
    hp: major ? levelBossHp(floor) : miniBossHp(floor),
    armored: major || index >= 5 || index === 4,
    silhouette: ordinal,
  };
});

export function getBossEncounter(floor: number): BossEncounter | undefined {
  if (!Number.isInteger(floor) || floor < 5 || floor > MAX_FLOOR || floor % 5 !== 0) return undefined;
  return BOSS_ENCOUNTERS[floor / 5 - 1];
}

// Shared SVG/canvas geometry: each floor has a unique silhouette, not a recycled sprite.
const SHAPES = [
  [3, .34, .58], [3, .64, .08], [5, .32, .18], [4, .30, .62],
  [6, .73, .03], [8, .42, .23], [4, .71, .07], [5, .29, .77],
  [2, .31, .66], [12, .79, .01], [6, .41, .60], [9, .40, .08],
  [3, .26, .88], [7, .61, .35], [4, .85, .02], [5, .40, .52],
  [8, .82, .13], [3, .25, .10], [7, .36, .70], [10, .56, .44],
  [4, .44, .22], [6, .55, .14], [5, .66, .09], [7, .33, .41],
  [9, .28, .73], [3, .72, .05], [8, .47, .31], [11, .61, .19],
  [4, .39, .55], [6, .80, .04], [5, .27, .68], [7, .58, .26],
  [10, .43, .37], [3, .69, .12], [8, .35, .63], [12, .50, .07],
  [6, .52, .18], [4, .77, .06], [9, .30, .59], [5, .64, .24],
] as const;

export function bossOutline(silhouette: number, radius = 80): [number, number][] {
  const [teeth, depth, sweep] = SHAPES[silhouette];
  const points: [number, number][] = [];
  for (let i = 0; i < teeth; i++) {
    for (const [offset, r] of [[0, 1], [.26 + sweep * .2, .82], [.56, depth], [.85, depth + .13]]) {
      const a = (i + offset) * Math.PI * 2 / teeth - Math.PI / 2;
      points.push([Math.cos(a) * r * radius, Math.sin(a) * r * radius]);
    }
  }
  return points;
}