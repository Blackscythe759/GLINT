import { useState } from 'react';
import { audio } from '../game/audio';
import { fmt } from '../game/math';
import {
  ACHIEVEMENTS,
  ARROW_UPGRADES,
  MAX_SKILL_SLOTS,
  SKILLS,
  ULTIMATES,
  computePlayerStats,
  getSkillDef,
  getUltimateDef,
  upgradeCost,
  type AchievementDef,
  type ProfileData,
  type SkillDef,
  type SkillId,
  type UltimateId,
} from '../game/progression';
import * as store from '../game/storage';

export type ArmoryTab = 'arrow' | 'skills' | 'achievements';

function ArrowPreview({ tier }: { tier: number }) {
  const stroke = tier >= 3 ? '#22d3ee' : '#f59e0b';
  const finStroke = tier >= 2 ? '#22d3ee' : '#f59e0b';
  return (
    <svg className="arrow-preview-svg" viewBox="-26 -24 52 48" aria-hidden="true">
      {tier >= 1 && (
        <path
          d={`M4 0 L-14 ${15 + tier * 1.5} L-9 6 M4 0 L-14 -${15 + tier * 1.5} L-9 -6`}
          fill="none"
          stroke={finStroke}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      <path d="M18 0 L-11 11 L-5 0 L-11 -11 Z" fill="#fde68a" stroke={stroke} strokeWidth="2" strokeLinejoin="round" />
      {tier >= 2 && <path d="M9 0 L-2 3.8 L-2 -3.8 Z" fill="#22d3ee" />}
    </svg>
  );
}

/** One skill or ultimate card. Locked entries stay nameless until their boss is defeated. */
function UnlockCard({
  def,
  level,
  equipped,
  shards,
  onEquip,
  onUpgrade,
}: {
  def: SkillDef;
  level: number;
  equipped: boolean;
  shards: number;
  onEquip: () => void;
  onUpgrade: () => void;
}) {
  const owned = level > 0;
  const ultimate = def.slot === 'ultimate';
  if (!owned) {
    return (
      <div className="skill-card sealed" data-skill={def.id}>
        <div className="skill-head">
          <div>
            <b>???</b>
            <span className="skill-tag">{ultimate ? 'ULTIMATE' : 'SKILL'} / HIDDEN</span>
          </div>
          <em className="upg-lv">F{def.unlockFloor}</em>
        </div>
        <p className="skill-summary">
          Hidden. Defeat the boss on Floor {def.unlockFloor} to reveal this {ultimate ? 'ultimate' : 'skill'}.
        </p>
        <p className="skill-source">LOCKED / FLOOR {def.unlockFloor} BOSS</p>
      </div>
    );
  }
  const maxed = level >= def.maxLevel;
  const cost = maxed ? 0 : upgradeCost(def, level);
  const canUpgrade = !maxed && shards >= cost;
  return (
    <div className={`skill-card${equipped ? ' equipped' : ''}`} data-skill={def.id}>
      <div className="skill-head">
        <div>
          <b style={{ color: def.color }}>{def.name}</b>
          <span className="skill-tag">
            {ultimate ? 'ULTIMATE' : 'SKILL'} / {def.tag}
          </span>
        </div>
        <em className="upg-lv">
          LV {level}/{def.maxLevel}
        </em>
      </div>
      <p className="skill-summary">{def.summary}</p>
      <p className="skill-stat">{def.describeLevel(level)}</p>
      {!maxed && <p className="skill-next">Next: {def.describeLevel(level + 1)}</p>}
      <div className="skill-actions">
        <button className={`btn small${equipped ? ' equipped-btn' : ''}`} onClick={onEquip}>
          {equipped ? 'EQUIPPED' : 'EQUIP'}
        </button>
        <button className={`btn small upg-btn${canUpgrade ? ' afford' : ''}`} disabled={!canUpgrade} onClick={onUpgrade}>
          {maxed ? 'MAXED' : `UPGRADE / ${fmt(cost)} SHARDS`}
        </button>
      </div>
    </div>
  );
}

export function ArmoryModal({
  initialTab = 'arrow',
  profile,
  onProfileChange,
  onClose,
  primaryActionLabel,
  onPrimaryAction,
}: {
  initialTab?: ArmoryTab;
  profile: ProfileData;
  onProfileChange: (p: ProfileData) => void;
  onClose: () => void;
  primaryActionLabel?: string;
  onPrimaryAction?: () => void;
}) {
  const [tab, setTab] = useState<ArmoryTab>(initialTab);
  const [toast, setToast] = useState<AchievementDef | null>(null);
  const stats = computePlayerStats(profile);
  const tierNames = ['STANDARD DART', 'WINGED GLAIVE', 'PRISM LANCE', 'CELESTIAL APEX'];
  const ownedSkills = SKILLS.filter((s) => profile.skills[s.id as SkillId] > 0).length;
  const ownedUltimates = ULTIMATES.filter((s) => profile.ultimates[s.id as UltimateId] > 0).length;

  const after = (res: { ok: boolean; profile: ProfileData; newlyUnlocked: AchievementDef[] }) => {
    if (!res.ok) return;
    audio.power();
    if (res.newlyUnlocked.length > 0) {
      audio.record();
      setToast(res.newlyUnlocked[0]);
    }
    onProfileChange(res.profile);
  };
  const switchTab = (next: ArmoryTab) => {
    audio.unlock();
    audio.click();
    setTab(next);
  };
  const equip = (fn: () => ProfileData) => {
    audio.unlock();
    audio.click();
    onProfileChange(fn());
  };

  return (
    <div className="overlay dim">
      <div className="panel armory-panel">
        <div className="armory-top">
          <div className="armory-tabs" role="tablist">
            <button role="tab" aria-selected={tab === 'arrow'} className={`tab-btn${tab === 'arrow' ? ' active' : ''}`} onClick={() => switchTab('arrow')}>
              ARROW FORGE
            </button>
            <button role="tab" aria-selected={tab === 'skills'} className={`tab-btn${tab === 'skills' ? ' active' : ''}`} onClick={() => switchTab('skills')}>
              SKILLS
            </button>
            <button role="tab" aria-selected={tab === 'achievements'} className={`tab-btn${tab === 'achievements' ? ' active' : ''}`} onClick={() => switchTab('achievements')}>
              ACHIEVEMENTS ({profile.achievements.length}/{ACHIEVEMENTS.length})
            </button>
          </div>
          <div className="shard-pill" title="Starlight Shards · earned from floors, kills & achievements">
            <span>✦</span>
            <b>{fmt(profile.shards)}</b>
          </div>
        </div>

        {toast && (
          <div className="ach-toast" onClick={() => setToast(null)}>
            <span>★ ACHIEVEMENT UNLOCKED:</span>
            <b>{toast.name}</b>
            <em>+{toast.reward} ✦</em>
          </div>
        )}

        <div className="armory-body">
          {tab === 'arrow' && (
            <>
              <div className="arrow-hero">
                <div className={`arrow-preview tier-${stats.visualTier}`}>
                  <ArrowPreview tier={stats.visualTier} />
                  <span>{tierNames[stats.visualTier]}</span>
                </div>
                <div className="arrow-summary">
                  <div>
                    <span>SLASH DMG</span>
                    <b>{stats.slashDamage.toFixed(2)}×</b>
                  </div>
                  <div>
                    <span>MAX LIVES</span>
                    <b>{stats.maxHp}</b>
                  </div>
                  <div>
                    <span>DASHES</span>
                    <b>
                      {stats.maxCharges} ({stats.recharge.toFixed(2)}s)
                    </b>
                  </div>
                  <div>
                    <span>MOTE PULL</span>
                    <b>{stats.magnetRadius}u</b>
                  </div>
                </div>
              </div>

              {(['health', 'attack', 'defence'] as const).map((cat) => (
                <div key={cat} className="upg-category">
                  <h3 className="upg-cat-title">{cat.toUpperCase()}</h3>
                  <div className="upg-grid">
                    {ARROW_UPGRADES.filter((u) => u.category === cat).map((u) => {
                  const lv = profile.arrow[u.id] || 0;
                  const maxed = lv >= u.maxLevel;
                  const cost = maxed ? 0 : upgradeCost(u, lv);
                  const canAfford = !maxed && profile.shards >= cost;
                  return (
                    <div key={u.id} className={`upg-card${maxed ? ' maxed' : ''}`}>
                      <div className="upg-head">
                        <div>
                          <b style={{ color: u.color }}>{u.name}</b>
                          <span>{u.short}</span>
                        </div>
                        <em className="upg-lv">
                          LV {lv}/{u.maxLevel}
                        </em>
                      </div>
                      <div className="upg-pips">
                        {Array.from({ length: u.maxLevel }, (_, idx) => (
                          <i key={idx} className={idx < lv ? 'on' : ''} style={idx < lv ? { background: u.color } : undefined} />
                        ))}
                      </div>
                      <p className="skill-summary">{u.summary}</p>
                      <p className="upg-desc">{u.describe(lv)}</p>
                      {!maxed && <p className="upg-next">Next: {u.describe(lv + 1)}</p>}
                      <button
                        className={`btn upg-btn${canAfford ? ' afford' : ''}`}
                        disabled={!canAfford}
                        onClick={() => {
                          audio.unlock();
                          after(store.upgradeArrowStat(u.id));
                        }}
                      >
                        {maxed ? 'MAXED' : `UPGRADE · ✦ ${fmt(cost)}`}
                      </button>
                    </div>
                  );
                })}
                  </div>
                </div>
              ))}
            </>
          )}

          {tab === 'skills' && (
            <>
              <div className="loadout-strip">
                {Array.from({ length: MAX_SKILL_SLOTS }, (_, i) => {
                  const id = profile.equippedSkills[i];
                  return (
                    <div key={i} className="loadout-slot">
                      <span>SKILL SLOT {i + 1}</span>
                      <b>{id ? getSkillDef(id).name : 'EMPTY'}</b>
                    </div>
                  );
                })}
                <div className="loadout-slot active-slot">
                  <span>ULTIMATE [E / BTN]</span>
                  <b>{profile.equippedUltimate ? getUltimateDef(profile.equippedUltimate).name : 'NONE EQUIPPED'}</b>
                </div>
              </div>
              <p className="legacy-section-intro">
                Every guardian you defeat reveals a skill. Ultimates belong to skins: buy or earn a skin in the shop to
                unlock its ultimate, then equip that skin. Equip up to three skills and one ultimate.
              </p>

              <h3 className="skill-sec-title">SKILLS / {ownedSkills} OF {SKILLS.length} REVEALED</h3>
              <div className="skill-list">
                {SKILLS.map((s) => (
                  <UnlockCard
                    key={s.id}
                    def={s}
                    level={profile.skills[s.id as SkillId]}
                    equipped={profile.equippedSkills.includes(s.id as SkillId)}
                    shards={profile.shards}
                    onEquip={() => equip(() => store.toggleEquipSkill(s.id as SkillId))}
                    onUpgrade={() => {
                      audio.unlock();
                      after(store.upgradeSkill(s.id as SkillId));
                    }}
                  />
                ))}
              </div>

              <h3 className="skill-sec-title">ULTIMATES / {ownedUltimates} OF {ULTIMATES.length} REVEALED</h3>
              <div className="skill-list legacy-list">
                {ULTIMATES.map((s) => {
                  const id = s.id as UltimateId;
                  return (
                    <UnlockCard
                      key={s.id}
                      def={s}
                      level={profile.ultimates[id]}
                      equipped={profile.equippedUltimate === id}
                      shards={profile.shards}
                      onEquip={() => equip(() => store.equipUltimate(id))}
                      onUpgrade={() => {
                        audio.unlock();
                        after(store.upgradeUltimate(id));
                      }}
                    />
                  );
                })}
              </div>
            </>
          )}

          {tab === 'achievements' && (
            <div className="ach-list">
              {ACHIEVEMENTS.map((a) => {
                const done = profile.achievements.includes(a.id);
                const status = done ? null : a.check(profile);
                return (
                  <div key={a.id} className={`ach-row${done ? ' done' : ''}`}>
                    <div className="ach-badge">{done ? '★' : '◇'}</div>
                    <div className="ach-info">
                      <b>{a.name}</b>
                      <span>{a.desc}</span>
                    </div>
                    <div className="ach-right">
                      <em className="ach-reward">+{a.reward} ✦</em>
                      <span className="ach-prog">{done ? 'CLAIMED' : status?.progress ?? 'LOCKED'}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="armory-foot">
          <button
            className="btn"
            onClick={() => {
              audio.unlock();
              audio.click();
              onClose();
            }}
          >
            BACK
          </button>
          {primaryActionLabel && onPrimaryAction && (
            <button
              className="btn primary"
              onClick={() => {
                audio.unlock();
                audio.click();
                onPrimaryAction();
              }}
            >
              {primaryActionLabel}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
