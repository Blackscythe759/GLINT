import { MULT, POWER_INFO } from './config';
import { fmt } from './math';
import type { HudModel } from './types';

export type HudElements = Record<string, HTMLElement | null>;

/**
 * Writes the HUD straight to the DOM from the game loop. Values are diffed so
 * React never re-renders while playing.
 */
export class Hud {
  private el: HudElements = {};
  private cache: Record<string, string> = {};
  private lives: HTMLElement[] = [];
  private pips: HTMLElement[] = [];
  private bars: HTMLElement[] = [];
  private lastScore = -1;

  bind(el: HudElements): void {
    this.el = el;
    this.lives = el.lives ? (Array.from(el.lives.children) as HTMLElement[]) : [];
    this.pips = el.dash ? (Array.from(el.dash.children) as HTMLElement[]) : [];
    this.bars = el.pw ? (Array.from(el.pw.children) as HTMLElement[]) : [];
    this.cache = {};
    this.lastScore = -1;
  }

  private text(key: string, value: string): void {
    if (this.cache[key] === value) return;
    this.cache[key] = value;
    const e = this.el[key];
    if (e) e.textContent = value;
  }

  private css(key: string, prop: string, value: string): void {
    const k = `${key}|${prop}`;
    if (this.cache[k] === value) return;
    this.cache[k] = value;
    const e = this.el[key];
    if (!e) return;
    e.style.setProperty(prop, value);
  }

  private cls(key: string, name: string, on: boolean): void {
    const k = `${key}.${name}`;
    const v = on ? '1' : '0';
    if (this.cache[k] === v) return;
    this.cache[k] = v;
    this.el[key]?.classList.toggle(name, on);
  }

  private bar(key: string, frac: number): void {
    const v = Math.round(Math.max(0, Math.min(1, frac)) * 200) / 200;
    this.css(key, 'transform', `scaleX(${v})`);
  }

  update(m: HudModel): void {
    this.text('score', fmt(m.score));
    if (m.score !== this.lastScore) {
      if (this.lastScore >= 0 && m.score > this.lastScore) {
        const e = this.el.score;
        if (e && typeof e.animate === 'function') {
          e.animate([{ transform: 'scale(1.14)' }, { transform: 'scale(1)' }], {
            duration: 130,
            easing: 'ease-out',
          });
        }
      }
      this.lastScore = m.score;
    }
    this.text('best', fmt(m.best));
    this.text('shards', `✦ ${fmt(m.shards)}`);
    this.text('wave', m.wave > 0 ? `FLOOR ${m.wave} / ${m.maxWave}` : '');
    this.text('sector', m.sectorName);

    // floor enemy progress (hidden during boss duels where boss bar takes center stage)
    const showFoes = m.wave > 0 && m.bossHp <= 0 && m.foesTotal > 0;
    this.cls('floorProg', 'on', showFoes);
    if (showFoes) {
      this.text('foes', m.foesLeft > 0 ? `${m.foesLeft} LEFT` : 'CLEAR!');
      const clearedFrac = 1 - m.foesLeft / Math.max(1, m.foesTotal);
      this.bar('floorFill', clearedFrac);
    }

    // multiplier
    this.text('mult', `×${m.mult}`);
    this.cls('mult', 'hot', m.mult >= 4);
    this.cls('mult', 'max', m.mult >= MULT.max);
    this.cls('multWrap', 'idle', m.mult <= 1);
    this.bar('multBar', m.combo);
    this.bar('heatBar', m.heat);

    // boss health bar
    const bossOn = m.bossHp > 0 && m.bossName !== '';
    this.cls('bossWrap', 'on', bossOn);
    this.cls('bossWrap', 'final', bossOn && m.bossFinal);
    if (bossOn) {
      this.text('bossTag', m.bossTag);
      this.text('bossName', m.bossName);
      this.bar('bossFill', m.bossHp);
      this.css('bossWrap', '--boss-col', m.bossColor);
      this.cls('bossWrap', 'armored', m.bossArmor);
    }

    // lives (supports up to 8 upgraded hull lives)
    for (let i = 0; i < this.lives.length; i++) {
      const shown = i < m.maxHp;
      const on = i < m.hp;
      const ks = `lifeShow${i}`;
      if (this.cache[ks] !== (shown ? '1' : '0')) {
        this.cache[ks] = shown ? '1' : '0';
        this.lives[i].classList.toggle('shown', shown);
      }
      const k = `life${i}`;
      if (this.cache[k] !== (on ? '1' : '0')) {
        this.cache[k] = on ? '1' : '0';
        this.lives[i].classList.toggle('on', on);
      }
    }
    this.cls('shield', 'on', m.shield);
    if (m.hp === 1 && this.cache.hp !== '1') this.cls('lives', 'danger', true);
    else if (m.hp !== 1 && this.cache.hp === '1') this.cls('lives', 'danger', false);
    this.cache.hp = String(m.hp);

    // dash charges (supports up to 5 upgraded thruster charges)
    const frenzy = m.frenzy > 0;
    for (let i = 0; i < this.pips.length; i++) {
      const shown = i < m.maxCharges;
      const ks = `pipShow${i}`;
      if (this.cache[ks] !== (shown ? '1' : '0')) {
        this.cache[ks] = shown ? '1' : '0';
        this.pips[i].classList.toggle('shown', shown);
      }
      if (!shown) continue;
      const f = frenzy ? 1 : Math.max(0, Math.min(1, m.charges - i));
      const v = Math.round(f * 50) / 50;
      const k = `pip${i}`;
      if (this.cache[k] !== String(v)) {
        this.cache[k] = String(v);
        const fill = this.pips[i].firstElementChild as HTMLElement | null;
        if (fill) fill.style.transform = `scaleX(${v})`;
        this.pips[i].classList.toggle('ready', v >= 1);
      }
    }
    this.cls('dash', 'frenzy', frenzy);

    // touch dash button: ring shows total charge
    const ring = Math.round((m.charges / Math.max(1, m.maxCharges)) * 100) / 100;
    this.css('dashBtn', '--fill', String(ring));
    this.text('dashBtnCount', String(Math.floor(m.charges + 0.001)));
    this.cls('dashBtn', 'ready', m.charges >= 1 || frenzy);

    // active skill widget (desktop pill + touch skill button)
    this.cls('skillHud', 'on', m.hasSkill);
    if (m.hasSkill) {
      const ready = m.skillReady >= 0.999;
      const sRing = Math.round(Math.max(0, Math.min(1, m.skillReady)) * 100) / 100;
      const statusText = ready ? 'READY [E]' : `${m.skillCdSec.toFixed(1)}s`;
      this.text('skillName', m.skillName);
      this.text('skillState', statusText);
      this.css('skillHud', '--skill-col', m.skillColor);
      this.bar('skillFill', sRing);
      this.cls('skillHud', 'ready', ready);

      this.css('skillBtn', '--fill', String(sRing));
      this.css('skillBtn', '--skill-col', m.skillColor);
      this.text('skillBtnText', ready ? 'SKILL' : `${Math.ceil(m.skillCdSec)}s`);
      this.cls('skillBtn', 'ready', ready);
    }

    // timed power-ups: magnet, frenzy, chrono
    const frac = [m.magnet / POWER_INFO[0].dur, m.frenzy / POWER_INFO[3].dur, m.chrono / POWER_INFO[4].dur];
    for (let i = 0; i < this.bars.length; i++) {
      const on = frac[i] > 0;
      const k = `pw${i}`;
      if (this.cache[k] !== (on ? '1' : '0')) {
        this.cache[k] = on ? '1' : '0';
        this.bars[i].classList.toggle('on', on);
      }
      if (on) {
        const v = Math.round(frac[i] * 100) / 100;
        const kk = `pwbar${i}`;
        if (this.cache[kk] !== String(v)) {
          this.cache[kk] = String(v);
          const fill = this.bars[i].querySelector('i') as HTMLElement | null;
          if (fill) fill.style.transform = `scaleX(${v})`;
        }
      }
    }

    // contextual hint
    this.text('hint', m.hint);
    this.cls('hint', 'on', m.hint !== '');
  }
}
