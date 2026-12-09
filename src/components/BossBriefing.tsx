import { useEffect, useMemo, useRef, type CSSProperties } from 'react';
import { BOSS_ARENAS } from '../game/arenas';
import { BOSS_ENCOUNTERS, bossOutline, type BossEncounter } from '../game/bosses';
import { MAX_FLOOR } from '../game/config';
import {
  bossBountyFor,
  unlockForFloor,
  type ProfileData,
  type SkillDef,
  type SkillId,
  type UltimateId,
} from '../game/progression';

export function BossPortrait({ boss }: { boss: BossEncounter }) {
  const points = useMemo(() => bossOutline(boss.silhouette).map(([x, y]) => `${x},${y}`).join(' '), [boss.silhouette]);
  return (
    <svg className="boss-portrait" viewBox="-145 -145 290 290" role="img" aria-label={`${boss.name} silhouette`}>
      <circle className="portrait-orbit" r="120" />
      <circle className="portrait-orbit inner" r="101" />
      <path className="portrait-crosshair" d="M-137 0h17M120 0h17M0-137v17M0 120v17" />
      <g className="portrait-body">
        <polygon points={points} fill={`${boss.color}20`} stroke={boss.color} strokeWidth="2.5" strokeLinejoin="round" />
        <polygon points={points} transform="scale(.7) rotate(180)" fill="none" stroke={boss.color} strokeWidth="1.3" opacity=".45" />
      </g>
      <g className="portrait-core">
        <path d="M0-28 25 14 -25 14Z" fill="none" stroke="#fde68a" strokeWidth="1.7" />
        <circle r="9" fill={boss.color} />
        <circle r="3" fill="white" />
      </g>
      {[0, 1, 2, 3].map((i) => (
        <path key={i} transform={`rotate(${i * 90 + boss.silhouette * 7})`} d="M0-108 4-101 0-94-4-101Z" fill={boss.color} opacity=".8" />
      ))}
    </svg>
  );
}

export function BossBriefing({
  boss,
  profile,
  onFight,
  onBack,
  onLoadout,
}: {
  boss: BossEncounter;
  profile: ProfileData;
  onFight: () => void;
  onBack: () => void;
  onLoadout: () => void;
}) {
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
  }, [boss.id]);
  const reward = unlockForFloor(boss.floor);
  const earned = reward ? (reward.slot === 'skill' ? profile.skills[reward.id as SkillId] : profile.ultimates[reward.id as UltimateId]) > 0 : false;
  const arena = BOSS_ARENAS[boss.ordinal - 1];
  const bounty = bossBountyFor(boss.floor, boss.kind === 'boss' ? 'boss' : 'mini');

  return (
    <div className="overlay dim boss-briefing" role="dialog" aria-modal="true" aria-labelledby="briefing-title">
      <section
        ref={panel}
        tabIndex={-1}
        className="briefing-panel"
        style={{ '--encounter-color': boss.color } as CSSProperties}
        onKeyDown={(event) => {
          if (event.key !== 'Tab') return;
          const controls = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
          const first = controls[0];
          const last = controls[controls.length - 1];
          if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) {
            event.preventDefault();
            last?.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first?.focus();
          }
        }}
      >
        <header className="briefing-header">
          <span className="briefing-brand">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M22 12 4 20 9 12 4 4Z" />
            </svg>{' '}
            GLINT <small>/ ENCOUNTER INTEL</small>
          </span>
          <span className="briefing-floor">
            FLOOR <b>{String(boss.floor).padStart(3, '0')}</b> / {MAX_FLOOR}
          </span>
        </header>

        <div className="briefing-layout">
          <div className="briefing-visual">
            <span className="briefing-index">IDENTIFIED / {String(boss.ordinal).padStart(2, '0')} OF {BOSS_ENCOUNTERS.length}</span>
            <BossPortrait boss={boss} />
            <div className="briefing-vitals">
              <b>
                {boss.hp} <span>HP</span>
              </b>
              <span>{boss.armored ? 'ARMORED CORE' : 'EXPOSED CORE'}</span>
              <span>OVERLOADS AFTER {Math.round(boss.kind === 'boss' ? 32 + boss.floor * 0.4 : 36 + boss.floor * 0.35)}s</span>
            </div>
            <p>
              No repeated encounters.
              <br />A different guardian on every boss floor.
            </p>
          </div>

          <div className="briefing-intel">
            <span className="briefing-kicker">
              {boss.floor === MAX_FLOOR ? 'FINAL LEVEL BOSS' : boss.kind === 'boss' ? 'LEVEL BOSS' : 'MINI-BOSS'} / {boss.sub}
            </span>
            <h1 id="briefing-title">{boss.name}</h1>
            <p className="briefing-description">{boss.description}</p>
            <h2 className="briefing-label">KNOW THE ATTACKS</h2>
            <ol className="briefing-abilities">
              {boss.abilities.map((ability, i) => (
                <li key={ability.name}>
                  <span className="ability-number">0{i + 1}</span>
                  <div>
                    <h3>{ability.name}</h3>
                    <p>{ability.description}</p>
                  </div>
                </li>
              ))}
            </ol>
            <div className="briefing-tactic">
              <span>YOUR OPENING</span>
              <p>{boss.tip}</p>
            </div>
          </div>
        </div>

        <div className="briefing-reward">
          <svg viewBox="0 0 32 32" aria-hidden="true">
            <path d="m16 2 4 10 10 4-10 4-4 10-4-10-10-4 10-4Z" />
          </svg>
          <div>
            <span>
              {reward ? (earned ? 'REWARD ALREADY EARNED' : 'FIRST VICTORY UNLOCKS') : 'VICTORY REWARD'} · ARENA: {arena.name}
            </span>
            <b>{reward ? reward.name : `MINI-BOSS BOUNTY +${bounty} SHARDS`}</b>
            <p>
              {reward
                ? `${reward.slot === 'ultimate' ? 'Ultimate' : 'Skill'}. ${earned ? 'Replay for Shards; upgrade it in your loadout.' : 'Free at Level 1. Equip it and upgrade to Level 5 in the Armory.'}`
                : 'Plus floor, first-clear and performance rewards.'}
            </p>
          </div>
          <button className="briefing-loadout" onClick={onLoadout}>
            REVIEW LOADOUT <span aria-hidden="true">&rarr;</span>
          </button>
        </div>

        <footer className="briefing-footer">
          <button className="btn" onClick={onBack}>
            BACK TO TOWER
          </button>
          <span>Take your time. The fight starts when you do.</span>
          <button className="btn primary briefing-fight" onClick={onFight}>
            ENTER BATTLE{' '}
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="m8 5 11 7-11 7Z" />
            </svg>
          </button>
        </footer>
      </section>
    </div>
  );
}

export function SkillUnlockReward({ skills, onOpen }: { skills: readonly SkillDef[]; onOpen: () => void }) {
  if (!skills.length) return null;
  return (
    <div className="legacy-rewards">
      {skills.map((skill) => (
        <button
          key={skill.id}
          className="legacy-reward"
          onClick={onOpen}
          style={{ '--encounter-color': skill.color } as CSSProperties}
        >
          <svg viewBox="0 0 32 32" aria-hidden="true">
            <path d="m16 2 4 10 10 4-10 4-4 10-4-10-10-4 10-4Z" />
          </svg>
          <span>
            <small>
              NEW {skill.slot === 'ultimate' ? 'ULTIMATE' : 'BOSS SKILL'} / LEVEL 1 UNLOCKED
            </small>
            <b>{skill.name}</b>
            <em>{skill.summary}</em>
          </span>
          <strong>EQUIP &rarr;</strong>
        </button>
      ))}
    </div>
  );
}
