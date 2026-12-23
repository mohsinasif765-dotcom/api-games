/**
 * Small synthesized sound effects (Web Audio, no files). The game has no
 * recorded audio yet; these stay quiet and short. Browsers only allow audio
 * after a user gesture, so the context is created/resumed lazily on use.
 */

let ctx: AudioContext | null = null;
let muted = false;

const KEY = 'crash.sound';

export function loadMuted(): boolean {
  try {
    muted = localStorage.getItem(KEY) === 'off';
  } catch {
    muted = false;
  }
  return muted;
}

export function setMuted(next: boolean) {
  muted = next;
  try {
    localStorage.setItem(KEY, next ? 'off' : 'on');
  } catch {
    // private mode: keep it for this visit only
  }
}

function audio(): AudioContext | null {
  if (muted || typeof window === 'undefined') return null;
  if (!ctx) {
    const C =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!C) return null;
    try {
      ctx = new C();
    } catch {
      return null;
    }
  }
  if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
  return ctx;
}

function tone(
  freq: number,
  dur: number,
  opts: { type?: OscillatorType; gain?: number; at?: number; slideTo?: number } = {},
) {
  const a = audio();
  if (!a) return;
  const t0 = a.currentTime + (opts.at ?? 0);
  const osc = a.createOscillator();
  const g = a.createGain();
  osc.type = opts.type ?? 'sine';
  osc.frequency.setValueAtTime(freq, t0);
  if (opts.slideTo) osc.frequency.exponentialRampToValueAtTime(opts.slideTo, t0 + dur);
  const peak = opts.gain ?? 0.07;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(peak, t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g).connect(a.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

function noise(dur: number, opts: { gain?: number; from?: number; to?: number } = {}) {
  const a = audio();
  if (!a) return;
  const len = Math.floor(a.sampleRate * dur);
  const buf = a.createBuffer(1, len, a.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = a.createBufferSource();
  src.buffer = buf;
  const f = a.createBiquadFilter();
  f.type = 'lowpass';
  const t0 = a.currentTime;
  f.frequency.setValueAtTime(opts.from ?? 1800, t0);
  f.frequency.exponentialRampToValueAtTime(opts.to ?? 200, t0 + dur);
  const g = a.createGain();
  g.gain.setValueAtTime(opts.gain ?? 0.18, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(f).connect(g).connect(a.destination);
  src.start(t0);
}

export const sfx = {
  /** Last seconds of the countdown. */
  tick: () => tone(880, 0.07, { type: 'square', gain: 0.025 }),
  /** Fuel can tapped (bet placed). */
  fuel: () => tone(520, 0.09, { type: 'triangle', gain: 0.05, slideTo: 760 }),
  launch: () => noise(0.9, { gain: 0.12, from: 400, to: 2400 }),
  take: () => {
    tone(988, 0.12, { type: 'triangle', gain: 0.06 });
    tone(1319, 0.2, { type: 'triangle', gain: 0.06, at: 0.09 });
  },
  crash: () => {
    noise(0.7, { gain: 0.22, from: 1600, to: 120 });
    tone(110, 0.45, { type: 'sawtooth', gain: 0.05, slideTo: 40 });
  },
  /** Spark rising from the blast to the history strip. */
  spark: () => tone(520, 0.6, { type: 'sine', gain: 0.035, slideTo: 1560 }),
  /** Spark lands on the new result chip. */
  land: () => {
    tone(1568, 0.14, { type: 'triangle', gain: 0.05 });
    tone(2093, 0.22, { type: 'triangle', gain: 0.035, at: 0.06 });
  },
  jackpot: () => {
    [784, 988, 1175, 1568].forEach((f, i) =>
      tone(f, 0.22, { type: 'triangle', gain: 0.06, at: i * 0.11 }),
    );
  },
};
