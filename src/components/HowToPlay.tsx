import { Fragment, useState } from 'react';
import { audio } from '../game/audio';
import { MAX_FLOOR } from '../game/config';
import type { SaveNameResult } from '../game/cloud';
import { cleanName } from '../game/storage';

type Page = 'basics' | 'controls' | 'arrow' | 'bosses';

const TABS: { id: Page; label: string }[] = [
  { id: 'basics', label: 'BASICS' },
  { id: 'controls', label: 'CONTROLS' },
  { id: 'arrow', label: 'ARROW & SKILLS' },
  { id: 'bosses', label: 'BOSSES' },
];

const KEYBOARD: [string, string][] = [
  ['MOVE', 'W A S D  ·  or the arrow keys'],
  ['DASH / SLASH', 'Space  ·  Shift  ·  J  K  Z  X'],
  ['SKILL', 'E  ·  Q  ·  C  ·  or Right-click'],
  ['PAUSE / RESUME', 'P  or  Esc'],
  ['RETRY FLOOR', 'R'],
  ['CONFIRM / NEXT', 'Enter  or  Space  (menus & floor clear)'],
  ['MUTE', 'M'],
  ['FULLSCREEN', 'F'],
];

const TOUCH: [string, string][] = [
  ['MOVE', 'Drag anywhere: your arrow follows your finger'],
  ['DASH / SLASH', 'Tap the screen, tap with a second finger, or press DASH'],
  ['SKILL', 'Press the SKILL button (the ring fills as it recharges)'],
  ['PAUSE', 'The ❚❚ button in the top-right corner'],
];

/** Full control reference and game guide. Shown on first visit and on demand. */
export function HowToPlay({
  touch,
  firstTime,
  name,
  onName,
  onLinkCode,
  onOpenShop,
  onSignInGoogle,
  onClose,
}: {
  touch: boolean;
  firstTime: boolean;
  name: string;
  onName: (name: string) => Promise<SaveNameResult>;
  onLinkCode?: (code: string) => Promise<{ ok: boolean; message?: string }>;
  onOpenShop?: () => void;
  onSignInGoogle?: () => void | Promise<void>;
  onClose: () => void;
}) {
  const [page, setPage] = useState<Page>(firstTime ? 'basics' : 'controls');
  const [draftName, setDraftName] = useState(name);
  const [savingName, setSavingName] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [linkMode, setLinkMode] = useState(false);
  const [linkCode, setLinkCode] = useState('');
  const [linking, setLinking] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);

  const submit = async () => {
    if (!firstTime) {
      onClose();
      return;
    }
    if (linkMode) {
      const code = linkCode.trim().toUpperCase();
      if (!/^[A-F0-9]{16}$/.test(code) || linking || !onLinkCode) return;
      setLinking(true);
      setLinkError(null);
      const res = await onLinkCode(code);
      setLinking(false);
      if (!res.ok) {
        setLinkError(res.message ?? 'Could not claim that code.');
        return;
      }
      onClose();
      return;
    }
    const clean = cleanName(draftName);
    if (!clean || savingName) return;
    setSavingName(true);
    setNameError(null);
    const res = await onName(clean);
    setSavingName(false);
    if (!res.ok) {
      setNameError(res.message ?? 'Could not claim that name.');
      return;
    }
    onClose();
  };
  const pick = (p: Page) => {
    audio.unlock();
    audio.click();
    setPage(p);
  };

  const controlTable = (rows: [string, string][]) => (
    <div className="guide-table">
      {rows.map(([k, v]) => (
        <Fragment key={k}>
          <span className="k">{k}</span>
          <span className="v">{v}</span>
        </Fragment>
      ))}
    </div>
  );

  return (
    <div className="overlay dim guide-overlay" role="dialog" aria-modal="true" aria-label="How to play">
      <div className="panel guide-panel">
        <h2 className="guide-title">{firstTime ? 'WELCOME TO GLINT' : 'HOW TO PLAY'}</h2>

        <div className="guide-tabs" role="tablist">
          {TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={page === t.id}
              className={`tab-btn${page === t.id ? ' active' : ''}`}
              onClick={() => pick(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="guide-page">
          {page === 'basics' && (
            <>
              <p>
                Clear every foe on a floor to advance. The moment the last enemy falls, the floor is cleared:
                collect your rewards, then take the next one.
              </p>
              <ul>
                <li>
                  <b>Dash through enemies</b> to slash them. Several kills inside one dash form a chain: more
                  points and a bigger ×multiplier.
                </li>
                <li>
                  <b>Collect cyan motes</b> to refill dashes and build the multiplier. Gold motes are worth the most.
                  Rare power-up drops include shields, novas, frenzy, slow-time and life-restoring hearts.
                </li>
                <li>
                  <b>Avoid enemy plasma</b>, lancer charges and bomber blasts. Each hit costs a life. At zero lives
                  the floor is lost, but your kills and Shards are kept.
                </li>
                <li>
                  <b>{MAX_FLOOR} floors</b> in total. Every 5th floor has a MINI-BOSS, every 10th a LEVEL BOSS.
                  Harder floors pay better.
                </li>
              </ul>
              <p className="guide-note">Your progress is saved automatically on this device.</p>
            </>
          )}

          {page === 'controls' && (
            <>
              <div className="guide-sub">{touch ? 'TOUCH' : 'KEYBOARD & MOUSE'}</div>
              {controlTable(touch ? TOUCH : KEYBOARD)}
              <div className="guide-sub">{touch ? 'KEYBOARD & MOUSE' : 'TOUCH'}</div>
              {controlTable(touch ? KEYBOARD : TOUCH)}
              <p className="guide-note">
                Mouse: hold and drag to steer · click to dash · right-click for your skill.
              </p>
            </>
          )}

          {page === 'arrow' && (
            <>
              <p>
                Between floors open <b>ARROW &amp; SKILLS</b>. Starlight Shards (✦) are your currency: earn them by
                clearing floors, beating bosses, collecting motes and unlocking achievements.
              </p>
              <ul>
                <li>
                  <b>ARROW FORGE</b>: Blade Edge (slash damage), Thruster Core (dashes and recharge), Hull Plating
                  (lives), Wingspan (reach and speed), Starlight Core (mote pull and charge) and Armor Breaker
                  (shockwave on armor).
                </li>
                <li>
                  <b>SKILLS</b>: hidden at first. Every level boss you defeat (Floors 10 to 100) reveals its own
                  skill. Equip up to three, and upgrade them to Level 5 with Shards.
                </li>
                <li>
                                     <b>ULTIMATES</b>: each skin carries its own ultimate. Buy or earn skins in the shop, equip one skin, and
                  change it whenever you like. Trigger it with E, Q, right-click or the on-screen button.
                </li>
                <li>
                  Your arrow changes look as you upgrade it, so you can see your progress at a glance.
                </li>
              </ul>
              <p className="guide-note">Everything you buy is saved the moment you buy it.</p>
              <p className="guide-note">Each level boss also grants a different Boss Legacy skill at Level 1 for free. Find your earned skills in the Skills tab and upgrade them to Level 5.</p>
            </>
          )}

          {page === 'bosses' && (
            <>
              <p>Every boss floor has a different guardian with its own signature attack. A briefing shows its description, abilities, counterplay and victory reward before you choose ENTER BATTLE.</p>
              <ul>
                <li>
                  <b>MINI-BOSS</b> (floors 5, 15, 25…): a multi-hit foe with its own attack pattern and its own
                  theme music.
                </li>
                <li>
                  <b>LEVEL BOSS</b> (floors 10, 20, … {MAX_FLOOR}): armored, with several phases, volleys and
                  slams. Break the armor first, then wear down its health.
                </li>
                <li>
                  <b>STAGGER</b>: right after a boss attacks, it is open. A dash into it during that moment deals
                  <b> 50% more damage</b>. Watch for the flash.
                </li>
                <li>
                  <b>FINAL PUSH</b>: below 25% health the boss overdrives and the music kicks up a gear. Finish it!
                </li>
                <li>
                  <b>Victory</b>: a boss kill plays a victory sequence, pays a large Boss Bounty and shows a lesson
                  for the next fight.
                </li>
              </ul>
              <p className="guide-note">Boss health grows with every floor you pass.</p>
            </>
          )}
        </div>

        <div className="guide-legend">
          <div>
            <b>SERVER VERIFIED</b>
            <span>Rewards and unlocks are calculated by the server. The save on this device is only a display cache.</span>
          </div>
          <div>
            <b>SAVE FLAGS</b>
            <span>Editing the browser save is detected: the cache resets and the server logs a flag. Three flags hide your leaderboard row and throttle writes.</span>
          </div>
        </div>

        {firstTime && (
          <div className="identity-box">
            {onSignInGoogle && (
              <div className="btn-col" style={{ marginBottom: 10 }}>
                <button className="btn primary" onClick={() => void onSignInGoogle()}>
                  CONTINUE WITH GOOGLE
                </button>
                <span className="identity-hint">Use this to recover an existing Google-linked account.</span>
              </div>
            )}
            {onLinkCode && (
              <div className="link-toggle">
                <button
                  type="button"
                  className={`tab-btn${!linkMode ? ' active' : ''}`}
                  onClick={() => { setLinkMode(false); setLinkError(null); }}
                >
                  NEW NAME
                </button>
                <button
                  type="button"
                  className={`tab-btn${linkMode ? ' active' : ''}`}
                  onClick={() => { setLinkMode(true); setNameError(null); }}
                >
                  I HAVE A CODE
                </button>
              </div>
            )}
            {!linkMode ? (
              <>
                <label htmlFor="identity-name">WHO'S PLAYING?</label>
                <input
                  id="identity-name"
                  className="name-input"
                  value={draftName}
                  maxLength={16}
                  placeholder="3–16 LETTERS / NUMBERS / _"
                  spellCheck={false}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="characters"
                  onChange={(ev) => {
                    setDraftName(ev.target.value);
                    setNameError(null);
                  }}
                  onKeyDown={(ev) => {
                    if (ev.key === 'Enter') {
                      ev.preventDefault();
                      void submit();
                    }
                  }}
                />
                <span className={`identity-hint${nameError ? ' error' : ''}`}>
                  {nameError ??
                    (cleanName(draftName)
                      ? `You'll appear as ${cleanName(draftName)} on the floor-clears board.`
                      : 'Enter a name to join the floor-clears board.')}
                </span>
              </>
            ) : (
              <>
                <label htmlFor="identity-code">LINK CODE</label>
                <input
                  id="identity-code"
                  className="name-input"
                  value={linkCode}
                  maxLength={16}
                  placeholder="ENTER 16-CHARACTER CODE"
                  inputMode="text"
                  autoCapitalize="characters"
                  spellCheck={false}
                  autoComplete="off"
                  onChange={(ev) => {
                    setLinkCode(ev.target.value.replace(/[^a-fA-F0-9]/g, '').toUpperCase().slice(0, 16));
                    setLinkError(null);
                  }}
                  onKeyDown={(ev) => {
                    if (ev.key === 'Enter') {
                      ev.preventDefault();
                      void submit();
                    }
                  }}
                />
                <span className={`identity-hint${linkError ? ' error' : ''}`}>
                  {linkError ?? 'Enter the code shown on your other device to restore progress.'}
                </span>
              </>
            )}
          </div>
        )}

        <div className="btn-row guide-foot">
          <p className="keys">
            {firstTime
              ? 'Change your name any time in HIGH SCORES.'
              : 'Reopen this guide any time from the title or pause menu.'}
          </p>
          <button
            className="btn primary"
            onClick={() => void submit()}
            disabled={
              savingName ||
              linking ||
              (firstTime &&
                (linkMode ? !/^[A-F0-9]{16}$/.test(linkCode) : cleanName(draftName).length < 3))
            }
            autoFocus={!firstTime}
          >
            {linking
              ? 'LINKING…'
              : savingName
                ? 'CHECKING NAME…'
                : firstTime
                  ? linkMode
                    ? 'LINK & PLAY'
                    : "GOT IT · LET'S PLAY"
                  : 'CLOSE'}
          </button>
          {onOpenShop && (
            <button className="btn small" onClick={onOpenShop}>
              SHOP
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
