/**
 * Synthesized sounds and a soft music loop (Web Audio, no files), as in Ace
 * Cascade plus the scatter and free game cues. The sound button mutes both
 * (volumes 0–100). Browsers allow audio only after a user gesture, so the
 * context is made on first use.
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

export const sfx = {
  click: () => tone(660, 0.06, { type: 'triangle', gain: 0.04 }),
  spin: () => noise(0.45, { gain: 0.07, from: 500, to: 2600 }),
  land: (col: number) => tone(300 + col * 40, 0.08, { type: 'triangle', gain: 0.05 }),
  win: (combo: number) => {
    const base = [523, 587, 659, 784][Math.min(combo, 3)];
    tone(base, 0.16, { type: 'triangle', gain: 0.06 });
    tone(base * 1.25, 0.18, { type: 'triangle', gain: 0.05, at: 0.08 });
    tone(base * 1.5, 0.26, { type: 'triangle', gain: 0.05, at: 0.16 });
  },
  pop: () => noise(0.18, { gain: 0.06, from: 2400, to: 600 }),
  wild: () => {
    tone(880, 0.14, { type: 'sine', gain: 0.05, slideTo: 1760 });
    tone(1320, 0.2, { type: 'sine', gain: 0.04, at: 0.07, slideTo: 2640 });
  },
  bigWin: () => {
    [523, 659, 784, 1047, 1319].forEach((f, i) =>
      tone(f, 0.3, { type: 'triangle', gain: 0.07, at: i * 0.12 }),
    );
  },
  coin: () => tone(1568, 0.05, { type: 'square', gain: 0.015 }),
  /** A scatter lands; `n` = scatters now on the reels (pitch climbs). */
  scatter: (n: number) => {
    const f = [784, 988, 1175, 1397, 1568][Math.max(0, Math.min(4, n - 1))];
    tone(f, 0.22, { type: 'sine', gain: 0.06 });
    tone(f * 2, 0.3, { type: 'sine', gain: 0.025, at: 0.05 });
  },
  freeStart: () => {
    [392, 523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) =>
      tone(f, 0.26, { type: 'triangle', gain: 0.065, at: i * 0.1 }),
    );
    noise(0.9, { gain: 0.04, from: 3000, to: 8000, at: 0.2 });
  },
  retrigger: () => {
    [659, 880, 1175].forEach((f, i) => tone(f, 0.2, { type: 'triangle', gain: 0.06, at: i * 0.08 }));
  },
};
