// Fully synthesized audio: every sound effect and music loop is generated with
// WebAudio, so the game ships with no audio assets. Each boss gets its own
// adaptive theme built from a small recipe (BossTheme in config.ts) that shares
// the calm loop's key family and echo, so the switch feels like the same song
// turning up its intensity.

import type { BossMode, BossTheme } from './config';

type Wave = OscillatorType;

const midi = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

const BPM = 116;
const STEP = 60 / BPM / 4; // one 16th note
// i - VI - III - VII in A minor
const BASS = [45, 41, 48, 43];
const ARP = [
  [69, 72, 76, 81],
  [65, 69, 72, 77],
  [67, 72, 76, 79],
  [67, 71, 74, 79],
];
const PAD = [
  [57, 60, 64],
  [53, 57, 60],
  [55, 60, 64],
  [55, 59, 62],
];
const ARP_PAT = [0, 1, 2, 3, 2, 1, 2, 3, 0, 1, 2, 3, 2, 3, 2, 1];
const PENTA = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];

const MASTER_VOL = 0.8;
const SFX_VOL = 0.9;
const MUSIC_VOL = 0.5;
const BOSS_VOL = 0.46;

const MODES: Record<BossMode, number[]> = {
  aeolian: [0, 2, 3, 5, 7, 8, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  harmonic: [0, 2, 3, 5, 7, 8, 11],
};

/** Absolute MIDI notes of the triad built on scale degree `deg` of a boss theme. */
function chordFor(theme: BossTheme, deg: number): number[] {
  const scale = MODES[theme.mode];
  const at = (d: number) => theme.root + scale[d % 7] + 12 * Math.floor(d / 7);
  return [at(deg), at(deg + 2), at(deg + 4)];
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private sfx: GainNode | null = null;
  private music: GainNode | null = null;
  private bossOut: GainNode | null = null;
  private arpSend: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private muted = false;
  private intensity = 0;
  private step = 0;
  private bossStep = 0;
  private nextTime = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private musicOn = false;
  private duck = 1;
  private streak = 0;
  private lastPickup = -10;
  private boss: BossTheme | null = null;
  private bossLayer = 0;

  /** Create / resume the audio context. Must be called from a user gesture. */
  unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) this.init();
    const ctx = this.ctx;
    if (ctx && ctx.state !== 'running') {
      try {
        void ctx.resume();
      } catch {
        /* ignore */
      }
    }
  }

  private init(): void {
    try {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      const ctx = new AC({ latencyHint: 'interactive' });
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.knee.value = 18;
      comp.ratio.value = 4;
      comp.attack.value = 0.003;
      comp.release.value = 0.2;
      comp.connect(ctx.destination);

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : MASTER_VOL;
      master.connect(comp);

      const sfx = ctx.createGain();
      sfx.gain.value = SFX_VOL;
      sfx.connect(master);

      const music = ctx.createGain();
      music.gain.value = MUSIC_VOL * this.duck;
      music.connect(master);

      // dotted-eighth echo for the calm arpeggio
      const arpSend = ctx.createGain();
      arpSend.connect(music);
      const delay = ctx.createDelay(1);
      delay.delayTime.value = STEP * 3;
      const fb = ctx.createGain();
      fb.gain.value = 0.36;
      const wet = ctx.createGain();
      wet.gain.value = 0.34;
      arpSend.connect(delay);
      delay.connect(fb);
      fb.connect(delay);
      delay.connect(wet);
      wet.connect(music);

      // the boss bed: silent until a boss fight starts, with its own echo
      const bossOut = ctx.createGain();
      bossOut.gain.value = 0;
      bossOut.connect(master);
      const bossDelay = ctx.createDelay(1);
      bossDelay.delayTime.value = 0.23;
      const bossFb = ctx.createGain();
      bossFb.gain.value = 0.28;
      const bossWet = ctx.createGain();
      bossWet.gain.value = 0.22;
      bossOut.connect(bossDelay);
      bossDelay.connect(bossFb);
      bossFb.connect(bossDelay);
      bossDelay.connect(bossWet);
      bossWet.connect(master);

      const len = ctx.sampleRate * 2;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

      this.ctx = ctx;
      this.master = master;
      this.sfx = sfx;
      this.music = music;
      this.bossOut = bossOut;
      this.arpSend = arpSend;
      this.noiseBuf = buf;
    } catch {
      this.ctx = null;
    }
  }

  private get ready(): boolean {
    return !!this.ctx && !!this.sfx && !this.muted;
  }

  /** SFX bus, only used after `ready` has been checked. */
  private get out(): GainNode {
    return this.sfx as GainNode;
  }

  setMuted(m: boolean): void {
    this.muted = m;
    const ctx = this.ctx;
    if (ctx && this.master) {
      this.master.gain.setTargetAtTime(m ? 0 : MASTER_VOL, ctx.currentTime, 0.02);
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  // ---------------------------------------------------------------- music

  /** 0 = calm (menus), 1..5 = gameplay intensity. */
  setIntensity(level: number): void {
    this.intensity = Math.max(0, Math.min(5, level | 0));
  }

  /** Scale the music volume (used while paused). */
  setDuck(v: number): void {
    this.duck = v;
    this.applyLevels();
  }

  /** Switches to a boss theme, or back to the calm loop with null. */
  setBoss(theme: BossTheme | null): void {
    this.boss = theme;
    this.bossLayer = 0;
    this.bossStep = 0;
    this.applyLevels();
  }

  /** 0 = base groove, 1 = enraged (busier drums), 2 = final push (risers and heartbeat). */
  setBossLayer(layer: number): void {
    this.bossLayer = Math.max(0, Math.min(2, layer | 0));
  }

  /** Cross-fades between the calm loop and the boss bed. */
  private applyLevels(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    this.music?.gain.setTargetAtTime(this.boss ? 0 : MUSIC_VOL * this.duck, t, 0.4);
    this.bossOut?.gain.setTargetAtTime(this.boss ? BOSS_VOL * this.duck : 0, t, this.boss ? 0.2 : 0.6);
  }

  startMusic(): void {
    if (this.musicOn) return;
    this.musicOn = true;
    const ctx = this.ctx;
    if (ctx) this.nextTime = ctx.currentTime + 0.08;
    this.timer = setInterval(this.tick, 30);
  }

  stopMusic(): void {
    this.musicOn = false;
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  private tick = (): void => {
    const ctx = this.ctx;
    if (!ctx || !this.musicOn) return;
    // timers get throttled in background tabs: skip ahead instead of bursting
    if (this.nextTime < ctx.currentTime - 0.25) this.nextTime = ctx.currentTime + 0.05;
    while (this.nextTime < ctx.currentTime + 0.14) {
      const theme = this.boss;
      const dur = theme ? 60 / theme.bpm / 4 : STEP;
      try {
        if (theme) {
          this.playBossStep(this.bossStep, this.nextTime, theme, this.bossLayer);
          this.bossStep = (this.bossStep + 1) % 64;
        } else {
          this.playStep(this.step, this.nextTime);
          this.step = (this.step + 1) % 64;
        }
      } catch {
        /* never let a scheduling hiccup break the game */
      }
      this.nextTime += dur;
    }
  };

  private playStep(step: number, t: number): void {
    const music = this.music;
    if (!music) return;
    const bar = step >> 4;
    const s = step & 15;
    const I = this.intensity;

    if (s === 0) this.pad(PAD[bar], t, STEP * 16, I >= 1 ? 0.014 : 0.022);

    if (I >= 1 ? (s & 1) === 0 : s === 0 || s === 8) {
      this.filtered(
        'sawtooth',
        midi(BASS[bar] + (s === 14 ? 12 : 0)),
        t,
        I >= 1 ? 0.16 : 0.55,
        I >= 1 ? 0.15 : 0.11,
        I >= 1 ? 620 : 380,
        5,
        music,
        180,
      );
    }

    if (I >= 1 && (I >= 4 ? (s & 3) === 0 : s === 0 || s === 8)) {
      this.voice('sine', 150, 44, t, 0.17, 0.5, music, 0.002);
    }

    if (I >= 2 && (s & 3) === 2) this.noiseAt(t, 0.035, 0.075, 'highpass', 7200, 7200, 0.7, music);
    else if (I >= 5 && (s & 1) === 1) this.noiseAt(t, 0.02, 0.035, 'highpass', 8200, 8200, 0.7, music);

    if (I >= 3 && (s === 4 || s === 12)) {
      this.noiseAt(t, 0.1, 0.13, 'bandpass', 1700, 1300, 1.1, music);
    }

    if (I >= 3 || (I === 0 && (s & 3) === 0)) {
      const note = ARP[bar][ARP_PAT[s]];
      this.filtered(
        'square',
        midi(note),
        t,
        0.13,
        I >= 3 ? 0.05 : 0.04,
        2200,
        1,
        this.arpSend ?? music,
        900,
      );
    }
  }

  /** One 16th of a boss theme: four-on-the-floor drums, a driving bass, a lead and the layered extras. */
  private playBossStep(step: number, t: number, theme: BossTheme, layer: number): void {
    const out = this.bossOut;
    if (!out) return;
    const sd = 60 / theme.bpm / 4;
    const bar = (step >> 4) & 3;
    const s = step & 15;
    const chord = chordFor(theme, theme.prog[bar]);
    const drive = theme.drive;
    const hot = layer >= 1;
    const desperate = layer >= 2;

    // kick: four on the floor, with a syncopated push once enraged
    if (s % 4 === 0) this.voice('sine', 165, 42, t, 0.22, 0.6 + drive * 0.12, out, 0.002);
    if (hot && (s === 6 || s === 14)) this.voice('sine', 150, 42, t, 0.12, 0.34, out, 0.002);

    // clap on 2 and 4
    if (s === 4 || s === 12) this.noiseAt(t, 0.16, 0.2 + drive * 0.12, 'bandpass', 1900, 1400, 1.2, out);

    // hats: off-beat 8ths, 16ths once enraged
    if (s % 4 === 2 || (hot && s % 2 === 1)) {
      this.noiseAt(t, 0.04, 0.06 + drive * 0.04, 'highpass', 7800, 7800, 0.7, out);
    }

    // bass: 8ths (16ths once enraged), filter opening with drive
    if (s % 2 === 0 || hot) {
      this.filtered(
        'sawtooth',
        midi(chord[0] - 12),
        t,
        sd * (hot ? 1.5 : 1.9),
        0.15 + drive * 0.05,
        260 + drive * 640,
        5 + drive * 5,
        out,
        120 + drive * 70,
      );
    }

    // chord bed on each bar
    if (s === 0) this.bossPad(chord.map((n) => n + 12), t, sd * 16, 0.045 + drive * 0.02, out);

    // lead
    if (theme.lead === 'arp') {
      const pat = [0, 1, 2, 1, 3, 2, 1, 2, 0, 2, 3, 2, 1, 2, 0, 1];
      const all = [chord[0] + 12, chord[1] + 12, chord[2] + 12, chord[0] + 24];
      const n = all[pat[s]];
      this.voice('square', midi(n), midi(n), t, sd * 1.4, 0.035 + drive * 0.02, out, 0.003);
    } else if (theme.lead === 'stab') {
      if (s === 0 || s === 6 || s === 10) {
        for (const n of chord) {
          this.voice('sawtooth', midi(n + 12), midi(n + 12), t, sd * 2.2, 0.03 + drive * 0.015, out, 0.004);
        }
      }
    } else if (s % 2 === 0) {
      const n = (s % 4 === 0 ? chord[0] : chord[2]) + 12;
      this.voice('square', midi(n), midi(n), t, sd * 1.3, 0.04 + drive * 0.015, out, 0.003);
    }

    // final push: a heartbeat under everything, risers into each bar, and a siren on the finale
    if (desperate && (s === 0 || s === 3)) this.voice('sine', 74, 36, t, 0.2, s === 0 ? 0.5 : 0.3, out, 0.002);
    if (desperate && s === 8) this.noiseAt(t, sd * 8, 0.16, 'highpass', 500, 7000, 1.4, out);
    if (theme.finale && desperate && s === 0 && bar === 0) {
      this.voice('sawtooth', 240, 880, t, 0.9, 0.08, out, 0.05);
    }
  }

  /** Detuned saw pad for the boss bed. */
  private bossPad(notes: number[], t: number, dur: number, vol: number, dest: AudioNode): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 1100;
    filter.Q.value = 0.7;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.35);
    g.gain.setValueAtTime(vol, t + dur - 0.2);
    g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.4);
    filter.connect(g);
    g.connect(dest);
    for (const n of notes) {
      for (const det of [-6, 6]) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = midi(n);
        o.detune.value = det;
        o.connect(filter);
        o.start(t);
        o.stop(t + dur + 0.5);
      }
    }
  }

  private pad(notes: number[], t: number, dur: number, vol: number): void {
    const ctx = this.ctx;
    const music = this.music;
    if (!ctx || !music) return;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 760;
    filter.Q.value = 0.6;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.45);
    g.gain.setValueAtTime(vol, t + dur - 0.1);
    g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.5);
    filter.connect(g);
    g.connect(music);
    for (const n of notes) {
      for (const det of [-7, 7]) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = midi(n);
        o.detune.value = det;
        o.connect(filter);
        o.start(t);
        o.stop(t + dur + 0.55);
      }
    }
  }

  // ---------------------------------------------------------------- voices

  private voice(
    type: Wave,
    f0: number,
    f1: number,
    t: number,
    dur: number,
    vol: number,
    dest: AudioNode,
    attack = 0.005,
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(dest);
    o.start(t);
    o.stop(t + dur + 0.03);
  }

  private filtered(
    type: Wave,
    freq: number,
    t: number,
    dur: number,
    vol: number,
    cutoff: number,
    q: number,
    dest: AudioNode,
    cutoffEnd: number,
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const o = ctx.createOscillator();
    const f = ctx.createBiquadFilter();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    f.type = 'lowpass';
    f.Q.value = q;
    f.frequency.setValueAtTime(cutoff, t);
    f.frequency.exponentialRampToValueAtTime(cutoffEnd, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(f);
    f.connect(g);
    g.connect(dest);
    o.start(t);
    o.stop(t + dur + 0.03);
  }

  private noiseAt(
    t: number,
    dur: number,
    vol: number,
    type: BiquadFilterType,
    f0: number,
    f1: number,
    q: number,
    dest: AudioNode,
  ): void {
    const ctx = this.ctx;
    if (!ctx || !this.noiseBuf) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f);
    f.connect(g);
    g.connect(dest);
    src.start(t, Math.random() * Math.max(0, 1.8 - dur), dur + 0.05);
  }

  private now(): number {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  // ---------------------------------------------------------------- sfx

  pickup(): void {
    if (!this.ready) return;
    const now = this.now();
    if (now - this.lastPickup > 1.3) this.streak = 0;
    this.lastPickup = now;
    const f = midi(72 + PENTA[Math.min(this.streak, PENTA.length - 1)]);
    this.streak++;
    this.voice('triangle', f, f, now, 0.11, 0.17, this.out);
    this.voice('sine', f * 2, f * 2, now, 0.07, 0.05, this.out);
  }

  gold(): void {
    if (!this.ready) return;
    const now = this.now();
    [88, 93, 100].forEach((n, i) => {
      this.voice('triangle', midi(n), midi(n), now + i * 0.06, 0.16, 0.12, this.out);
      this.voice('sine', midi(n) * 2, midi(n) * 2, now + i * 0.06, 0.1, 0.04, this.out);
    });
  }

  dash(): void {
    if (!this.ready) return;
    const now = this.now();
    this.noiseAt(now, 0.17, 0.3, 'bandpass', 480, 2700, 1.3, this.out);
    this.voice('sine', 230, 720, now, 0.12, 0.12, this.out);
  }

  /** chain = how many kills in the current dash (1 = single). */
  kill(chain: number, heavy: boolean): void {
    if (!this.ready) return;
    const now = this.now();
    const f = midi(69 + PENTA[Math.min(Math.max(chain - 1, 0), PENTA.length - 1)]);
    this.noiseAt(now, heavy ? 0.36 : 0.21, heavy ? 0.5 : 0.36, 'lowpass', 5200, 260, 0.7, this.out);
    this.voice('triangle', heavy ? 150 : 215, 46, now, heavy ? 0.3 : 0.17, heavy ? 0.5 : 0.34, this.out);
    this.voice('square', f, f, now, 0.09, 0.05, this.out);
    this.voice('sine', f * 2, f * 2, now + 0.02, 0.13, 0.07, this.out);
  }

  /** armor break / shield pop */
  clank(): void {
    if (!this.ready) return;
    const now = this.now();
    this.voice('triangle', 1250, 320, now, 0.26, 0.2, this.out);
    this.voice('square', 1870, 900, now, 0.1, 0.05, this.out);
    this.noiseAt(now, 0.2, 0.26, 'highpass', 2600, 6200, 0.7, this.out);
  }

  boom(): void {
    if (!this.ready) return;
    const now = this.now();
    this.noiseAt(now, 0.52, 0.6, 'lowpass', 3200, 120, 0.6, this.out);
    this.voice('sine', 130, 34, now, 0.46, 0.6, this.out);
    this.voice('sawtooth', 92, 30, now, 0.26, 0.13, this.out);
  }

  nova(): void {
    if (!this.ready) return;
    const now = this.now();
    this.noiseAt(now, 0.9, 0.55, 'lowpass', 6000, 90, 0.5, this.out);
    this.voice('sine', 90, 30, now, 0.8, 0.6, this.out);
    [57, 64, 69, 76].forEach((n, i) => {
      this.voice('sawtooth', midi(n), midi(n) * 1.01, now + i * 0.03, 0.7, 0.06, this.out, 0.02);
    });
  }

  hurt(): void {
    if (!this.ready) return;
    const now = this.now();
    this.voice('sawtooth', 320, 55, now, 0.38, 0.3, this.out);
    this.voice('square', 110, 50, now, 0.2, 0.12, this.out);
    this.noiseAt(now, 0.3, 0.45, 'lowpass', 2400, 200, 0.8, this.out);
  }

  death(): void {
    if (!this.ready) return;
    const now = this.now();
    this.voice('sawtooth', 420, 28, now, 1.3, 0.34, this.out);
    this.voice('square', 210, 20, now, 1.1, 0.14, this.out);
    this.noiseAt(now, 1.2, 0.55, 'lowpass', 4200, 90, 0.6, this.out);
    for (let i = 0; i < 5; i++) {
      this.voice('triangle', midi(76 - i * 3), midi(74 - i * 3), now + 0.12 + i * 0.1, 0.18, 0.12, this.out);
    }
  }

  power(): void {
    if (!this.ready) return;
    const now = this.now();
    [72, 76, 79, 84].forEach((n, i) => {
      this.voice('triangle', midi(n), midi(n), now + i * 0.055, 0.18, 0.15, this.out);
      this.voice('square', midi(n + 12), midi(n + 12), now + i * 0.055, 0.08, 0.03, this.out);
    });
  }

  heart(): void {
    if (!this.ready) return;
    const now = this.now();
    [65, 69, 72, 77].forEach((n, i) => {
      this.voice('sine', midi(n), midi(n), now + i * 0.08, 0.3, 0.2, this.out, 0.01);
      this.voice('triangle', midi(n + 12), midi(n + 12), now + i * 0.08, 0.14, 0.05, this.out);
    });
  }

  levelUp(level: number): void {
    if (!this.ready) return;
    const now = this.now();
    const base = 72 + Math.min(level, 10);
    this.voice('triangle', midi(base), midi(base), now, 0.08, 0.12, this.out);
    this.voice('triangle', midi(base + 7), midi(base + 7), now + 0.06, 0.14, 0.13, this.out);
  }

  wave(): void {
    if (!this.ready) return;
    const now = this.now();
    this.filtered('sawtooth', midi(64), now, 0.16, 0.12, 2000, 1, this.out, 700);
    this.filtered('sawtooth', midi(69), now + 0.13, 0.34, 0.13, 2400, 1, this.out, 500);
  }

  waveClear(): void {
    if (!this.ready) return;
    const now = this.now();
    [69, 73, 76, 81, 85].forEach((n, i) => {
      this.voice('triangle', midi(n), midi(n), now + i * 0.07, 0.24, 0.13, this.out);
      this.voice('sine', midi(n + 12), midi(n + 12), now + i * 0.07, 0.16, 0.05, this.out);
    });
  }

  charge(): void {
    if (!this.ready) return;
    this.voice('sine', 1320, 1760, this.now(), 0.07, 0.07, this.out);
  }

  spawn(): void {
    if (!this.ready) return;
    this.voice('sine', 190, 95, this.now(), 0.13, 0.06, this.out);
  }

  lunge(): void {
    if (!this.ready) return;
    const now = this.now();
    this.voice('sawtooth', 280, 920, now, 0.2, 0.07, this.out);
    this.noiseAt(now, 0.2, 0.1, 'bandpass', 900, 3200, 2, this.out);
  }

  fuse(): void {
    if (!this.ready) return;
    this.voice('square', 990, 990, this.now(), 0.06, 0.05, this.out);
  }

  click(): void {
    if (!this.ready) return;
    this.voice('triangle', 880, 660, this.now(), 0.07, 0.12, this.out);
  }

  gameOver(): void {
    if (!this.ready) return;
    const now = this.now();
    [69, 67, 64, 57].forEach((n, i) => {
      this.voice('triangle', midi(n), midi(n), now + i * 0.17, 0.42, 0.15, this.out, 0.01);
      this.voice('sine', midi(n - 12), midi(n - 12), now + i * 0.17, 0.42, 0.12, this.out, 0.01);
    });
  }

  record(): void {
    if (!this.ready) return;
    const now = this.now();
    [69, 73, 76, 81, 85, 88].forEach((n, i) => {
      this.voice('triangle', midi(n), midi(n), now + i * 0.09, 0.3, 0.14, this.out);
      this.voice('square', midi(n), midi(n), now + i * 0.09, 0.16, 0.035, this.out);
    });
  }

  /** Warning sting when a Mini-Boss or Level Boss enters. */
  bossIntro(major: boolean): void {
    if (!this.ready) return;
    const now = this.now();
    this.voice('sine', major ? 110 : 135, 32, now, major ? 0.9 : 0.55, 0.5, this.out, 0.01);
    const notes = major ? [57, 56, 52, 45] : [64, 63, 57];
    notes.forEach((n, i) => {
      this.filtered('sawtooth', midi(n), now + i * 0.13, 0.36, 0.16, 2600, 1.4, this.out, 360);
      this.voice('square', midi(n - 12), midi(n - 12), now + i * 0.13, 0.28, 0.06, this.out, 0.01);
    });
  }

  /** Heavy slash landing on a boss without killing it yet. */
  bossHit(): void {
    if (!this.ready) return;
    const now = this.now();
    this.noiseAt(now, 0.22, 0.42, 'lowpass', 4600, 280, 0.9, this.out);
    this.voice('triangle', 210, 52, now, 0.22, 0.44, this.out);
    this.voice('square', 640, 320, now, 0.09, 0.07, this.out);
  }

  /** Boss enrages, or hits its final push. */
  bossPhase(): void {
    if (!this.ready) return;
    const now = this.now();
    this.voice('sawtooth', 160, 620, now, 0.45, 0.15, this.out, 0.02);
    this.noiseAt(now, 0.45, 0.38, 'bandpass', 600, 3400, 1.6, this.out);
    [57, 60, 63, 69].forEach((n, i) => {
      this.voice('triangle', midi(n), midi(n), now + i * 0.06, 0.24, 0.12, this.out);
    });
  }

  /** Boss defeated: a heavy impact, then a rising brass-like victory stab. */
  bossDown(major: boolean): void {
    if (!this.ready) return;
    const now = this.now();
    this.noiseAt(now, 1.0, 0.6, 'lowpass', 5200, 80, 0.6, this.out);
    this.voice('sine', major ? 110 : 150, 28, now, 1.0, 0.65, this.out, 0.003);
    const notes = major ? [57, 61, 64, 69, 73, 76, 81] : [64, 69, 73, 76];
    notes.forEach((n, i) => {
      const t = now + 0.14 + i * 0.075;
      this.voice('triangle', midi(n), midi(n), t, 0.45, 0.2, this.out, 0.01);
      this.voice('sawtooth', midi(n - 12), midi(n - 12), t, 0.4, 0.06, this.out, 0.01);
    });
  }

  /** Ranged plasma bolt fired by Sentinels and Bosses. */
  shoot(): void {
    if (!this.ready) return;
    const now = this.now();
    this.voice('triangle', 980, 310, now, 0.11, 0.07, this.out);
  }

  /** Player dashes cleanly through an enemy projectile. */
  slice(): void {
    if (!this.ready) return;
    const now = this.now();
    this.voice('sine', 1480, 2240, now, 0.07, 0.08, this.out);
  }

  /** Triumphant fanfare for conquering Floor 100. */
  victory(): void {
    if (!this.ready) return;
    const now = this.now();
    [69, 73, 76, 81, 85, 88, 93].forEach((n, i) => {
      this.voice('triangle', midi(n), midi(n), now + i * 0.095, 0.48, 0.18, this.out, 0.01);
      this.voice('sine', midi(n + 12), midi(n + 12), now + i * 0.095, 0.36, 0.08, this.out, 0.01);
      this.voice('square', midi(n - 12), midi(n - 12), now + i * 0.095, 0.28, 0.04, this.out, 0.01);
    });
  }
}

/** Shared instance: survives React strict-mode remounts. */
export const audio = new AudioEngine();
