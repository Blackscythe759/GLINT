import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { ArmoryModal, type ArmoryTab } from './components/ArmoryModal';
import { HowToPlay } from './components/HowToPlay';
import { BossBriefing, SkillUnlockReward } from './components/BossBriefing';
import { getBossEncounter } from './game/bosses';
import * as adaptive from './game/adaptive';
import { audio } from './game/audio';
import { MAX_CLEARS, MAX_FLOOR, SECTORS } from './game/config';
import { Game } from './game/game';
import { Hud, type HudElements } from './game/hud';
import { fmt } from './game/math';
import { ACHIEVEMENTS, SKINS, countAffordableActions, type ProfileData, type SkillId } from './game/progression';
import * as store from './game/storage';
import * as cloud from './game/cloud';
import type { SaveNameResult } from './game/cloud';
import type { ClearEntry, FloorOutcomeReport } from './game/storage';
import type { FloorResult, Screen } from './game/types';

// Vite replaces both values at build time. Production builds therefore drop the
// dev-tools branch and its lazily imported module entirely.
const DEV_TOOLS_ENABLED = import.meta.env.DEV || import.meta.env.VITE_DEV_TOOLS === '1';

// ---------------------------------------------------------------- icons

const DartIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M22 12 5.4 18.6 9 12 5.4 5.4Z" />
  </svg>
);

const SkinPreview = ({ skin }: { skin: (typeof SKINS)[number] }) => (
  <div className={`skin-preview skin-preview-${skin.id}`} style={{ '--skin-color': skin.color } as CSSProperties} aria-label={`${skin.name} preview`} role="img">
    <svg viewBox="0 0 180 100" aria-hidden="true">
      <circle className="skin-orbit skin-orbit-outer" cx="94" cy="50" r="38" />
      <circle className="skin-orbit skin-orbit-inner" cx="94" cy="50" r="26" />
      <path className="skin-trail" d="M20 50h42m-28-14 24 14-24 14" />
      <path className="skin-arrow-glow" d="M145 50 67 78l18-28-18-28Z" />
      <path className="skin-arrow" d="M145 50 67 78l18-28-18-28Z" />
      <path className="skin-core" d="m111 50-23 8 7-8-7-8Z" />
    </svg>
  </div>
);

const SoundIcon = ({ off }: { off: boolean }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M4 9v6h4l5 4V5L8 9H4Z" fill="currentColor" />
    {off ? (
      <path d="m16.5 9.5 5 5m0-5-5 5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    ) : (
      <path
        d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    )}
  </svg>
);

const PauseIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor" />
  </svg>
);

const FullscreenIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path
      d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

const ShieldIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 2.5 20 5.5v6c0 5-3.4 8.6-8 10-4.6-1.4-8-5-8-10v-6Z" />
  </svg>
);

// ---------------------------------------------------------------- pieces

function useCountUp(target: number, ms = 750): number {
  const [value, setValue] = useState(0);
  useEffect(() => {
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const k = Math.min(1, (now - t0) / ms);
      setValue(Math.round(target * (1 - Math.pow(1 - k, 3))));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return value;
}

/** Merges the device cache with the shared board, keeping the best floor per name. */
function timeAgo(at: number): string {
  if (!at || !Number.isFinite(at)) return '';
  const seconds = Math.max(0, Math.floor((Date.now() - at) / 1000));
  if (seconds < 60) return 'JUST NOW';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}M AGO`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}H AGO`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}D AGO`;
  return new Date(at).toLocaleDateString();
}

function mergeClearLists(base: ClearEntry[], extra: ClearEntry[]): ClearEntry[] {
  const byName = new Map<string, ClearEntry>();
  for (const entry of [...base, ...extra]) {
    const prev = byName.get(entry.id);
    if (!prev) {
      byName.set(entry.id, entry);
    } else {
      byName.set(entry.id, {
        ...prev,
        name: entry.name || prev.name,
        floor: Math.max(prev.floor, entry.floor),
        date: prev.date && entry.date ? Math.min(prev.date, entry.date) : prev.date || entry.date,
      });
    }
  }
  return [...byName.values()]
    .sort((a, b) => b.floor - a.floor || a.date - b.date || a.name.localeCompare(b.name))
    .slice(0, MAX_CLEARS);
}

function fromCloud(rows: cloud.CloudClear[]): ClearEntry[] {
  return rows.map((row) => ({
    id: store.nameKey(row.name),
    name: store.cleanName(row.name),
    floor: Math.max(1, Math.min(MAX_FLOOR, row.floor)),
    date: 0,
  }));
}

function ClearsTable({
  clears,
  meName,
  limit,
}: {
  clears: ClearEntry[];
  meName: string;
  /** show this many rows, plus the current player when they sit just outside */
  limit?: number;
}) {
  const meKey = store.nameKey(meName);
  const rows = useMemo(() => {
    const all = clears.map((e, i) => ({ e, rank: i + 1 }));
    if (!limit || all.length <= limit) return all;
    const top = all.slice(0, limit);
    const me = all.find((r) => r.e.id === meKey);
    if (me && !top.some((r) => r.e.id === me.e.id)) top.push(me);
    return top;
  }, [clears, limit, meKey]);

  return (
    <div className="clears">
      <div className="clears-head">
        <span>#</span>
        <span>PLAYER</span>
        <span>FLOOR</span>
      </div>
      {clears.length === 0 ? (
        <p className="clears-empty">
          No floors cleared on this device yet.
          <br />
          Enter your name, then clear Floor 1.
        </p>
      ) : (
        rows.map(({ e, rank }) => (
          <div key={e.id} className={`clear-row${e.id === meKey ? ' me' : ''}`}>
            <span className="rk">{rank}</span>
            <span className="nm">{e.name}</span>
            <span className="fl">
              <b>{e.floor}</b>
              <em>CLEARED</em>
            </span>
          </div>
        ))
      )}
    </div>
  );
}

function NameEditor({
  name,
  onSave,
  shared,
}: {
  name: string;
  onSave: (name: string) => Promise<SaveNameResult>;
  shared: boolean;
}) {
  const [draft, setDraft] = useState(name);
  useEffect(() => setDraft(name), [name]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const clean = store.cleanName(draft);
  const dirty = clean.length >= 3 && clean !== name;

  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!clean || saving) return;
    setSaving(true);
    setError(null);
    setNote(null);
    const res = await onSave(clean);
    setSaving(false);
    if (!res.ok) {
      setError(res.message ?? 'Could not save that name.');
      return;
    }
    if (res.warning && res.message) setNote(res.message);
  };

  return (
    <form className="name-form" onSubmit={submit}>
      <label htmlFor="hs-name">YOUR NAME</label>
      <div className="name-form-row">
        <input
          id="hs-name"
          className="name-input"
          value={draft}
          maxLength={16}
          placeholder="3–16 LETTERS / NUMBERS / _"
          aria-label="Your name"
          spellCheck={false}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="characters"
          onChange={(ev) => {
            setDraft(ev.target.value);
            setError(null);
            setNote(null);
          }}
        />
        <button type="submit" className="btn small primary" disabled={saving || !dirty}>
          {saving ? 'CHECKING…' : dirty ? 'SAVE' : clean ? 'SAVED' : 'SAVE'}
        </button>
      </div>
      <span className={`name-hint${error ? ' error' : note ? ' warn' : ''}`}>
        {error ??
          note ??
          (clean
            ? shared
              ? 'This name is claimed for your device on the shared board.'
              : 'Friends on this device will see this name on the floor-clears board.'
            : 'Type a name to join the floor-clears board.')}
      </span>
    </form>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="stat">
      <b>{value}</b>
      <span>{label}</span>
    </div>
  );
}

// ---------------------------------------------------------------- screens

function TitleScreen({
  touch,
  muted,
  fullscreen,
  clears,
  playerName,
  bestScore,
  profile,
  startFloor,
  showScores,
  shared,
  cloudState,
  authUser,
  syncNote,
  onChangeStartFloor,
  onPlay,
  onOpenArmory,
  onOpenShop,
  onOpenHowTo,
  onToggleScores,
  onSaveName,
  onOpenAccount,
  onRefresh,
  onMute,
  onFullscreen,
  onDevTools,
  onGenerateLinkCode,
  onClaimLinkCode,
  linkCode,
  linkExpiry,
  linkInput,
  setLinkInput,
  linkBusy,
  linkMsg,
}: {
  touch: boolean;
  muted: boolean;
  fullscreen: boolean;
  clears: ClearEntry[];
  playerName: string;
  bestScore: number;
  profile: ProfileData;
  startFloor: number;
  showScores: boolean;
  shared: boolean;
  cloudState: cloud.CloudState;
  authUser: cloud.AuthUser | null;
  syncNote: string | null;
  onChangeStartFloor: (floor: number) => void;
  onPlay: () => void;
  onOpenArmory: (tab: ArmoryTab) => void;
  onOpenShop: () => void;
  onOpenHowTo: () => void;
  onToggleScores: () => void;
  onSaveName: (name: string) => Promise<SaveNameResult>;
  onOpenAccount: () => void;
  onRefresh: () => void;
  onMute: () => void;
  onFullscreen: () => void;
  onDevTools: () => void;
  onGenerateLinkCode: () => void;
  onClaimLinkCode: () => void;
  linkCode: string | null;
  linkExpiry: number;
  linkInput: string;
  setLinkInput: (v: string) => void;
  linkBusy: boolean;
  linkMsg: string | null;
}) {
  const [showAll, setShowAll] = useState(false);
  const boardLabel = !shared
    ? 'LOCAL BOARD · THIS DEVICE'
    : cloudState === 'online'
      ? clears.length >= MAX_CLEARS
        ? 'SHARED · 1,000 PLAYERS · FULL'
        : `SHARED · ${clears.length} ${clears.length === 1 ? 'PLAYER' : 'PLAYERS'}`
      : cloudState === 'connecting'
        ? 'CONNECTING TO SHARED BOARD…'
        : 'OFFLINE · SHOWING THIS DEVICE';
  const maxUnlocked = profile.unlockedFloor;
  const isCleared = profile.clearedFloors.includes(startFloor);
  const affordable = countAffordableActions(profile);
  const sectorName = SECTORS[Math.min(SECTORS.length - 1, Math.floor((startFloor - 1) / 10))].name;
  const floorBadge = startFloor % 10 === 0 ? 'LEVEL BOSS' : startFloor % 5 === 0 ? 'MINI-BOSS' : sectorName;

  const stepFloor = (delta: number) => {
    audio.unlock();
    audio.click();
    onChangeStartFloor(Math.max(1, Math.min(maxUnlocked, startFloor + delta)));
  };

  return (
    <div className="overlay title">
      <div className="corner-left">
        <button className="shard-pill clickable" onClick={() => onOpenArmory('arrow')} title="Open Arrow Forge & Skills">
          <span>✦</span>
          <b>{fmt(profile.shards)}</b>
        </button>
      </div>

      <div className="corner">
        <button className="icon-btn" onClick={onMute} aria-label={muted ? 'Unmute sound' : 'Mute sound'}>
          <SoundIcon off={muted} />
        </button>
        {!touch && (
          <button
            className="icon-btn"
            onClick={onFullscreen}
            aria-label={fullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
          >
            <FullscreenIcon />
          </button>
        )}
      </div>

      {showScores ? (
        <div className="panel over-panel scores-panel">
          <h2 className="panel-title">FLOOR CLEARS</h2>
          <p className="panel-sub">
            HIGHEST FLOOR CLEARED · {shared ? 'ALL PLAYERS' : 'THIS DEVICE'}
          </p>
          <div className="board-bar">
            <span className={`board-state ${shared ? cloudState : 'local'}`}>{boardLabel}</span>
            {shared && (
              <button type="button" className="link board-refresh" onClick={onRefresh}>
                REFRESH
              </button>
            )}
          </div>
          {syncNote && <p className="sync-note">{syncNote}</p>}
          <NameEditor name={playerName} onSave={onSaveName} shared={shared} />
          {shared && (
            <div className="link-box">
              <div className="link-row">
                <span className="link-label">LINK TO ANOTHER DEVICE</span>
                <button
                  type="button"
                  className="btn small"
                  onClick={onGenerateLinkCode}
                  disabled={linkBusy || !playerName}
                >
                  {linkBusy && !linkCode ? 'GENERATING…' : 'GENERATE CODE'}
                </button>
              </div>
              {linkCode && (
                <div className="link-code">
                  <b>{linkCode}</b>
                  <span>
                    {linkExpiry > Date.now()
                      ? `expires in ${Math.max(1, Math.ceil((linkExpiry - Date.now()) / 1000))}s`
                      : 'expired'}
                  </span>
                </div>
              )}
              <div className="link-row">
                <input
                  className="name-input"
                  value={linkInput}
                  maxLength={16}
                  placeholder="ENTER 16-CHARACTER CODE"
                  inputMode="text"
                  autoCapitalize="characters"
                  spellCheck={false}
                  onChange={(ev) => setLinkInput(ev.target.value.replace(/[^a-fA-F0-9]/g, '').toUpperCase().slice(0, 16))}
                />
                <button
                  type="button"
                  className="btn small primary"
                  onClick={onClaimLinkCode}
                  disabled={linkBusy || linkInput.length !== 16}
                >
                  {linkBusy && linkInput.length === 16 ? 'LINKING…' : 'LINK'}
                </button>
              </div>
              {linkMsg && <span className={`name-hint${linkMsg.includes('Could') || linkMsg.includes('invalid') || linkMsg.includes('expired') ? ' error' : ''}`}>{linkMsg}</span>}
            </div>
          )}
          <ClearsTable clears={clears} meName={playerName} limit={showAll ? undefined : 50} />
          {clears.length > 50 && (
            <button type="button" className="btn small show-all" onClick={() => setShowAll((v) => !v)}>
              {showAll ? 'SHOW TOP 50' : `SHOW ALL ${clears.length}`}
            </button>
          )}
          <div className="clear-footer">
            <div className="btn-row">
              <button className="btn" onClick={onToggleScores}>
                BACK
              </button>
              <button className="btn primary" onClick={onPlay}>
                PLAY FLOOR {startFloor}
              </button>
            </div>
            <p className="keys">
              {shared
                ? 'NAMES ARE CLAIMED · ENTER YOURS ABOVE TO JOIN THE SHARED BOARD.'
                : 'FRIENDS SHARING THIS DEVICE? ENTER A NAME ABOVE.'}
            </p>
          </div>
        </div>
      ) : (
        <div className="title-main">
          <div className="logo">
            <span className="logo-dart">
              <DartIcon />
            </span>
            <h1>GLINT</h1>
          </div>
          <p className="tagline">200 STAGES · FORGE YOUR ARROW · MASTER YOUR SKILLS</p>

          <button className="btn primary big" onClick={onPlay} autoFocus>
            PLAY FLOOR {startFloor}
          </button>

          <div className="floor-picker" role="group" aria-label="Select floor">
            {maxUnlocked >= 6 && (
              <button
                className="step-btn"
                disabled={startFloor <= 1}
                onClick={() => stepFloor(-5)}
                aria-label="Back 5 floors"
              >
                «
              </button>
            )}
            <button className="step-btn" disabled={startFloor <= 1} onClick={() => stepFloor(-1)} aria-label="Previous floor">
              ‹
            </button>
            <div className="floor-picker-label">
              <b>
                FLOOR {startFloor} / {MAX_FLOOR} {isCleared ? '✓' : ''}
              </b>
              <span>{floorBadge}</span>
            </div>
            <button
              className="step-btn"
              disabled={startFloor >= maxUnlocked}
              onClick={() => stepFloor(1)}
              aria-label="Next floor"
            >
              ›
            </button>
            {maxUnlocked >= 6 && (
              <button
                className="step-btn"
                disabled={startFloor >= maxUnlocked}
                onClick={() => stepFloor(5)}
                aria-label="Forward 5 floors"
              >
                »
              </button>
            )}
          </div>

          <div className="meta-btn-row">
            <button className="btn" onClick={onOpenShop}>
              SHOP
            </button>
            <button className="btn armory-cta" onClick={() => onOpenArmory('arrow')}>
              ARROW &amp; SKILLS
              {affordable > 0 && <span className="badge-dot">{affordable}</span>}
            </button>
            <button className="btn" onClick={() => onOpenArmory('achievements')}>
              ACHIEVEMENTS ({profile.achievements.length}/{ACHIEVEMENTS.length})
            </button>
            <button className="btn" onClick={onOpenHowTo}>
              HOW TO PLAY
            </button>
            <button className="btn" onClick={onToggleScores}>
              HIGH SCORES
            </button>
            {DEV_TOOLS_ENABLED && (
              <button className="btn" onClick={onDevTools}>
                DEV: MAX SAVE
              </button>
            )}
            <button className="btn" onClick={onOpenAccount}>
              {authUser && !authUser.anonymous ? 'ACCOUNT ✓' : 'SIGN IN / GUEST'}
            </button>
          </div>

          <div className="howto">
            <div className="how">
              <b>MOVE</b>
              <span>{touch ? 'Drag anywhere' : 'WASD / Arrows'}</span>
            </div>
            <div className="how">
              <b>DASH</b>
              <span>{touch ? 'Tap / Dash Btn' : 'Space'}</span>
            </div>
            <div className="how">
              <b>ULTIMATE</b>
              <span>{touch ? 'Tap Ult Btn' : 'E / Q / Right-Click'}</span>
            </div>
          </div>

          <div className="title-foot">
            <span className="best-line">
              BEST <b>{bestScore > 0 ? fmt(bestScore) : '- '}</b>
            </span>
            <span className="best-line">
              UNLOCKED <b>F{maxUnlocked}/{MAX_FLOOR}</b>
            </span>
            <button className={`best-line saved account-line${authUser && !authUser.anonymous ? ' linked' : ''}`} onClick={onOpenAccount}>
              {authUser && !authUser.anonymous ? '✓ GOOGLE ACCOUNT' : 'GUEST · SAVE TO ACCOUNT'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function PauseScreen({
  muted,
  floor,
  onResume,
  onRestart,
  onControls,
  onQuit,
  onMute,
}: {
  muted: boolean;
  floor: number;
  onResume: () => void;
  onRestart: () => void;
  onControls: () => void;
  onQuit: () => void;
  onMute: () => void;
}) {
  return (
    <div className="overlay dim">
      <div className="panel narrow">
        <h2 className="panel-title">PAUSED</h2>
        <div className="pause-floor">
          FLOOR {Math.max(1, floor)} / {MAX_FLOOR}
        </div>
        <div className="btn-col">
          <button className="btn primary big" onClick={onResume} autoFocus>
            RESUME
          </button>
          <button className="btn" onClick={onRestart}>
            RETRY FLOOR {Math.max(1, floor)}
          </button>
          <button className="btn" onClick={onControls}>
            CONTROLS &amp; HELP
          </button>
          <button className="btn" onClick={onQuit}>
            QUIT TO TITLE
          </button>
          <button className="btn ghost" onClick={onMute}>
            SOUND: {muted ? 'OFF' : 'ON'}
          </button>
        </div>
        <p className="keys">P / ESC resume · R retry · M sound</p>
      </div>
    </div>
  );
}

function FloorClearScreen({
  result,
  report,
  profile,
  newHighScore,
  highScoreBonus,
  serverReward,
  onNextFloor,
  onOpenArmory,
  onReplay,
  onMenu,
}: {
  result: FloorResult;
  report: FloorOutcomeReport;
  profile: ProfileData;
  newHighScore?: boolean;
  highScoreBonus?: number;
  serverReward?: cloud.RewardBreakdown;
  onNextFloor: () => void;
  onOpenArmory: (tab: ArmoryTab) => void;
  onReplay: () => void;
  onMenu: () => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => { panelRef.current?.focus({ preventScroll: true }); }, [result.wave]);
  const shownShards = useCountUp(serverReward?.total ?? report.totalShardsGained, 650);
  const nextF = Math.min(MAX_FLOOR, result.wave + 1);
  const nextTag = nextF % 10 === 0 ? ' · LEVEL BOSS' : nextF % 5 === 0 ? ' · MINI-BOSS' : '';
  const affordable = countAffordableActions(profile);
  const b = {
    clearShards: serverReward?.clearShards ?? report.breakdown.clearShards,
    firstClearShards: serverReward?.firstClearShards ?? report.breakdown.firstClearShards,
    flawlessShards: serverReward?.flawlessShards ?? report.breakdown.flawlessShards,
    bossBounty: serverReward?.bossBounty ?? report.breakdown.bossBounty,
    combatShards: serverReward?.combatShards ?? report.breakdown.combatShards,
  };
  const isBoss = !!result.bossName;
  const bossColor = result.bossColor ?? '#fbbf24';

  return (
    <div className="overlay dim">
      <div className="panel clear-panel" ref={panelRef} tabIndex={-1}>
        {isBoss ? (
          <div className="boss-clear" style={{ '--boss-col': bossColor } as CSSProperties}>
            <span className="boss-clear-tag">
              {result.wasBoss ? 'LEVEL BOSS SLAIN' : 'MINI-BOSS SLAIN'} · FLOOR {result.wave}
            </span>
            <h2 className="boss-clear-title">{result.bossName} DEFEATED</h2>
            <em className="boss-clear-sub">{result.bossSub}</em>
          </div>
        ) : (
          <h2 className="panel-title record">FLOOR {result.wave} CLEARED!</h2>
        )}

        <div className="clear-sub">
          SCORE {fmt(result.score)} · WALLET <b>✦ {fmt(profile.shards)}</b>
        </div>

        {newHighScore && (
          <div className="guide-tip">
            <b>NEW HIGH SCORE</b>
            You beat your previous best score!
          </div>
        )}

        {isBoss && result.bossTip && (
          <div className="guide-tip">
            <b>LESSON</b>
            {result.bossTip}
          </div>
        )}

        <SkillUnlockReward skills={report.newSkills} onOpen={() => onOpenArmory('skills')} />

        <div className="reward-box">
          <div className="reward-total">
            <span>REWARDS EARNED</span>
            <b>+✦ {fmt(shownShards)}</b>
            {serverReward && <em className="server-verified">SERVER VERIFIED</em>}
          </div>
          <div className="reward-lines">
            <div>
              <span>Floor {result.wave} Clear</span>
              <b>+{b.clearShards} ✦</b>
            </div>
            {b.bossBounty > 0 && (
              <div className="hi">
                <span>{result.wasBoss ? 'Level Boss' : 'Mini-Boss'} Bounty</span>
                <b>+{b.bossBounty} ✦</b>
              </div>
            )}
            {b.firstClearShards > 0 && (
              <div className="hi">
                <span>Clear Bonus</span>
                <b>+{b.firstClearShards} ✦</b>
              </div>
            )}
            {b.flawlessShards > 0 && (
              <div className="hi">
                <span>Flawless (No Damage!)</span>
                <b>+{b.flawlessShards} ✦</b>
              </div>
            )}
            {(highScoreBonus ?? 0) > 0 && (
              <div className="hi">
                <span>High Score Bonus (NEW BEST!)</span>
                <b>+{highScoreBonus} ✦</b>
              </div>
            )}
            <div>
              <span>Combat Bounty ({result.kills} {result.kills === 1 ? 'kill' : 'kills'})</span>
              <b>+{b.combatShards} ✦</b>
            </div>
          </div>
        </div>

        {report.newlyUnlocked.length > 0 && (
          <div className="unlocked-ach-box">
            <span className="unlocked-ach-head">★ ACHIEVEMENTS UNLOCKED</span>
            {report.newlyUnlocked.map((a) => (
              <div key={a.id} className="unlocked-ach-item">
                <b>{a.name}</b>
                <span>{a.desc}</span>
                <em>+{a.reward} ✦</em>
              </div>
            ))}
          </div>
        )}

        <div className="stats">
          <Stat label="KILLS" value={String(result.kills)} />
          <Stat label="BEST CHAIN" value={`×${result.bestChain}`} />
          <Stat label="MAX MULT" value={`×${result.maxMult}`} />
          <Stat label="HITS TAKEN" value={result.damageTaken === 0 ? 'FLAWLESS' : String(result.damageTaken)} />
        </div>

        <div className="clear-footer">
          <div className="clear-actions">
            <button className="btn armory-cta" onClick={() => onOpenArmory('arrow')}>
              UPGRADE ARROW &amp; SKILLS
              {affordable > 0 && <span className="badge-dot">{affordable}</span>}
            </button>
            <button className="btn primary big" onClick={onNextFloor}>
              NEXT: FLOOR {nextF}
              {nextTag}
            </button>
          </div>

          <div className="btn-row">
            <button className="btn small" onClick={onMenu}>
              MENU
            </button>
            <button className="btn small" onClick={onReplay}>
              REPLAY FLOOR {result.wave}
            </button>
          </div>
          <p className="keys">SPACE / ENTER · advance to Floor {nextF}</p>
        </div>
      </div>
    </div>
  );
}

function GameOverScreen({
  result,
  report,
  profile,
  clears,
  playerName,
  syncNote,
  touch,
  newHighScore,
  highScoreBonus,
  serverReward,
  onRestart,
  onOpenArmory,
  onMenu,
}: {
  result: FloorResult;
  report: FloorOutcomeReport | null;
  profile: ProfileData;
  clears: ClearEntry[];
  playerName: string;
  syncNote: string | null;
  touch: boolean;
  newHighScore?: boolean;
  highScoreBonus?: number;
  serverReward?: cloud.RewardBreakdown;
  onRestart: () => void;
  onOpenArmory: (tab: ArmoryTab) => void;
  onMenu: () => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => { panelRef.current?.focus({ preventScroll: true }); }, [result.wave, result.victory]);
  const shown = useCountUp(result.score);
  const myClear = clears.find((e) => e.id === store.nameKey(playerName));
  const affordable = countAffordableActions(profile);
  const salvaged = serverReward?.total ?? report?.totalShardsGained ?? 0;
  const title = result.victory ? 'TOWER CONQUERED!' : `DEFEATED ON FLOOR ${result.wave}`;

  return (
    <div className="overlay dim">
      <div className="panel over-panel" ref={panelRef} tabIndex={-1}>
        <h2 className={`panel-title${result.victory ? ' record' : ''}`}>{title}</h2>
        <div className="over-score">{fmt(shown)}</div>
        <div className={`over-best${result.victory ? ' fresh' : ''}`}>
          {result.victory
            ? `ALL ${MAX_FLOOR} FLOORS CLEARED`
            : !playerName
              ? 'SET YOUR NAME IN HIGH SCORES'
              : myClear
                ? `YOUR BEST: FLOOR ${myClear.floor} CLEARED${newHighScore ? ' · NEW HIGH SCORE!' : ''}`
                : 'NO FLOORS CLEARED YET'}
        </div>

        {salvaged > 0 && (
          <div className="over-shards">
            SALVAGED <b>+{fmt(salvaged)} ✦</b> · WALLET <b>✦ {fmt(profile.shards)}</b>
            {serverReward && <em className="server-verified">SERVER VERIFIED</em>}
          </div>
        )}
        {serverReward && (
          <div className="reward-lines over-breakdown">
            {serverReward.clearShards > 0 && (
              <div><span>Floor {result.wave} Clear</span><b>+{serverReward.clearShards} ✦</b></div>
            )}
            {serverReward.bossBounty > 0 && (
              <div className="hi"><span>Boss Bounty</span><b>+{serverReward.bossBounty} ✦</b></div>
            )}
            {serverReward.firstClearShards > 0 && (
              <div className="hi"><span>Clear Bonus</span><b>+{serverReward.firstClearShards} ✦</b></div>
            )}
            {serverReward.flawlessShards > 0 && (
              <div className="hi"><span>Flawless</span><b>+{serverReward.flawlessShards} ✦</b></div>
            )}
            {serverReward.combatShards > 0 && (
              <div><span>Combat Bounty</span><b>+{serverReward.combatShards} ✦</b></div>
            )}
            {serverReward.achievementShards > 0 && (
              <div className="hi"><span>Achievements</span><b>+{serverReward.achievementShards} ✦</b></div>
            )}
          </div>
        )}
        {(highScoreBonus ?? 0) > 0 && (
          <div className="over-shards">
            HIGH SCORE BONUS <b>+{fmt(highScoreBonus ?? 0)} ✦</b>
          </div>
        )}

        {report && <SkillUnlockReward skills={report.newSkills} onOpen={() => onOpenArmory('skills')} />}

        {report && report.newlyUnlocked.length > 0 && (
          <div className="unlocked-ach-box">
            {report.newlyUnlocked.map((a) => (
              <div key={a.id} className="unlocked-ach-item">
                <b>★ {a.name}</b>
                <span>{a.desc}</span>
                <em>+{a.reward} ✦</em>
              </div>
            ))}
          </div>
        )}

        <div className="stats">
          <Stat label="REACHED" value={`${result.wave}/${MAX_FLOOR}`} />
          <Stat label="KILLS" value={String(result.kills)} />
          <Stat label="BEST CHAIN" value={`×${result.bestChain}`} />
          <Stat label="MAX MULT" value={`×${result.maxMult}`} />
        </div>

        <ClearsTable clears={clears} meName={playerName} limit={5} />
        {syncNote && <p className="sync-note">{syncNote}</p>}

        <div className="clear-footer">
          <div className="btn-row">
            <button className="btn" onClick={onMenu}>
              MENU
            </button>
            <button className="btn armory-cta" onClick={() => onOpenArmory('arrow')}>
              ARROW &amp; SKILLS
              {affordable > 0 && <span className="badge-dot">{affordable}</span>}
            </button>
            <button className="btn primary" onClick={onRestart}>
              {result.victory ? 'PLAY AGAIN' : `RETRY FLOOR ${result.wave}`}
            </button>
          </div>
          <p className="keys">
            {touch ? 'TAP RETRY TO GO AGAIN · MENU FOR HIGH SCORES' : 'SPACE / ENTER / R · instant retry'}
          </p>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- app

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const gameRef = useRef<Game | null>(null);
  const hudEls = useRef<HudElements>({});
  const [analysis, setAnalysis] = useState<adaptive.PlayAnalysis>(() => adaptive.loadAnalysis());
  const analysisRef = useRef<adaptive.PlayAnalysis>(analysis);
  const analysisPushTimer = useRef<number | null>(null);

  const [screen, setScreen] = useState<Screen>('title');
  const [clears, setClears] = useState<ClearEntry[]>(() => store.loadClears());
  const [playerName, setPlayerName] = useState<string>(() => store.loadSettings().name);
  const playerNameRef = useRef(playerName);
  const runTokenRef = useRef<cloud.RunToken | null>(null);
  const [bestScore, setBestScore] = useState<number>(() => store.loadSettings().bestScore);
  const [profile, setProfile] = useState<ProfileData>(() => store.loadProfile());
  const [startFloor, setStartFloor] = useState<number>(() => {
    const s = store.loadSettings();
    const p = store.loadProfile();
    return Math.max(1, Math.min(p.unlockedFloor, s.selectedFloor || 1));
  });
  const [currentFloor, setCurrentFloor] = useState<number>(1);
  const [muted, setMuted] = useState<boolean>(() => store.loadSettings().muted);
  const [touch, setTouch] = useState<boolean>(
    () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches,
  );
  const [fullscreen, setFullscreen] = useState(false);
  const [showScores, setShowScores] = useState(false);
  const [armoryModal, setArmoryModal] = useState<{ open: boolean; tab: ArmoryTab }>({ open: false, tab: 'arrow' });
  const [shopOpen, setShopOpen] = useState(false);
  const [guide, setGuide] = useState<{ open: boolean; first: boolean }>(() => {
    const seen = store.loadSettings().onboarded;
    return { open: !seen, first: !seen };
  });
  const [clearState, setClearState] = useState<{
    result: FloorResult;
    report: FloorOutcomeReport;
    newHighScore?: boolean;
    highScoreBonus?: number;
    serverReward?: cloud.RewardBreakdown;
  } | null>(null);
  const [overState, setOverState] = useState<{
    result: FloorResult;
    report: FloorOutcomeReport | null;
    newHighScore?: boolean;
    highScoreBonus?: number;
    serverReward?: cloud.RewardBreakdown;
  } | null>(null);
  const bestScoreRef = useRef<number>(store.loadSettings().bestScore);
  const [cloudState, setCloudState] = useState<cloud.CloudState>(cloud.cloudEnabled ? 'connecting' : 'local');
  const [authUser, setAuthUser] = useState<cloud.AuthUser | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authMsg, setAuthMsg] = useState<string | null>(null);
  const lastAuthId = useRef<string | null>(null);
  const [syncNote, setSyncNote] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [tamperFlag, setTamperFlag] = useState(0);
  const [runHistory, setRunHistory] = useState<cloud.RunHistoryEntry[]>([]);
  const [runHistoryTick, setRunHistoryTick] = useState(0);
  const [linkCode, setLinkCode] = useState<string | null>(null);
  const [linkExpiry, setLinkExpiry] = useState<number>(0);
  const [linkInput, setLinkInput] = useState('');
  const [linkBusy, setLinkBusy] = useState(false);
  const [linkMsg, setLinkMsg] = useState<string | null>(null);
  const refreshInFlight = useRef(false);
  const [error, setError] = useState<string | null>(null);

  // remember the selected floor across visits
  useEffect(() => {
    bestScoreRef.current = bestScore;
  }, [bestScore]);

  // Refresh the validated run list whenever the account panel opens.
  useEffect(() => {
    if (!accountOpen || !cloud.cloudEnabled) return;
    let active = true;
    void cloud
      .getRunHistory(8)
      .then((res) => {
        if (active && res.status === 'ok') setRunHistory(res.runs);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [accountOpen, runHistoryTick]);

  // A tampered cache is reset silently in storage; show it for a few seconds so
  // the player understands why their shards/levels changed.
  useEffect(() => {
    if (!saveNotice) return;
    const id = window.setTimeout(() => setSaveNotice(null), 8000);
    return () => window.clearTimeout(id);
  }, [saveNotice]);

  useEffect(() => {
    store.saveSettings({ ...store.loadSettings(), selectedFloor: startFloor });
  }, [startFloor]);

  const el = useCallback(
    (name: string) => (node: HTMLElement | null) => {
      hudEls.current[name] = node;
    },
    [],
  );

  /** Replaces the local cache and React state with the server's profile. */
  const applyServerPayload = useCallback((res: cloud.ServerProfileResult) => {
    if (res.status !== 'ok' || !res.profile) return false;
    const p = store.applyServerProfile({
      profile: res.profile,
      upgrades: res.upgrades,
      cacheKey: res.cacheKey,
    });
    const s = store.loadSettings();
    setBestScore(s.bestScore);
    setTamperFlag(typeof res.tamperFlag === 'number' ? res.tamperFlag : 0);
    setProfile(p);
    setStartFloor((prev) => Math.max(1, Math.min(p.unlockedFloor, prev || s.selectedFloor || 1)));
    gameRef.current?.syncProfile(p);
    if (gameRef.current) gameRef.current.best = s.bestScore;
    if (res.name) {
      const clean = store.cleanName(res.name);
      if (clean) {
        playerNameRef.current = clean;
        setPlayerName(clean);
        store.saveSettings({ ...store.loadSettings(), name: clean, named: true });
      }
    }
    return true;
  }, []);

  /** Pulls the authoritative profile. Used on load and after every server write. */
  const refreshServerProfile = useCallback(async (): Promise<boolean> => {
    if (!cloud.cloudEnabled) return false;
    try {
      const res = await cloud.getServerProfile();
      if (res.status === 'ok' && applyServerPayload(res)) {
        setCloudState('online');
        return true;
      }
      if (res.status === 'auth') setCloudState('offline');
    } catch {
      setCloudState('offline');
    }
    return false;
  }, [applyServerPayload]);

  /** Kept under the old name so every save point refetches the server truth. */
  const pushSaveNow = useCallback(async () => {
    await refreshServerProfile();
  }, [refreshServerProfile]);

  /** Persists the learned play profile and applies it to the live game. */
  const applyAnalysis = useCallback((next: adaptive.PlayAnalysis) => {
    const powered = adaptive.withPower(next, store.loadProfile());
    analysisRef.current = powered;
    setAnalysis(powered);
    adaptive.saveAnalysis(powered);
    gameRef.current?.syncAnalysis(powered);
  }, []);

  const pushAnalysisNow = useCallback(async (a?: adaptive.PlayAnalysis) => {
    if (!cloud.cloudEnabled) return;
    try {
      await cloud.pushPlayAnalysis(a ?? analysisRef.current);
    } catch {
      /* offline: the local analysis still adapts this session */
    }
  }, []);

  const schedulePushAnalysis = useCallback(() => {
    if (!cloud.cloudEnabled) return;
    if (analysisPushTimer.current) window.clearTimeout(analysisPushTimer.current);
    analysisPushTimer.current = window.setTimeout(() => {
      analysisPushTimer.current = null;
      void pushAnalysisNow();
    }, 1200);
  }, [pushAnalysisNow]);

  /** Folds one real attempt into the analysis and queues the cloud copy. */
  const recordAnalysis = useCallback((r: FloorResult, p: ProfileData) => {
    if (!r.telemetry) return;
    const next = adaptive.recordAttempt(analysisRef.current, r.telemetry, p);
    applyAnalysis(next);
    schedulePushAnalysis();
    void pushAnalysisNow(next);
  }, [applyAnalysis, schedulePushAnalysis]);

  /** Restores the account's learned play profile (guest accounts included). */
  const restorePlayAnalysis = useCallback(async () => {
    if (!cloud.cloudEnabled) return;
    try {
      const pulled = await cloud.pullPlayAnalysis();
      if (pulled.status === 'ok' && pulled.analysis) {
        applyAnalysis(adaptive.mergeAnalysis(analysisRef.current, pulled.analysis));
        setCloudState('online');
      }
    } catch {
      /* keep the local analysis */
    }
  }, [applyAnalysis]);

  const handleProfileChange = useCallback((next: ProfileData) => {
    // Optimistic UI only. The server action bridge reconciles this with the
    // authoritative profile a moment later.
    setProfile(next);
    gameRef.current?.syncProfile(next);
  }, []);

  const openArmory = useCallback((tab: ArmoryTab) => {
    audio.unlock();
    audio.click();
    setArmoryModal({ open: true, tab });
  }, []);

  const openGuide = useCallback(() => {
    audio.unlock();
    audio.click();
    setGuide({ open: true, first: false });
  }, []);

  const closeGuide = useCallback(() => {
    audio.unlock();
    audio.click();
    if (guide.first) store.saveSettings({ ...store.loadSettings(), onboarded: true });
    setGuide({ open: false, first: false });
  }, [guide.first]);

  const play = useCallback(() => {
    audio.unlock();
    audio.click();
    setShowScores(false);
    setArmoryModal({ open: false, tab: 'arrow' });
    gameRef.current?.startGame(startFloor, false);
  }, [startFloor]);

  const advanceNextFloor = useCallback(() => {
    audio.unlock();
    audio.click();
    setArmoryModal({ open: false, tab: 'arrow' });
    const g = gameRef.current;
    if (!g) return;
    setStartFloor(Math.min(MAX_FLOOR, g.wave + 1));
    g.nextFloor();
  }, []);

  const toggleMute = useCallback(() => {
    setMuted((m) => {
      const next = !m;
      audio.setMuted(next);
      store.saveSettings({ ...store.loadSettings(), muted: next });
      if (!next) {
        audio.unlock();
        audio.click();
      }
      return next;
    });
  }, []);

  const toggleFullscreen = useCallback(() => {
    const d = document;
    if (d.fullscreenElement) void d.exitFullscreen().catch(() => undefined);
    else if (d.documentElement.requestFullscreen) {
      void d.documentElement.requestFullscreen().catch(() => undefined);
    }
  }, []);

  const refreshBoard = useCallback(async () => {
    if (!cloud.cloudEnabled || refreshInFlight.current) return;
    refreshInFlight.current = true;
    try {
      const rows = await cloud.fetchBoard();
      const remote = fromCloud(rows);
      setClears((prev) => {
        // Keep only this device's current player as a pending local row; all
        // other rows come from the shared board so stale local data can't fake it.
        const mine = playerNameRef.current
          ? prev.find((e) => e.id === store.nameKey(playerNameRef.current))
          : undefined;
        return mergeClearLists(remote, mine ? [mine] : []);
      });
      setCloudState('online');
      setSyncNote(null);
    } catch {
      setCloudState('offline');
    } finally {
      refreshInFlight.current = false;
    }
  }, []);

  useEffect(() => {
    if (!cloud.cloudEnabled) return;
    void refreshBoard();
  }, [refreshBoard]);

  /** Loads the signed-in account's server profile, even before a name is claimed. */
  const restoreAccountSave = useCallback(async () => {
    const ok = await refreshServerProfile();
    if (!ok) return;
    setCloudState('online');
    setSyncNote('ACCOUNT CONNECTED · server profile loaded.');
  }, [refreshServerProfile]);

  useEffect(() => {
    if (!cloud.cloudEnabled) return;
    let active = true;
    const handle = (user: cloud.AuthUser | null) => {
      if (!active) return;
      setAuthUser(user);
      if (user && !user.anonymous && lastAuthId.current !== user.id) {
        lastAuthId.current = user.id;
        void restoreAccountSave();
      }
    };
    void cloud.getAuthUser().then(handle);
    const off = cloud.onAuthChange(handle);
    return () => {
      active = false;
      off();
    };
  }, [restoreAccountSave]);

  // Pull the learned play profile for whichever identity is active. This runs
  // for anonymous guests too, so their analysis survives reloads.
  useEffect(() => {
    if (!cloud.cloudEnabled) return;
    let active = true;
    let seen = '';
    const handle = (user: cloud.AuthUser | null) => {
      if (!active || !user || seen === user.id) return;
      seen = user.id;
      void restorePlayAnalysis();
    };
    void cloud.getAuthUser().then(handle);
    const off = cloud.onAuthChange(handle);
    return () => {
      active = false;
      off();
    };
  }, [restorePlayAnalysis]);

  const handleGoogleFailed = useCallback(
    (message: string) => {
      setAuthMsg(message);
      setAuthBusy(false);
      // The failure must be VISIBLE: close the welcome guide (a later overlay
      // can sit over the account panel) and open the account panel, which is
      // where the recovery actions live.
      setGuide({ open: false, first: false });
      setAccountOpen(true);
    },
    [],
  );

  const handleConnectGoogle = useCallback(async () => {
    if (authBusy) return;
    setAuthBusy(true);
    setAuthMsg(null);
    try {
      const p = store.loadProfile();
      const hasProgress = !!playerNameRef.current || p.unlockedFloor > 1 || p.clearedFloors.length > 0;
      const res = await cloud.connectGoogle(hasProgress);
      if (!res.ok) {
        handleGoogleFailed(res.message ?? 'Google sign-in is unavailable right now.');
      }
      // On success the browser redirects to Google and back.
    } catch {
      handleGoogleFailed('Google sign-in is unavailable right now.');
    }
  }, [authBusy, handleGoogleFailed]);

  /** Recovery: sign in as the Google account that already owns an old save.
   * Replaces this device's guest session/profile with that account's — only
   * used when the user explicitly asks to get an existing account back. */
  const handleSignInExistingGoogle = useCallback(async () => {
    if (authBusy) return;
    setAuthBusy(true);
    setAuthMsg(null);
    try {
      const res = await cloud.signInWithGoogle();
      if (!res.ok) {
        handleGoogleFailed(res.message ?? 'Google sign-in is unavailable right now.');
      }
      // On success the browser redirects to Google and back.
    } catch {
      handleGoogleFailed('Google sign-in is unavailable right now.');
    }
  }, [authBusy, handleGoogleFailed]);

  const handleSignOut = useCallback(async () => {
    if (authBusy) return;
    setAuthBusy(true);
    try {
      await cloud.signOutAccount();
      lastAuthId.current = null;
      setAuthUser(null);
      setAuthMsg('Signed out. Local progress stays on this device.');
      setSyncNote('SIGNED OUT · local save only.');
    } catch {
      setAuthMsg('Could not sign out. Try again.');
    } finally {
      setAuthBusy(false);
    }
  }, [authBusy]);

  const handleSyncNow = useCallback(async () => {
    if (authBusy) return;
    setAuthBusy(true);
    setAuthMsg(null);
    try {
      await restoreAccountSave();
      await pushSaveNow();
      setAuthMsg('Progress synced to your Google account.');
    } catch {
      setAuthMsg('Could not reach cloud save. Try again.');
    } finally {
      setAuthBusy(false);
    }
  }, [authBusy, restoreAccountSave, pushSaveNow]);

  // Boot: finish a returning Google OAuth exchange first, verify the signed
  // local cache, then replace it with server truth. A console edit fails the
  // signature, is reset, and is reported server-side.
  useEffect(() => {
    if (!cloud.cloudEnabled) return;
    void (async () => {
      const oauth = await cloud.completeOAuthReturn();
      // completeOAuthReturn() resolves {ok:true} for a plain visit with no
      // OAuth return at all — only act when there really was a returning
      // redirect. The guide/onboarded flag must NOT be touched otherwise:
      // doing so hid the first-visit welcome guide (and its SERVER VERIFIED /
      // SAVE FLAGS legend) from every brand-new player.
      if (oauth.returned) {
        if (oauth.ok) {
          // A completed Google return must never leave the first-visit welcome
          // guide covering the title/account state — dismiss it for good here.
          store.saveSettings({ ...store.loadSettings(), onboarded: true });
          setGuide({ open: false, first: false });
        } else {
          // Same visibility rule on failure: no guide overlay in front of the
          // account panel that explains what happened and how to recover.
          store.saveSettings({ ...store.loadSettings(), onboarded: true });
          setGuide({ open: false, first: false });
          setAuthMsg(oauth.message ?? 'Google sign-in did not complete. Please try again.');
          setAccountOpen(true);
        }
      }
      const ok = await store.verifyServerCache();
      if (!ok) {
        setSaveNotice('SAVE INVALID · local edits were discarded and your server profile was reloaded.');
        setSyncNote('SAVE INVALID · the local cache was edited and has been reset.');
        await cloud.flagTamper('local profile signature mismatch');
      }
      await refreshServerProfile();
    })();
  }, [refreshServerProfile]);

  // Every local purchase/equip is mirrored to the server, which re-checks the
  // cost. Its profile replaces the optimistic local copy.
  useEffect(() => {
    if (!cloud.cloudEnabled) {
      store.setServerActionHandler(null);
      return;
    }
    store.setServerActionHandler((action) => {
      void (async () => {
        try {
          const res =
            action.kind === 'equip'
              ? await cloud.equipItem(action.id)
              : action.kind === 'item'
                ? await cloud.buyItem(action.id)
                : await cloud.buyUpgrade(action.id);
          if (res.status === 'ok') {
            applyServerPayload(res);
            setCloudState('online');
          } else if (res.status === 'invalid' || res.status === 'rate') {
            await refreshServerProfile();
            setSyncNote('SERVER REJECTED THAT CHANGE · your wallet is unchanged.');
          }
        } catch {
          /* offline practice: local cache is not authoritative */
        }
      })();
    });
    return () => store.setServerActionHandler(null);
  }, [applyServerPayload, refreshServerProfile]);

  useEffect(() => {
    if (!showScores || !cloud.cloudEnabled) return;
    void refreshBoard();
    const id = window.setInterval(() => void refreshBoard(), 15000);
    return () => window.clearInterval(id);
  }, [showScores, refreshBoard]);

  const handleDevTools = useCallback(() => {
    if (!DEV_TOOLS_ENABLED) return;
    void import('./game/devtools').then(({ applyDevTools }) => {
      const { profile: next, settings } = applyDevTools();
      setProfile(next);
      setBestScore(settings.bestScore);
      setStartFloor(Math.max(1, Math.min(MAX_FLOOR, settings.selectedFloor || MAX_FLOOR)));
      gameRef.current?.syncProfile(next);
      setSyncNote('DEV TOOLS · max local save loaded. Cloud data was not changed.');
    });
  }, []);

  const beginRun = useCallback((floor: number) => {
    runTokenRef.current = null;
    if (!cloud.cloudEnabled) return;
    void cloud.startRun(floor).then((token) => {
      if (token && token.floor === floor) runTokenRef.current = token;
    });
  }, []);

  /** Submits the finished run. The server validates it and computes the payout. */
  const submitRun = useCallback(async (proof: cloud.RunProof) => {
    if (!cloud.cloudEnabled) return;
    try {
      const res = await cloud.finishRun(proof.runToken, proof.result);
      if (runTokenRef.current?.token === proof.runToken) runTokenRef.current = null;
      if (res.status === 'ok') {
        applyServerPayload(res);
        if (res.breakdown) {
          const serverReward = res.breakdown;
          setClearState((prev) =>
            prev && prev.result.wave === proof.floor ? { ...prev, serverReward } : prev,
          );
          setOverState((prev) =>
            prev && prev.result.wave === proof.floor ? { ...prev, serverReward } : prev,
          );
        }
        // Keep an open account panel current after a submitted run.
        setRunHistoryTick((n) => n + 1);
        setCloudState('online');
        setSyncNote(null);
        void refreshBoard();
      } else if (res.status === 'invalid' || res.status === 'rate') {
        await refreshServerProfile();
        setSyncNote('RUN NOT ACCEPTED · the server profile is unchanged.');
      } else if (res.status === 'auth') {
        setCloudState('offline');
        setSyncNote('SIGN-IN REQUIRED · this run was offline practice only.');
      }
    } catch {
      setCloudState('offline');
      setSyncNote('OFFLINE · this run was offline practice only.');
    }
  }, [applyServerPayload, refreshServerProfile]);

  /** Claims the name on the shared board (when configured) and saves it locally. */
  const savePlayerName = useCallback(async (raw: string): Promise<SaveNameResult> => {
    const clean = store.cleanName(raw);
    if (!clean || clean.length < 3) return { ok: false, message: 'Use 3–16 letters, numbers or underscores.' };
    audio.unlock();
    audio.click();

    let warning: string | null = null;
    if (cloud.cloudEnabled) {
      try {
        const status = await cloud.claimName(clean);
        if (status === 'taken') {
          return { ok: false, message: 'That name is already claimed. Pick another.' };
        }
        if (status === 'full') {
          return { ok: false, message: 'The shared board is full · 1,000 names are claimed.' };
        }
        if (status === 'invalid') {
          return { ok: false, message: 'Use 3–16 letters, numbers or underscores.' };
        }
        if (status === 'ok') {
          setCloudState('online');
          // The server profile is authoritative. Offline local floors are never
          // bulk-published just because a name was claimed.
          await refreshServerProfile();
        } else if (status === 'auth') {
          setCloudState('offline');
          warning = 'Shared sign-in is unavailable; this name is saved on this device only.';
        } else {
          warning = 'The shared board did not confirm this name; saved on this device.';
        }
      } catch {
        setCloudState('offline');
        warning = 'Offline · the name is saved on this device and will sync later.';
      }
    }

    playerNameRef.current = clean;
    setPlayerName(clean);
    store.saveSettings({ ...store.loadSettings(), name: clean, named: true });
    const mine = store.loadClears().find((e) => e.id === store.nameKey(clean));
    if (mine) setClears((prev) => mergeClearLists(prev, [mine]));
    setSyncNote(warning);
    return warning ? { ok: true, warning: true, message: warning } : { ok: true };
  }, [refreshServerProfile]);

  /** Bank an abandoned attempt exactly once: kills, motes, Shards and the best score. */
  const commitRunSnapshot = useCallback(() => {
    const g = gameRef.current;
    if (!g) return;
    const snap = g.takeQuitSnapshot();
    if (!snap) return;
    const report = store.commitFloorOutcome({
      floor: snap.wave,
      cleared: false,
      flawless: false,
      wasBoss: snap.wasBoss,
      wasMiniBoss: snap.wasMiniBoss,
      kills: snap.kills,
      motes: snap.motes,
      slicedBullets: snap.slicedBullets,
      bestChain: snap.bestChain,
      maxMult: snap.maxMult,
    });
    const nextBest = store.recordBestScore(snap.score);
    setBestScore(nextBest);
    setProfile(report.profile);
    g.syncProfile(report.profile);
    recordAnalysis(snap, report.profile);
    void pushAnalysisNow();
    g.best = nextBest;
    const token = runTokenRef.current;
    if (token && token.floor === snap.wave) {
      void submitRun({
        runToken: token.token,
        floor: snap.wave,
        result: {
          cleared: false,
          flawless: false,
          wasBoss: snap.wasBoss,
          wasMiniBoss: snap.wasMiniBoss,
          kills: snap.kills,
          motes: snap.motes,
          slicedBullets: snap.slicedBullets,
          bestChain: snap.bestChain,
          maxMult: snap.maxMult,
          score: snap.score,
          damageTaken: snap.damageTaken,
          bossDamage: snap.bossDamage,
        },
      });
    }
  }, [submitRun]);

  // boot the game once
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const settings = store.loadSettings();
    audio.setMuted(settings.muted);
    const hud = new Hud();
    hud.bind(hudEls.current);

    let game: Game;
    try {
      game = new Game(canvas, audio, hud, settings.tutorial);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start the game.');
      return;
    }
    game.best = store.loadSettings().bestScore;
    gameRef.current = game;
    game.onScreen = (s) => {
      setScreen(s);
      if (s === 'briefing' && game.briefingFloor !== null) setCurrentFloor(game.briefingFloor);
    };
    game.onFloor = (f) => {
      setCurrentFloor(f);
      beginRun(f);
    };
    game.onTutorialDone = () => store.saveSettings({ ...store.loadSettings(), tutorial: true });
    game.onRunAbandoned = commitRunSnapshot;

    game.onFloorClear = (r) => {
      const report = store.commitFloorOutcome({
        floor: r.wave,
        cleared: true,
        flawless: r.damageTaken === 0,
        wasBoss: r.wasBoss,
        wasMiniBoss: r.wasMiniBoss,
        kills: r.kills,
        motes: r.motes,
        slicedBullets: r.slicedBullets,
        bestChain: r.bestChain,
        maxMult: r.maxMult,
      });
      if (report.newlyUnlocked.length > 0) audio.record();
      setProfile(report.profile);
      setStartFloor(Math.min(MAX_FLOOR, r.wave + 1));
      game.syncProfile(report.profile);
      recordAnalysis(r, report.profile);
      const oldBest = bestScoreRef.current;
      const nextBest = store.recordBestScore(r.score);
      const isNewHighScore = r.score > oldBest;
      setBestScore(nextBest);
      game.best = nextBest;
      // Rewards are server-computed; the client does not add currency here.
      const highScoreBonus = 0;
      const name = playerNameRef.current;
      if (name) {
        const entry = store.recordClear(name, r.wave).entry;
        if (entry) setClears((prev) => mergeClearLists(prev, [entry]));
      }
      const token = runTokenRef.current;
      if (token && token.floor === r.wave) {
        void submitRun({
          runToken: token.token,
          floor: r.wave,
          result: {
            cleared: true,
            flawless: r.damageTaken === 0,
            wasBoss: r.wasBoss,
            wasMiniBoss: r.wasMiniBoss,
            kills: r.kills,
            motes: r.motes,
            slicedBullets: r.slicedBullets,
            bestChain: r.bestChain,
            maxMult: r.maxMult,
            score: r.score,
            damageTaken: r.damageTaken,
            bossDamage: r.bossDamage,
          },
        });
      }
      setClearState({ result: r, report, newHighScore: isNewHighScore, highScoreBonus });
    };

    game.onGameOver = (r) => {
      const report = store.commitFloorOutcome({
        floor: r.wave,
        cleared: r.cleared,
        flawless: r.cleared && r.damageTaken === 0,
        wasBoss: r.wasBoss,
        wasMiniBoss: r.wasMiniBoss,
        kills: r.kills,
        motes: r.motes,
        slicedBullets: r.slicedBullets,
        bestChain: r.bestChain,
        maxMult: r.maxMult,
      });
      setProfile(report.profile);
      game.syncProfile(report.profile);
      recordAnalysis(r, report.profile);

      const oldBest = bestScoreRef.current;
      const nextBest = store.recordBestScore(r.score);
      const isNewHighScore = r.score > oldBest;
      setBestScore(nextBest);
      game.best = nextBest;
      // Rewards are server-computed; the client does not add currency here.
      const highScoreBonus = 0;
      const name = playerNameRef.current;
      if (name && r.cleared) {
        const entry = store.recordClear(name, r.wave).entry;
        if (entry) setClears((prev) => mergeClearLists(prev, [entry]));
      }
      const token = runTokenRef.current;
      if (token && token.floor === r.wave) {
        void submitRun({
          runToken: token.token,
          floor: r.wave,
          result: {
            cleared: r.cleared,
            flawless: r.cleared && r.damageTaken === 0,
            wasBoss: r.wasBoss,
            wasMiniBoss: r.wasMiniBoss,
            kills: r.kills,
            motes: r.motes,
            slicedBullets: r.slicedBullets,
            bestChain: r.bestChain,
            maxMult: r.maxMult,
            score: r.score,
            damageTaken: r.damageTaken,
            bossDamage: r.bossDamage,
          },
        });
      }
      setOverState({ result: r, report, newHighScore: isNewHighScore, highScoreBonus });
      if (r.victory) audio.record();
    };

    game.input.onTouchMode = () => setTouch(true);
    if (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches) game.input.isTouch = true;
    if (new URLSearchParams(window.location.search).has('debug')) {
      (window as unknown as { __glint?: Game }).__glint = game;
    }
    game.start();

    const onResize = () => game.resize();
    const onBlur = () => game.pause();
    const onVisibility = () => {
      if (document.hidden) game.pause();
    };
    const onFullscreenChange = () => setFullscreen(!!document.fullscreenElement);
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    window.addEventListener('blur', onBlur);
    window.addEventListener('pagehide', commitRunSnapshot);
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('fullscreenchange', onFullscreenChange);
    void document.fonts?.load('700 16px Oxanium');
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('pagehide', commitRunSnapshot);
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      game.destroy();
      gameRef.current = null;
    };
  }, [submitRun, commitRunSnapshot]);

  // menu hotkeys
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      const code = e.code;
      const confirm = code === 'Enter' || code === 'Space';

      if (guide.open) {
        if (code === 'Escape' || confirm) {
          e.preventDefault();
          closeGuide();
        }
        return;
      }

      if (shopOpen) {
        if (code === 'Escape') {
          e.preventDefault();
          setShopOpen(false);
        }
        return;
      }

      if (armoryModal.open) {
        if (code === 'Escape') {
          e.preventDefault();
          setArmoryModal((m) => ({ ...m, open: false }));
        }
        return;
      }

      if (tag === 'BUTTON' && confirm) return;
      if (code === 'KeyM') {
        toggleMute();
        return;
      }
      if (code === 'KeyF') {
        toggleFullscreen();
        return;
      }
      const g = gameRef.current;
      if (!g) return;
      if (screen === 'title') {
        if (confirm) {
          e.preventDefault();
          play();
        }
      } else if (screen === 'briefing') {
        if (confirm) {
          e.preventDefault();
          g.beginBossFight();
        } else if (code === 'Escape') {
          g.toTitle();
        }
      } else if (screen === 'paused') {
        if (confirm) {
          e.preventDefault();
          g.resume();
        } else if (code === 'KeyQ') {
          g.toTitle();
        }
      } else if (screen === 'floorclear') {
        if (confirm) {
          e.preventDefault();
          advanceNextFloor();
        } else if (code === 'Escape') {
          g.toTitle();
        }
      } else if (screen === 'gameover') {
        if (confirm) {
          e.preventDefault();
          g.restart();
        } else if (code === 'Escape') {
          g.toTitle();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [screen, guide.open, shopOpen, armoryModal.open, closeGuide, play, advanceNextFloor, toggleMute, toggleFullscreen]);

  const generateLinkCodeHandler = useCallback(async () => {
    if (!playerName) return;
    setLinkBusy(true);
    setLinkMsg(null);
    try {
      // Flush the latest progress before issuing the code so the other device
      // restores current state, not a stale snapshot.
      await pushSaveNow();
      const res = await cloud.generateLinkCode(playerName);
      if (res.ok && res.code) {
        setLinkCode(res.code);
        setLinkExpiry(Date.now() + (res.expiresIn ?? 300) * 1000);
        setLinkMsg('Enter this code on your other device within 5 minutes.');
      } else {
        setLinkMsg(res.message ?? 'Could not generate a code.');
      }
    } catch {
      setLinkMsg('Could not generate a code.');
    } finally {
      setLinkBusy(false);
    }
  }, [playerName, pushSaveNow]);

  const claimLinkCodeHandler = useCallback(async () => {
    const code = linkInput.trim().toUpperCase();
    if (!/^[A-F0-9]{16}$/.test(code)) {
      setLinkMsg('Enter the 16-character code shown on the other device.');
      return;
    }
    setLinkBusy(true);
    setLinkMsg(null);
    try {
      const res = await cloud.claimViaCode(code);
      if (!res.ok || !res.name) {
        setLinkMsg(res.message ?? 'Could not claim that code.');
        return;
      }
      const clean = store.cleanName(res.name);
      playerNameRef.current = clean;
      setPlayerName(clean);
      store.saveSettings({ ...store.loadSettings(), name: clean, named: true });
      await refreshServerProfile();
      void refreshBoard();
      setLinkInput('');
      setLinkCode(null);
      setLinkMsg(`Linked to ${clean}. Progress restored.`);
      setCloudState('online');
    } catch {
      setLinkMsg('Could not claim that code.');
    } finally {
      setLinkBusy(false);
    }
  }, [linkInput, refreshServerProfile, refreshBoard]);

  const hudOn = screen === 'playing' || screen === 'paused' || screen === 'dying';
  const hasEquippedSkill = !!profile.equippedUltimate;
  const briefing = screen === 'briefing' ? getBossEncounter(gameRef.current?.briefingFloor ?? 0) : undefined;

  return (
    <div className="app" onContextMenu={(e) => e.preventDefault()}>
      <canvas ref={canvasRef} className="game-canvas" />
      <div className="vignette" />
      {saveNotice && (
        <div className="save-banner" role="status" aria-live="polite">
          {saveNotice}
        </div>
      )}

      {/* in-game HUD: always mounted so the game loop writes to it directly */}
      <div className={`hud${hudOn ? ' on' : ''}`}>
        <div className="hud-l">
          <div className="hud-row">
            <div className="lives" ref={el('lives')}>
              {Array.from({ length: 11 }, (_, idx) => (
                <span key={idx} className={`life${idx < 3 ? ' shown on' : ''}`}>
                  <DartIcon />
                </span>
              ))}
            </div>
            <div className="shield" ref={el('shield')}>
              <ShieldIcon />
            </div>
          </div>
          <div className="dash" ref={el('dash')}>
            {Array.from({ length: 5 }, (_, idx) => (
              <span key={idx} className={`pip ready${idx < 3 ? ' shown' : ''}`}>
                <i />
              </span>
            ))}
          </div>
          <div className="wave" ref={el('wave')} />
          <div className="sector" ref={el('sector')} />
          <div className="floor-prog" ref={el('floorProg')}>
            <span className="floor-prog-bar">
              <i ref={el('floorFill')} />
            </span>
            <em ref={el('foes')}>0 LEFT</em>
          </div>
        </div>

        <div className="hud-c">
          <div className="score" ref={el('score')}>
            0
          </div>
          <div className="mult idle" ref={el('multWrap')}>
            <span className="mult-n" ref={el('mult')}>
              ×1
            </span>
            <span className="mult-bars">
              <i className="combo" ref={el('multBar')} />
              <i className="heat" ref={el('heatBar')} />
            </span>
          </div>
          <div className="best">
            BEST <b ref={el('best')}>0</b> · <em className="hud-shards" ref={el('shards')}>✦ 0</em>
          </div>
          <div className="boss-bar" ref={el('bossWrap')}>
            <div className="boss-bar-head">
              <em ref={el('bossTag')}>BOSS</em>
              <b ref={el('bossName')}>BOSS</b>
              <span className="boss-armor-pill">ARMOR</span>
            </div>
            <div className="boss-bar-track">
              <i ref={el('bossFill')} />
            </div>
          </div>
        </div>

        <div className="hud-r">
          <div className="hud-btns">
            <button
              className="icon-btn"
              tabIndex={-1}
              onPointerDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.currentTarget.blur();
                toggleMute();
              }}
              aria-label={muted ? 'Unmute sound' : 'Mute sound'}
            >
              <SoundIcon off={muted} />
            </button>
            <button
              className="icon-btn"
              tabIndex={-1}
              onPointerDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.currentTarget.blur();
                gameRef.current?.togglePause();
              }}
              aria-label="Pause"
            >
              <PauseIcon />
            </button>
          </div>

          {/* Clickable Active Skill pill on desktop */}
          {!touch && (
            <button
              className="skill-hud"
              ref={el('skillHud')}
              tabIndex={-1}
              onPointerDown={(e) => {
                e.preventDefault();
                gameRef.current?.castSkill();
              }}
              title="Unleash Ultimate (E / Q / Right-Click)"
            >
              <div className="skill-hud-top">
                <b ref={el('skillName')}>SKILL</b>
                <em ref={el('skillState')}>READY [E]</em>
              </div>
              <span className="skill-hud-bar">
                <i ref={el('skillFill')} />
              </span>
            </button>
          )}

          <div className="pw" ref={el('pw')}>
            <div className="pw-item pw-magnet">
              <span>MAGNET</span>
              <b>
                <i />
              </b>
            </div>
            <div className="pw-item pw-frenzy">
              <span>FRENZY</span>
              <b>
                <i />
              </b>
            </div>
            <div className="pw-item pw-chrono">
              <span>CHRONO</span>
              <b>
                <i />
              </b>
            </div>
          </div>
        </div>
      </div>

      <div className={`hint${hudOn ? ' vis' : ''}`} ref={el('hint')} />

      {/* Touch action buttons: Active Skill + Dash */}
      <button
        className={`skill-btn${touch && screen === 'playing' && hasEquippedSkill ? ' on' : ''}`}
        ref={el('skillBtn')}
        tabIndex={-1}
        aria-label="Unleash Ultimate"
        onPointerDown={(e) => {
          e.preventDefault();
          gameRef.current?.castSkill();
        }}
      >
        <span ref={el('skillBtnText')}>SKILL</span>
      </button>

      <button
        className={`dash-btn${touch && screen === 'playing' ? ' on' : ''}`}
        ref={el('dashBtn')}
        tabIndex={-1}
        aria-label="Dash"
        onPointerDown={(e) => {
          e.preventDefault();
          gameRef.current?.dash();
        }}
      >
        <span ref={el('dashBtnCount')}>3</span>
        <em>DASH</em>
      </button>

      {/* Virtual movement joystick for touch play */}
      {touch && screen === 'playing' && (
        <div
          className="joy-base"
          onPointerDown={(e) => {
            e.preventDefault();
            try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* not critical */ }
            const r = e.currentTarget.getBoundingClientRect();
            const cx = r.left + r.width / 2;
            const cy = r.top + r.height / 2;
            (e.currentTarget as any)._joyCx = cx;
            (e.currentTarget as any)._joyCy = cy;
            (e.currentTarget as any)._joyPid = e.pointerId;
            const dx = e.clientX - cx;
            const dy = e.clientY - cy;
            const max = 46;
            const d = Math.hypot(dx, dy) || 1;
            const s = d > max ? max / d : 1;
            const kx = (dx * s) / max;
            const ky = (dy * s) / max;
            const knob = (e.currentTarget as any)._knob as HTMLDivElement | null;
            if (knob) knob.style.transform = `translate(${dx * s}px, ${dy * s}px)`;
            const g = gameRef.current;
            if (g) {
              g.input.joyX = kx;
              g.input.joyY = ky;
              g.input.joyActive = d > 6;
            }
          }}
          onPointerMove={(e) => {
            const t = e.currentTarget as any;
            if (t._joyPid !== e.pointerId) return;
            e.preventDefault();
            const cx = t._joyCx as number;
            const cy = t._joyCy as number;
            const dx = e.clientX - cx;
            const dy = e.clientY - cy;
            const max = 46;
            const d = Math.hypot(dx, dy) || 1;
            const s = d > max ? max / d : 1;
            const kx = (dx * s) / max;
            const ky = (dy * s) / max;
            const knob = t._knob as HTMLDivElement | null;
            if (knob) knob.style.transform = `translate(${dx * s}px, ${dy * s}px)`;
            const g = gameRef.current;
            if (g) {
              g.input.joyX = kx;
              g.input.joyY = ky;
              g.input.joyActive = d > 6;
            }
          }}
          onPointerUp={(e) => {
            const t = e.currentTarget as any;
            if (t._joyPid !== e.pointerId) return;
            t._joyPid = null;
            const knob = t._knob as HTMLDivElement | null;
            if (knob) knob.style.transform = 'translate(0px, 0px)';
            const g = gameRef.current;
            if (g) {
              g.input.joyX = 0;
              g.input.joyY = 0;
              g.input.joyActive = false;
            }
          }}
          onPointerCancel={(e) => {
            const t = e.currentTarget as any;
            t._joyPid = null;
            const knob = t._knob as HTMLDivElement | null;
            if (knob) knob.style.transform = 'translate(0px, 0px)';
            const g = gameRef.current;
            if (g) {
              g.input.joyX = 0;
              g.input.joyY = 0;
              g.input.joyActive = false;
            }
          }}
        >
          <div
            className="joy-knob"
            ref={(node) => {
              const base = (node?.parentElement as any);
              if (base) base._knob = node;
            }}
          />
        </div>
      )}

      {screen === 'title' && !armoryModal.open && (
        <TitleScreen
          touch={touch}
          muted={muted}
          fullscreen={fullscreen}
          clears={clears}
          playerName={playerName}
          bestScore={bestScore}
          profile={profile}
          startFloor={startFloor}
          showScores={showScores}
          shared={cloud.cloudEnabled}
          cloudState={cloudState}
          authUser={authUser}
          syncNote={syncNote}
          onChangeStartFloor={setStartFloor}
          onPlay={play}
          onOpenArmory={openArmory}
          onOpenShop={() => setShopOpen(true)}
          onOpenHowTo={openGuide}
          onToggleScores={() => {
            audio.unlock();
            audio.click();
            setShowScores((s) => !s);
          }}
          onSaveName={savePlayerName}
          onOpenAccount={() => {
            audio.unlock();
            audio.click();
            setAuthMsg(null);
            setAccountOpen(true);
          }}
          onRefresh={() => void refreshBoard()}
          onMute={toggleMute}
          onFullscreen={toggleFullscreen}
          onDevTools={handleDevTools}
          onGenerateLinkCode={() => void generateLinkCodeHandler()}
          onClaimLinkCode={() => void claimLinkCodeHandler()}
          linkCode={linkCode}
          linkExpiry={linkExpiry}
          linkInput={linkInput}
          setLinkInput={setLinkInput}
          linkBusy={linkBusy}
          linkMsg={linkMsg}
        />
      )}

      {accountOpen && (
        <div className="overlay dim" onClick={() => setAccountOpen(false)}>
          <div className="panel narrow account-panel" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Account">
            <h2 className="panel-title">ACCOUNT</h2>
            {cloud.cloudEnabled && (
              <p className={`tamper-state${tamperFlag > 0 ? ' flagged' : ''}`}>
                {tamperFlag === 0
                  ? 'SECURITY · 0/3 SAVE FLAGS · NO LOCAL EDITS LOGGED.'
                  : tamperFlag < 3
                    ? `SECURITY · ${tamperFlag}/3 SAVE FLAGS · LOCAL EDITS ARE RATE-LIMITED.`
                    : `SECURITY · ${tamperFlag}/3 SAVE FLAGS · LEADERBOARD ROW HIDDEN AND WRITES THROTTLED.`}
              </p>
            )}
            {cloud.cloudEnabled && tamperFlag >= 3 && (
              <p className="tamper-detail">
                Your leaderboard row is hidden and server writes are throttled to 3 per minute.
                This happens after 3 detected save edits. Contact support if this was not you.
              </p>
            )}
            {cloud.cloudEnabled && tamperFlag > 0 && (
              <p className="tamper-review">
                To request a review, contact support with your account ID:
                <b>{authUser?.id ?? 'unknown'}</b>
              </p>
            )}
            {!cloud.cloudEnabled ? (
              <p className="keys">Cloud save is not configured for this build.</p>
            ) : authUser && !authUser.anonymous ? (
              <>
                <p className="panel-sub">SIGNED IN WITH GOOGLE</p>
                <div className="account-email">{authUser.email ?? authUser.name ?? 'Google account'}</div>
                <p className="keys">Your floors, shards, skills and skins are stored in this account and restore on any device.</p>
                <p className="keys">PLAY ANALYSIS · {adaptive.describeAnalysis(analysis)}</p>
                {authMsg && <p className="name-hint">{authMsg}</p>}
                <div className="btn-col">
                  <button className="btn primary" disabled={authBusy} onClick={() => void handleSyncNow()}>
                    {authBusy ? 'SYNCING…' : 'SYNC NOW'}
                  </button>
                  <button className="btn" disabled={authBusy} onClick={() => void handleSignOut()}>
                    SIGN OUT
                  </button>
                  <button className="btn ghost" onClick={() => setAccountOpen(false)}>
                    CLOSE
                  </button>
                </div>
                <p className="keys">Board name: {playerName || 'not set — choose one in HIGH SCORES.'}</p>
              </>
            ) : (
              <>
                <p className="panel-sub">SAVE YOUR PROGRESS</p>
                <p className="keys">
                  CONTINUE WITH GOOGLE links your guest progress on this device to Google. Lost your device or cleared your
                  storage? Sign in to your EXISTING Google account instead to get your old save back.
                </p>
                {authMsg && <p className="name-hint error">{authMsg}</p>}
                <p className="keys">PLAY ANALYSIS · {adaptive.describeAnalysis(analysis)}</p>
                <div className="btn-col">
                  <button className="btn primary big" disabled={authBusy} onClick={() => void handleConnectGoogle()}>
                    {authBusy ? 'CONNECTING…' : 'CONTINUE WITH GOOGLE'}
                  </button>
                  <button className="btn" disabled={authBusy} onClick={() => void handleSignInExistingGoogle()}>
                    SIGN IN TO EXISTING GOOGLE ACCOUNT
                  </button>
                  <button className="btn" disabled={authBusy} onClick={() => setAccountOpen(false)}>
                    CONTINUE AS GUEST
                  </button>
                </div>
                <p className="keys">
                  Guest progress stays on this device only. Signing in to an existing account replaces this device's guest
                  session with that account's save.
                </p>
              </>
            )}
            {runHistory.length > 0 && (
              <div className="run-history">
                <span className="run-history-head">RECENT VALIDATED RUNS</span>
                {runHistory.map((r, i) => (
                  <div key={`${r.at}-${r.floor}-${i}`} className={`run-history-row${r.cleared ? ' clear' : ''}`}>
                    <span>
                      F{r.floor}
                      {r.at > 0 && <i>{timeAgo(r.at)}</i>}
                    </span>
                    <b>{r.cleared ? 'CLEAR' : 'LOST'}</b>
                    <em>+{fmt(r.reward)} ✦</em>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {shopOpen && (
        <div className="modal-backdrop" style={{ zIndex: 10 }} onClick={() => setShopOpen(false)}>
          <div className="modal shop-modal" style={{ zIndex: 11 }} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Shop">
            <h2>SHOP</h2>
            <p className="shop-note">Defeat bosses to earn cores and unlock skins. Cores: {profile.shopCurrency}</p>
            <div className="shop-grid">
              {SKINS.map((skin) => (
                <div key={skin.id} className="shop-item">
                  <SkinPreview skin={skin} />
                  <b>{skin.name}</b>
                  <span>{skin.cost} CORES · {skin.ultimateId.replace('ult_', '').toUpperCase()} ULTIMATE</span>
                  {!profile.ownedSkins.includes(skin.id) && skin.unlockBosses > 0 && (
                    <small>Unlocks after {skin.unlockBosses} boss clears</small>
                  )}
                  <button
                    className="btn small"
                    disabled={
                      !profile.ownedSkins.includes(skin.id) &&
                      (profile.shopCurrency < skin.cost || (skin.unlockBosses > (profile.stats?.bossKills ?? 0)))
                    }
                    onClick={() => {
                      const result = profile.ownedSkins.includes(skin.id)
                        ? store.equipSkin(skin.id)
                        : store.buySkin(skin.id);
                      if (result.ok) handleProfileChange(result.profile);
                    }}
                  >
                    {profile.ownedSkins.includes(skin.id) ? (profile.skin === skin.id ? 'EQUIPPED' : 'EQUIP') : 'BUY'}
                  </button>
                </div>
              ))}
              {[
                { id: 'rift_step', name: 'Rift Step Tome', cost: 10 },
                { id: 'quantum_guard', name: 'Quantum Guard Tome', cost: 12 },
                { id: 'iron_will', name: 'Iron Will Tome', cost: 14 },
                { id: 'abyss_heart', name: 'Abyss Heart Tome', cost: 20 },
              ].map((item) => (
                <div key={item.id} className="shop-item">
                  <b>{item.name}</b>
                  <span>{item.cost} CORES</span>
                  <button
                    className="btn small"
                    disabled={profile.shopCurrency < item.cost || profile.skills[item.id as SkillId] > 0}
                    onClick={() => {
                      const result = store.buySkillTome(item.id as SkillId);
                      if (result.ok) handleProfileChange(result.profile);
                    }}
                  >
                    {profile.skills[item.id as SkillId] > 0 ? 'OWNED' : 'BUY'}
                  </button>
                </div>
              ))}
            </div>
            <button className="btn" onClick={() => setShopOpen(false)}>CLOSE</button>
          </div>
        </div>
      )}

      {briefing && !armoryModal.open && (
        <BossBriefing
          boss={briefing}
          profile={profile}
          onFight={() => {
            audio.unlock();
            audio.click();
            gameRef.current?.beginBossFight();
          }}
          onBack={() => gameRef.current?.toTitle()}
          onLoadout={() => openArmory('skills')}
        />
      )}

      {screen === 'paused' && (
        <PauseScreen
          muted={muted}
          floor={currentFloor}
          onResume={() => gameRef.current?.resume()}
          onRestart={() => gameRef.current?.restart()}
          onControls={openGuide}
          onQuit={() => gameRef.current?.toTitle()}
          onMute={toggleMute}
        />
      )}

      {screen === 'floorclear' && clearState && !armoryModal.open && (
        <FloorClearScreen
          result={clearState.result}
          report={clearState.report}
          profile={profile}
          newHighScore={clearState.newHighScore}
          highScoreBonus={clearState.highScoreBonus}
          serverReward={clearState.serverReward}
          onNextFloor={advanceNextFloor}
          onOpenArmory={openArmory}
          onReplay={() => gameRef.current?.restart()}
          onMenu={() => gameRef.current?.toTitle()}
        />
      )}

      {screen === 'gameover' && overState && !armoryModal.open && (
        <GameOverScreen
          result={overState.result}
          report={overState.report}
          profile={profile}
          clears={clears}
          newHighScore={overState.newHighScore}
          highScoreBonus={overState.highScoreBonus}
          serverReward={overState.serverReward}
          playerName={playerName}
          syncNote={syncNote}
          touch={touch}
          onRestart={() => gameRef.current?.restart()}
          onOpenArmory={openArmory}
          onMenu={() => gameRef.current?.toTitle()}
        />
      )}

      {armoryModal.open && (
        <ArmoryModal
          initialTab={armoryModal.tab}
          profile={profile}
          onProfileChange={handleProfileChange}
          onClose={() => setArmoryModal((m) => ({ ...m, open: false }))}
          primaryActionLabel={
            screen === 'briefing'
              ? 'RETURN TO BRIEFING'
              : screen === 'floorclear' && clearState
              ? `NEXT: FLOOR ${Math.min(MAX_FLOOR, clearState.result.wave + 1)}`
              : screen === 'gameover' && overState
                ? `RETRY FLOOR ${overState.result.wave}`
                : `PLAY FLOOR ${startFloor}`
          }
          onPrimaryAction={() => {
            if (screen === 'briefing') setArmoryModal({ open: false, tab: 'skills' });
            else if (screen === 'floorclear') advanceNextFloor();
            else if (screen === 'gameover') {
              setArmoryModal({ open: false, tab: 'arrow' });
              gameRef.current?.restart();
            } else {
              play();
            }
          }}
        />
      )}

      {guide.open && (
        <HowToPlay
          touch={touch}
          firstTime={guide.first}
          name={playerName}
          onOpenShop={() => setShopOpen(true)}
          onSignInGoogle={() => void handleConnectGoogle()}
          onName={savePlayerName}
          onLinkCode={async (code: string) => {
            if (!cloud.cloudEnabled) return { ok: false, message: 'Shared board is not configured.' };
            try {
              const res = await cloud.claimViaCode(code);
              if (!res.ok || !res.name) return { ok: false, message: res.message ?? 'Could not claim that code.' };
              const clean = store.cleanName(res.name);
              playerNameRef.current = clean;
              setPlayerName(clean);
              store.saveSettings({ ...store.loadSettings(), name: clean, named: true });
              await refreshServerProfile();
              void refreshBoard();
              setCloudState('online');
              return { ok: true };
            } catch {
              return { ok: false, message: 'Could not claim that code.' };
            }
          }}
          onClose={closeGuide}
        />
      )}

      {error && (
        <div className="overlay dim">
          <div className="panel narrow">
            <h2 className="panel-title">CAN'T START</h2>
            <p className="keys">{error}</p>
          </div>
        </div>
      )}
    </div>
  );
}
