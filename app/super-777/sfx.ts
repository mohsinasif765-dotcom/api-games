/**
 * Synthesized sounds and a soft music loop (Web Audio, no files), as in
 * Slot 777: a ticking spin, a thunk per reel stop, a chime per winning line
 * and a jingle by win size. The sound button switches both off (volumes
 * 0–100). Browsers allow audio only after a user gesture, so the context is
 * made on first use.
 */

let ctx: AudioContext | null = null;
let sfxBus: GainNode | null = null;
let musicBus: GainNode | null = null;
let soundVol = 0.8;
let musicVol = 0.4;
let musicTimer: number | null = null;
let musicStep = 0;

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

function tone(
  freq: number,
  dur: number,
  opts: { type?: OscillatorType; gain?: number; at?: number; slideTo?: number; bus?: 'sfx' | 'music' } = {},
) {
  const a = audio();
  const bus = opts.bus === 'music' ? musicBus : sfxBus;
  if (!a || !bus) return;
  if (opts.bus !== 'music' && soundVol === 0) return;
  const t0 = a.currentTime + (opts.at ?? 0);
  const osc = a.createOscillator();
  const g = a.createGain();
  osc.type = opts.type ?? 'sine';
  osc.frequency.setValueAtTime(freq, t0);
  if (opts.slideTo) osc.frequency.exponentialRampToValueAtTime(opts.slideTo, t0 + dur);
  const peak = opts.gain ?? 0.07;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(peak, t0 + Math.min(0.02, dur / 4));
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g).connect(bus);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

function noise(dur: number, opts: { gain?: number; at?: number; from?: number; to?: number } = {}) {
  const a = audio();
  if (!a || !sfxBus || soundVol === 0) return;
  const t0 = a.currentTime + (opts.at ?? 0);
  const len = Math.max(1, Math.floor(a.sampleRate * dur));
  const buf = a.createBuffer(1, len, a.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = a.createBufferSource();
  src.buffer = buf;
  const f = a.createBiquadFilter();
  f.type = 'bandpass';
  f.frequency.setValueAtTime(opts.from ?? 1200, t0);
  if (opts.to) f.frequency.exponentialRampToValueAtTime(opts.to, t0 + dur);
  const g = a.createGain();
  g.gain.setValueAtTime(opts.gain ?? 0.08, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(f).connect(g).connect(sfxBus);
  src.start(t0);
}

// A slow I–vi–IV–V loop: soft triangle pad + plucked arpeggio.
const CHORDS = [
  [261.63, 329.63, 392.0],
  [220.0, 261.63, 329.63],
  [174.61, 220.0, 261.63],
  [196.0, 246.94, 293.66],
];
export function startMusic() {
  if (musicTimer != null || musicVol === 0) return;
  if (!audio()) return;
  const beat = () => {
    const chord = CHORDS[Math.floor(musicStep / 8) % CHORDS.length];
    const k = musicStep % 8;
    if (k === 0) for (const f of chord) tone(f / 2, 2.3, { type: 'triangle', gain: 0.035, bus: 'music' });
    tone(chord[k % 3] * (k >= 4 ? 2 : 1), 0.35, { type: 'sine', gain: 0.03, bus: 'music' });
    musicStep++;
  };
  beat();
  musicTimer = window.setInterval(beat, 300);
}
export function stopMusic() {
  if (musicTimer != null) window.clearInterval(musicTimer);
  musicTimer = null;
}

let tickTimer: number | null = null;

export const sfx = {
  click: () => tone(660, 0.06, { type: 'triangle', gain: 0.04 }),
  /** Reels start: a whoosh, then a soft tick while any reel turns. */
  spinStart: () => {
    noise(0.35, { gain: 0.06, from: 400, to: 2200 });
    if (tickTimer != null) return;
    let k = 0;
    tickTimer = window.setInterval(() => {
      tone(k++ % 2 ? 1180 : 980, 0.03, { type: 'square', gain: 0.012 });
    }, 70);
  },
  spinEnd: () => {
    if (tickTimer != null) window.clearInterval(tickTimer);
    tickTimer = null;
  },
  /** One reel stops; the last one is a little deeper. */
  stop: (reel: number) => {
    tone(190 - reel * 18, 0.12, { type: 'triangle', gain: 0.09, slideTo: 90 });
    noise(0.06, { gain: 0.05, from: 900, to: 300 });
  },
  /** A 7 lands on the line: a rising chime (n = 7s so far). */
  seven: (n: number) => {
    const f = [784, 988, 1319][Math.max(0, Math.min(2, n - 1))];
    tone(f, 0.25, { type: 'sine', gain: 0.06 });
    tone(f * 2, 0.3, { type: 'sine', gain: 0.025, at: 0.05 });
  },
  win: (mult: number) => {
    const notes = mult >= 10 ? [523, 659, 784, 1047] : mult >= 5 ? [523, 659, 784] : [587, 784];
    notes.forEach((f, i) => tone(f, 0.2, { type: 'triangle', gain: 0.06, at: i * 0.09 }));
  },
  bigWin: () => {
    [523, 659, 784, 1047, 1319, 1047, 1319, 1568].forEach((f, i) =>
      tone(f, 0.3, { type: 'triangle', gain: 0.07, at: i * 0.12 }),
    );
    noise(0.9, { gain: 0.035, from: 3000, to: 8000, at: 0.3 });
  },
  coin: () => tone(1568, 0.05, { type: 'square', gain: 0.015 }),
  /** One winning line lights up (n = its place in the list). */
  line: (n: number) => {
    const f = [659, 784, 880, 988, 1175][Math.max(0, Math.min(4, n))];
    tone(f, 0.16, { type: 'triangle', gain: 0.05 });
    tone(f * 1.5, 0.2, { type: 'sine', gain: 0.02, at: 0.04 });
  },
};
