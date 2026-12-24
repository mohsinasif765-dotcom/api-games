/**
 * Speed Racing sounds (Web Audio). Effects are synthesized: chip clicks, the
 * selection light's ticks, an engine roar for the race, the stop and a win
 * jingle. Music is the racing loop already in /sounds/car (Bounty Racing),
 * decoded once and looped without a gap. Settings has separate Sound and
 * Music volumes (0–100). Browsers allow audio only after a user gesture, so
 * the context is made on first use.
 */

const MUSIC_URL = '/sounds/car/bg-loop.mp3';
/** Exact loop length of bg-loop.mp3 (its end is crossfaded into its start). */
const MUSIC_LOOP_SECS = 228659 / 44100;

let ctx: AudioContext | null = null;
let sfxBus: GainNode | null = null;
let musicBus: GainNode | null = null;
let soundVol = 0.8;
let musicVol = 0.5;
let musicBuf: Promise<AudioBuffer | null> | null = null;
let musicSrc: AudioBufferSourceNode | null = null;
let musicWanted = false;
let engine: { osc: OscillatorNode; osc2: OscillatorNode; g: GainNode } | null = null;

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
      musicBus.gain.value = musicVol * 0.6;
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
  if (musicBus) musicBus.gain.value = musicVol * 0.6;
  if (musicVol === 0) stopMusic();
  else if (musicWanted && !musicSrc) void startMusic();
}

function tone(
  freq: number,
  dur: number,
  opts: { type?: OscillatorType; gain?: number; at?: number; slideTo?: number } = {},
) {
  const a = audio();
  if (!a || !sfxBus || soundVol === 0) return;
  const t0 = a.currentTime + (opts.at ?? 0);
  const osc = a.createOscillator();
  const g = a.createGain();
  osc.type = opts.type ?? 'sine';
  osc.frequency.setValueAtTime(freq, t0);
  if (opts.slideTo) osc.frequency.exponentialRampToValueAtTime(opts.slideTo, t0 + dur);
  const peak = opts.gain ?? 0.2;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(peak, t0 + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g).connect(sfxBus);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

function noise(dur: number, opts: { gain?: number; at?: number; freq?: number; q?: number } = {}) {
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
  f.frequency.value = opts.freq ?? 2400;
  f.Q.value = opts.q ?? 1.2;
  const g = a.createGain();
  g.gain.value = opts.gain ?? 0.25;
  src.connect(f).connect(g).connect(sfxBus);
  src.start(t0);
}

export const sfx = {
  /** Unlock audio on the first tap (and start music if it is on). */
  unlock() {
    audio();
    musicWanted = true;
    if (musicVol > 0 && !musicSrc) void startMusic();
  },
  chip() {
    noise(0.05, { freq: 3800, q: 2.5, gain: 0.35 });
    tone(1900, 0.06, { type: 'triangle', gain: 0.12, at: 0.01 });
  },
  select() {
    tone(1200, 0.05, { type: 'square', gain: 0.05 });
  },
  refuse() {
    tone(220, 0.16, { type: 'sawtooth', gain: 0.08, slideTo: 150 });
  },
  /** "START SELECTION": a rising whoosh. */
  start() {
    noise(0.9, { freq: 900, q: 0.7, gain: 0.3 });
    tone(220, 0.9, { type: 'sawtooth', gain: 0.06, slideTo: 880 });
  },
  /** One step of the selection light (pitch rises with speed). */
  tick(speed = 0.5) {
    tone(700 + speed * 900, 0.045, { type: 'square', gain: 0.045 });
  },
  /** Engine roar for the race; follows the light's speed (0–1). */
  engine(speed: number) {
    const a = audio();
    if (!a || !sfxBus || soundVol === 0) return;
    if (!engine) {
      const osc = a.createOscillator();
      const osc2 = a.createOscillator();
      const g = a.createGain();
      const lp = a.createBiquadFilter();
      osc.type = 'sawtooth';
      osc2.type = 'square';
      lp.type = 'lowpass';
      lp.frequency.value = 900;
      g.gain.value = 0.0001;
      osc.connect(lp);
      osc2.connect(lp);
      lp.connect(g).connect(sfxBus);
      osc.start();
      osc2.start();
      engine = { osc, osc2, g };
    }
    const t = a.currentTime;
    const f = 55 + speed * 95;
    engine.osc.frequency.setTargetAtTime(f, t, 0.08);
    engine.osc2.frequency.setTargetAtTime(f * 0.5, t, 0.08);
    engine.g.gain.setTargetAtTime(0.035 + speed * 0.05, t, 0.1);
  },
  engineOff() {
    if (!engine || !ctx) return;
    const e = engine;
    engine = null;
    const t = ctx.currentTime;
    e.g.gain.setTargetAtTime(0.0001, t, 0.15);
    e.osc.stop(t + 0.8);
    e.osc2.stop(t + 0.8);
  },
  /** The light stops on the winner. */
  land() {
    tone(523, 0.18, { type: 'triangle', gain: 0.2 });
    tone(784, 0.3, { type: 'triangle', gain: 0.18, at: 0.1 });
  },
  /** Win jingle; bigger wins ring longer. */
  win(mult: number) {
    const notes = mult >= 10 ? [523, 659, 784, 1047, 1319, 1568] : [523, 659, 784, 1047];
    notes.forEach((f, i) => tone(f, 0.22, { type: 'triangle', gain: 0.16, at: i * 0.09 }));
    tone(1568, 0.6, { type: 'sine', gain: 0.1, at: notes.length * 0.09 });
  },
};

async function loadMusic(a: AudioContext): Promise<AudioBuffer | null> {
  try {
    const res = await fetch(MUSIC_URL);
    if (!res.ok) return null;
    return await a.decodeAudioData(await res.arrayBuffer());
  } catch {
    return null;
  }
}

async function startMusic() {
  const a = audio();
  if (!a || !musicBus || musicVol === 0 || musicSrc) return;
  musicBuf ??= loadMusic(a);
  const buf = await musicBuf;
  if (!buf || musicSrc || musicVol === 0 || !musicWanted) return;
  const src = a.createBufferSource();
  src.buffer = buf;
  src.loop = true;
  src.loopStart = 0;
  src.loopEnd = Math.min(MUSIC_LOOP_SECS, buf.duration);
  src.connect(musicBus);
  src.start();
  musicSrc = src;
}

export function stopMusic() {
  if (!musicSrc) return;
  try {
    musicSrc.stop();
  } catch {
    /* already stopped */
  }
  musicSrc.disconnect();
  musicSrc = null;
}

/** Pause audio while the page is hidden (WebView in the background). */
export function setHidden(hidden: boolean) {
  if (!ctx) return;
  if (hidden) void ctx.suspend().catch(() => {});
  else void ctx.resume().catch(() => {});
}
