/**
 * Synthesized sounds and a soft sea music loop (Web Audio, no files), as in
 * the slots: a cannon pop per shot, a net splash per hit, a coin jingle by
 * catch size, a horn when a boss swims in. Sound and music volumes (0–100)
 * come from Settings. Browsers allow audio only after a user gesture, so the
 * context is made on first use.
 */

let ctx: AudioContext | null = null;
let sfxBus: GainNode | null = null;
let musicBus: GainNode | null = null;
let soundVol = 0.8;
let musicVol = 0.4;
let musicTimer: number | null = null;
let musicStep = 0;
let lastShot = 0;
let lastHit = 0;
let lastCoin = 0;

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

// A slow, watery i–VI–III–VII loop in A minor: soft pad + bubbly arpeggio.
const CHORDS = [
  [220.0, 261.63, 329.63],
  [174.61, 220.0, 261.63],
  [261.63, 329.63, 392.0],
  [196.0, 246.94, 293.66],
];
export function startMusic() {
  if (musicTimer != null || musicVol === 0) return;
  if (!audio()) return;
  const beat = () => {
    const chord = CHORDS[Math.floor(musicStep / 8) % CHORDS.length];
    const k = musicStep % 8;
    if (k === 0) for (const f of chord) tone(f / 2, 2.6, { type: 'triangle', gain: 0.03, bus: 'music' });
    if (k % 2 === 0 || Math.random() < 0.4) {
      tone(chord[(k * 2) % 3] * (k >= 4 ? 2 : 1), 0.3, { type: 'sine', gain: 0.026, bus: 'music', slideTo: chord[(k * 2) % 3] * (k >= 4 ? 2.06 : 1.03) });
    }
    musicStep++;
  };
  beat();
  musicTimer = window.setInterval(beat, 340);
}
export function stopMusic() {
  if (musicTimer != null) window.clearInterval(musicTimer);
  musicTimer = null;
}

/** Skip a sound fired again within `ms` (fast fire would stack them up). */
function gate(last: number, ms: number) {
  const now = performance.now();
  return now - last < ms ? null : now;
}

export const sfx = {
  click: () => tone(660, 0.06, { type: 'triangle', gain: 0.04 }),
  /** The cannon fires: a soft pop with a little zap. */
  shot: () => {
    const now = gate(lastShot, 60);
    if (now == null) return;
    lastShot = now;
    tone(520, 0.09, { type: 'square', gain: 0.018, slideTo: 1100 });
    noise(0.06, { gain: 0.035, from: 2400, to: 900 });
  },
  /** A bullet opens its net on a fish. */
  hit: () => {
    const now = gate(lastHit, 45);
    if (now == null) return;
    lastHit = now;
    noise(0.12, { gain: 0.05, from: 700, to: 2600 });
    tone(300 + Math.random() * 60, 0.08, { type: 'sine', gain: 0.03, slideTo: 520 });
  },
  /** A fish is caught: a jingle that grows with the multiplier. */
  catch: (mult: number) => {
    const notes = mult >= 40 ? [523, 659, 784, 1047, 1319] : mult >= 10 ? [587, 784, 988, 1175] : [784, 1047];
    notes.forEach((f, i) => tone(f, 0.18, { type: 'triangle', gain: 0.055, at: i * 0.07 }));
  },
  /** A coin lands in the balance. */
  coin: () => {
    const now = gate(lastCoin, 40);
    if (now == null) return;
    lastCoin = now;
    tone(1568 + Math.random() * 200, 0.05, { type: 'square', gain: 0.012 });
  },
  /** A boss swims in: a low two-note horn. */
  boss: () => {
    tone(147, 0.55, { type: 'sawtooth', gain: 0.05 });
    tone(196, 0.8, { type: 'sawtooth', gain: 0.05, at: 0.5 });
    tone(294, 0.8, { type: 'triangle', gain: 0.03, at: 0.5 });
    noise(1.2, { gain: 0.03, from: 300, to: 1200, at: 0.2 });
  },
  /** A big catch (x40 and up). */
  bigCatch: () => {
    [523, 659, 784, 1047, 1319, 1047, 1319, 1568].forEach((f, i) =>
      tone(f, 0.3, { type: 'triangle', gain: 0.065, at: i * 0.11 }),
    );
    noise(0.9, { gain: 0.035, from: 3000, to: 8000, at: 0.3 });
  },
};
