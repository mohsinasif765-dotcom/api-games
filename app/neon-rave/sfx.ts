/**
 * Synthesized sounds and a dance loop (Web Audio, no files): a 124 BPM
 * four-on-the-floor beat with an off-beat hat, a bass line and chord stabs;
 * a whoosh and tick while the reels turn, a thump per reel stop, a sparkle
 * when mystery notes turn, chimes by win size, a riser for scatters and the
 * free game. The sound button switches both off (volumes 0–100). Browsers
 * allow audio only after a user gesture, so the context is made on first use.
 */

let ctx: AudioContext | null = null;
let sfxBus: GainNode | null = null;
let musicBus: GainNode | null = null;
let soundVol = 0.8;
let musicVol = 0.4;
let musicTimer: number | null = null;
let musicNext = 0;
let musicStep = 0;

/** Beat length (s) at 124 BPM; the page pulses the speakers on it. */
export const BEAT = 60 / 124;

function audio(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!ctx) {
    const C =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!C) return null;
    try {
      ctx = new C();
      sfxBus = ctx.createGain();
      sfxBus.gain.value = soundVol;
      sfxBus.connect(ctx.destination);
      musicBus = ctx.createGain();
      musicBus.gain.value = musicVol * 0.5;
      musicBus.connect(ctx.destination);
    } catch {
      return null;
    }
  }
  if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
  return ctx;
}

export function setVolumes(sound: number, music: number) {
  soundVol = Math.max(0, Math.min(1, sound / 100));
  musicVol = Math.max(0, Math.min(1, music / 100));
  if (sfxBus) sfxBus.gain.value = soundVol;
  if (musicBus) musicBus.gain.value = musicVol * 0.5;
  if (musicVol === 0) stopMusic();
}

type ToneOpts = {
  type?: OscillatorType;
  gain?: number;
  /** Start, seconds from now (or absolute with `abs`). */
  at?: number;
  abs?: boolean;
  slideTo?: number;
  bus?: 'sfx' | 'music';
  /** Low-pass cut-off (Hz). */
  lp?: number;
};

function tone(freq: number, dur: number, opts: ToneOpts = {}) {
  const a = audio();
  const bus = opts.bus === 'music' ? musicBus : sfxBus;
  if (!a || !bus) return;
  if (opts.bus !== 'music' && soundVol === 0) return;
  const t0 = opts.abs ? (opts.at ?? a.currentTime) : a.currentTime + (opts.at ?? 0);
  const osc = a.createOscillator();
  const g = a.createGain();
  osc.type = opts.type ?? 'sine';
  osc.frequency.setValueAtTime(freq, t0);
  if (opts.slideTo) osc.frequency.exponentialRampToValueAtTime(opts.slideTo, t0 + dur);
  const peak = opts.gain ?? 0.07;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(peak, t0 + Math.min(0.01, dur / 4));
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  let out: AudioNode = osc;
  if (opts.lp) {
    const f = a.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = opts.lp;
    out = osc.connect(f);
  }
  out.connect(g).connect(bus);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

function noise(
  dur: number,
  opts: { gain?: number; at?: number; abs?: boolean; from?: number; to?: number; type?: BiquadFilterType; bus?: 'sfx' | 'music' } = {},
) {
  const a = audio();
  const bus = opts.bus === 'music' ? musicBus : sfxBus;
  if (!a || !bus) return;
  if (opts.bus !== 'music' && soundVol === 0) return;
  const t0 = opts.abs ? (opts.at ?? a.currentTime) : a.currentTime + (opts.at ?? 0);
  const len = Math.max(1, Math.floor(a.sampleRate * dur));
  const buf = a.createBuffer(1, len, a.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = a.createBufferSource();
  src.buffer = buf;
  const f = a.createBiquadFilter();
  f.type = opts.type ?? 'bandpass';
  f.frequency.setValueAtTime(opts.from ?? 1200, t0);
  if (opts.to) f.frequency.exponentialRampToValueAtTime(opts.to, t0 + dur);
  const g = a.createGain();
  g.gain.setValueAtTime(opts.gain ?? 0.08, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(f).connect(g).connect(bus);
  src.start(t0);
}

// Am – F – C – G, one bar each; 16 steps a bar.
const ROOTS = [55, 43.65, 65.41, 49.0];
const STABS = [
  [440, 523.25, 659.25],
  [349.23, 440, 523.25],
  [392, 523.25, 659.25],
  [392, 493.88, 587.33],
];
const BASS = [0, 0, 12, 0, 0, 12, 0, 7, 0, 0, 12, 0, 0, 12, 7, 12];

function scheduleStep(t: number, step: number) {
  const bar = Math.floor(step / 16) % 4;
  const k = step % 16;
  const m = { bus: 'music' as const, abs: true, at: t };
  // Kick on every beat.
  if (k % 4 === 0) tone(150, 0.28, { ...m, slideTo: 42, gain: 0.32 });
  // Off-beat open hat, light closed hats on the 16ths.
  if (k % 4 === 2) noise(0.09, { ...m, gain: 0.07, from: 8000, type: 'highpass' });
  else if (k % 2 === 1) noise(0.03, { ...m, gain: 0.025, from: 9000, type: 'highpass' });
  // Clap on 2 and 4.
  if (k === 4 || k === 12) noise(0.14, { ...m, gain: 0.06, from: 1500 });
  // Bass line.
  if (k % 2 === 0 || k === 15) {
    tone(ROOTS[bar] * 2 ** (BASS[k] / 12), 0.17, { ...m, type: 'sawtooth', gain: 0.06, lp: 520 });
  }
  // Chord stabs on the off-beats of beats 1 and 3.
  if (k === 2 || k === 10 || k === 7) {
    for (const f of STABS[bar]) tone(f, 0.16, { ...m, type: 'square', gain: 0.012, lp: 2400 });
  }
}

/** Starts the loop (a look-ahead scheduler, so timers never make it limp). */
export function startMusic() {
  if (musicTimer != null || musicVol === 0) return;
  const a = audio();
  if (!a) return;
  const step = BEAT / 4;
  musicNext = a.currentTime + 0.06;
  const pump = () => {
    if (!ctx) return;
    while (musicNext < ctx.currentTime + 0.2) {
      scheduleStep(musicNext, musicStep++);
      musicNext += step;
    }
  };
  pump();
  musicTimer = window.setInterval(pump, 50);
}
export function stopMusic() {
  if (musicTimer != null) window.clearInterval(musicTimer);
  musicTimer = null;
}

let tickTimer: number | null = null;

export const sfx = {
  click: () => tone(880, 0.05, { type: 'triangle', gain: 0.05 }),
  /** Reels start: a scratch-like whoosh, then a soft tick while any reel turns. */
  spinStart: () => {
    noise(0.3, { gain: 0.08, from: 300, to: 2600 });
    tone(320, 0.18, { type: 'sawtooth', gain: 0.025, slideTo: 900, lp: 1800 });
    if (tickTimer != null) return;
    let k = 0;
    tickTimer = window.setInterval(() => {
      tone(k++ % 2 ? 1320 : 1040, 0.025, { type: 'square', gain: 0.01 });
    }, 65);
  },
  spinEnd: () => {
    if (tickTimer != null) window.clearInterval(tickTimer);
    tickTimer = null;
  },
  /** One reel stops; the last one is a little deeper. */
  stop: (reel: number) => {
    tone(170 - reel * 14, 0.13, { type: 'triangle', gain: 0.1, slideTo: 70 });
    noise(0.05, { gain: 0.05, from: 1200, to: 300 });
  },
  /** n-th scatter on the reels: rising pings. */
  scatter: (n: number) => {
    const f = [880, 1175, 1568][Math.max(0, Math.min(2, n - 1))];
    tone(f, 0.3, { type: 'triangle', gain: 0.07 });
    tone(f * 1.5, 0.35, { type: 'sine', gain: 0.03, at: 0.06 });
  },
  /** Mystery notes turn: a glittering sweep up. */
  reveal: () => {
    [1047, 1319, 1568, 2093, 2637].forEach((f, i) => tone(f, 0.18, { type: 'sine', gain: 0.04, at: i * 0.05 }));
    noise(0.5, { gain: 0.03, from: 4000, to: 12000, type: 'highpass' });
  },
  win: (mult: number) => {
    const notes = mult >= 5 ? [523, 659, 784, 1047] : mult >= 1 ? [523, 659, 784] : [659, 880];
    notes.forEach((f, i) => tone(f, 0.18, { type: 'triangle', gain: 0.06, at: i * 0.08 }));
  },
  bigWin: () => {
    [523, 659, 784, 1047, 1319, 1047, 1319, 1568].forEach((f, i) =>
      tone(f, 0.3, { type: 'triangle', gain: 0.07, at: i * 0.12 }),
    );
    noise(1, { gain: 0.035, from: 3000, to: 9000, at: 0.3 });
  },
  coin: () => tone(1760, 0.05, { type: 'square', gain: 0.014 }),
  /** Free game starts: a riser and a drop. */
  freeStart: () => {
    noise(1.2, { gain: 0.06, from: 400, to: 6000 });
    tone(220, 1.2, { type: 'sawtooth', gain: 0.03, slideTo: 880, lp: 3000 });
    tone(110, 0.5, { type: 'sine', gain: 0.25, at: 1.2, slideTo: 40 });
    [659, 784, 988, 1319].forEach((f, i) => tone(f, 0.25, { type: 'triangle', gain: 0.06, at: 1.2 + i * 0.07 }));
  },
  /** Reel 3 turns full wild. */
  fullWild: () => {
    tone(110, 0.4, { type: 'sawtooth', gain: 0.05, slideTo: 440, lp: 2000 });
    noise(0.4, { gain: 0.05, from: 800, to: 5000 });
  },
};
