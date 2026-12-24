/**
 * Speed Racing sounds: the same files and moments as Bounty Racing.
 *  - bet.mp3            a chip is placed
 *  - car/start.mp3      betting opens
 *  - car/stop-ready-go  betting closes ("stop… ready… go": the car starts on "go")
 *  - car/spin.mp3       looped while the car races
 *  - car/win.mp3        the result lands
 * Music is car/bg-loop.mp3 while betting is open, stopped for the race.
 *
 * Everything plays through Web Audio, decoded once, so a tap sounds at once
 * and the music loops without a gap. Settings has separate Sound and Music
 * volumes (0–100). Browsers allow audio only after a user gesture: the files
 * are fetched at load and decoded on the first tap.
 */

const FILES = {
  bet: '/sounds/bet.mp3',
  start: '/sounds/car/start.mp3',
  stop: '/sounds/car/stop-ready-go.mp3',
  spin: '/sounds/car/spin.mp3',
  win: '/sounds/car/win.mp3',
  music: '/sounds/car/bg-loop.mp3',
} as const;
type Name = keyof typeof FILES;
/** Exact loop length of bg-loop.mp3 (its end is crossfaded into its start). */
const MUSIC_LOOP_SECS = 228659 / 44100;
/** Bounty Racing restarts spin.mp3 at 0.2 s when it ends. */
const SPIN_LOOP_FROM = 0.2;
/** A sound still decoding after this long is dropped, not played late. */
const MAX_LATE_MS = 400;

type Clip = { buffer: AudioBuffer; start: number };

let ctx: AudioContext | null = null;
let sfxBus: GainNode | null = null;
let musicBus: GainNode | null = null;
let soundVol = 0.8;
let musicVol = 0.5;
const bytes = new Map<Name, Promise<ArrayBuffer | null>>();
const clips = new Map<Name, Promise<Clip | null>>();
let musicWanted = false;
let musicNode: { src: AudioBufferSourceNode; g: GainNode } | null = null;
let musicGen = 0;
let spinNode: { src: AudioBufferSourceNode; g: GainNode } | null = null;
let spinGen = 0;

function fetchBytes(name: Name): Promise<ArrayBuffer | null> {
  let p = bytes.get(name);
  if (!p) {
    p = fetch(FILES[name])
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .catch(() => null);
    bytes.set(name, p);
  }
  return p;
}

/** Start downloading every file (no audio context needed yet). */
export function preloadSounds() {
  if (typeof window === 'undefined') return;
  for (const n of Object.keys(FILES) as Name[]) void fetchBytes(n);
}

/** Opens audio; only called from a tap (sfx.unlock), as browsers require. */
function openAudio(): AudioContext | null {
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
      musicBus.gain.value = musicVol;
      musicBus.connect(ctx.destination);
    } catch {
      return null;
    }
  }
  if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
  return ctx;
}

function clip(name: Name): Promise<Clip | null> {
  let p = clips.get(name);
  if (!p) {
    const a = ctx;
    if (!a) return Promise.resolve(null);
    p = fetchBytes(name)
      // decodeAudioData detaches its input: decode a copy.
      .then((data) => (data ? a.decodeAudioData(data.slice(0)) : null))
      .then((buffer) => {
        if (!buffer) return null;
        // Some decoders keep the MP3 encoder delay as leading silence: skip it.
        const ch = buffer.getChannelData(0);
        const max = Math.min(ch.length, Math.floor(buffer.sampleRate * 0.1));
        let i = 0;
        while (i < max && Math.abs(ch[i]) < 1e-4) i += 1;
        return { buffer, start: i >= max ? 0 : i / buffer.sampleRate };
      })
      .catch(() => null);
    p.then((c) => {
      if (!c) clips.delete(name);
    });
    clips.set(name, p);
  }
  return p;
}

function play(name: Name, vol: number) {
  // Silent until the first tap opens audio (a sound queued earlier would
  // play late, on that tap), as in Bounty Racing.
  if (!ctx || soundVol === 0) return;
  const asked = performance.now();
  void clip(name).then((c) => {
    const a = ctx;
    if (!c || !a || !sfxBus || performance.now() - asked > MAX_LATE_MS) return;
    const src = a.createBufferSource();
    src.buffer = c.buffer;
    const g = a.createGain();
    g.gain.value = vol;
    src.connect(g).connect(sfxBus);
    src.start(0, c.start);
  });
}

function fadeOut(node: { src: AudioBufferSourceNode; g: GainNode }, secs: number) {
  if (!ctx) return;
  const t = ctx.currentTime;
  node.g.gain.cancelScheduledValues(t);
  node.g.gain.setValueAtTime(node.g.gain.value, t);
  node.g.gain.linearRampToValueAtTime(0, t + secs);
  try {
    node.src.stop(t + secs + 0.02);
  } catch {
    /* already stopped */
  }
}

function startMusic() {
  if (musicNode || !musicWanted || musicVol === 0 || !ctx) return;
  const gen = ++musicGen;
  void clip('music').then((c) => {
    const a = ctx;
    if (!c || !a || !musicBus || gen !== musicGen || musicNode || !musicWanted || musicVol === 0) return;
    const src = a.createBufferSource();
    src.buffer = c.buffer;
    src.loop = true;
    src.loopStart = c.start;
    src.loopEnd = Math.min(c.buffer.duration, c.start + MUSIC_LOOP_SECS);
    const g = a.createGain();
    const t = a.currentTime;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(1, t + 0.3);
    src.connect(g).connect(musicBus);
    src.start(t, c.start);
    musicNode = { src, g };
  });
}

function stopMusic() {
  musicGen += 1;
  if (!musicNode) return;
  fadeOut(musicNode, 0.3);
  musicNode = null;
}

export function setVolumes(sound: number, music: number) {
  soundVol = Math.max(0, Math.min(1, sound / 100));
  musicVol = Math.max(0, Math.min(1, music / 100));
  if (sfxBus) sfxBus.gain.value = soundVol;
  if (musicBus) musicBus.gain.value = musicVol;
  if (musicVol === 0) stopMusic();
  else startMusic();
}

export const sfx = {
  /** First tap: open audio, decode the sounds, start the music if wanted. */
  unlock() {
    if (!openAudio()) return;
    for (const n of Object.keys(FILES) as Name[]) void clip(n);
    startMusic();
  },
  /** A chip is placed. */
  chip() {
    play('bet', 0.9);
  },
  /** Betting opens. */
  start() {
    play('start', 0.9);
  },
  /** Betting closes: "stop… ready… go". */
  stop() {
    play('stop', 0.95);
  },
  /** The car races: spin.mp3 loops until spinOff. */
  spinOn() {
    if (spinNode || soundVol === 0 || !ctx) return;
    const gen = ++spinGen;
    void clip('spin').then((c) => {
      const a = ctx;
      if (!c || !a || !sfxBus || gen !== spinGen || spinNode) return;
      const src = a.createBufferSource();
      src.buffer = c.buffer;
      src.loop = true;
      src.loopStart = c.start + SPIN_LOOP_FROM;
      src.loopEnd = c.buffer.duration;
      const g = a.createGain();
      g.gain.value = 0.9;
      src.connect(g).connect(sfxBus);
      src.start(0, c.start);
      spinNode = { src, g };
    });
  },
  spinOff() {
    spinGen += 1;
    if (!spinNode) return;
    fadeOut(spinNode, 0.15);
    spinNode = null;
  },
  /** The result lands. */
  win() {
    play('win', 0.9);
  },
  /** Music plays while betting is open (Bounty Racing's round music). */
  music(on: boolean) {
    musicWanted = on;
    if (on) startMusic();
    else stopMusic();
  },
};

/** Pause audio while the page is hidden (WebView in the background). */
export function setHidden(hidden: boolean) {
  if (!ctx) return;
  if (hidden) void ctx.suspend().catch(() => {});
  else void ctx.resume().catch(() => {});
}
