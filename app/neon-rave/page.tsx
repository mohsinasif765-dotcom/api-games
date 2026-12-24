'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import styles from './neon.module.css';
import {
  BET_STEPS,
  COLS,
  DEFAULT_BET,
  FILLER,
  FREE_SPINS,
  POPUP_ART,
  ROWS,
  SLUG,
  SYMBOL_ART,
  SYMBOL_BY_ID,
  UI_ART,
  WILD_REEL,
  fmt,
  short,
  type Screen,
  type SpinResponse,
} from './config';
import { NeonRaveSplash } from './NeonRaveSplash';
import { RankingPopup, RecordPopup, RulesPopup } from './NeonRavePopups';
import { BEAT, setVolumes, sfx, startMusic, stopMusic } from './sfx';
import { bootstrapPlayerSession } from '@/lib/bootstrapPlayerSession';
import {
  fetchMe,
  fetchRevenueBoard,
  gameApiFetch,
  getStoredApiKey,
  type RevenueRankRow,
} from '@/lib/game-api-client';
import { preloadImages } from '@/lib/preloadImages';

const PREFS = 'neon_rave.prefs';
/** Rows each reel strip keeps: one extra symbol above and below the 3 shown. */
const REST_ROWS = 5;
/** Loop strip: the current 5 symbols + 7 more, three times (one lap = 12 rows). */
const LAP = 12;
/** Symbols that pass by while a reel lands. */
const LAND_ROWS = 8;
/** Idle banner lines (our own wording). */
const TIPS = [
  '243 WAYS TO WIN',
  '3 RAVE ON SCATTERS AWARD 8 FREE SPINS',
  'IN FREE SPINS REEL 3 TURNS FULL WILD',
  'MYSTERY NOTES ALL TURN INTO ONE SYMBOL',
];

type Popup = 'record' | 'rules' | 'ranking';
type Reel = { key: number; mode: 'rest' | 'loop' | 'land'; rows: string[] };
type WinFx = { key: number; cells: Set<number>; amount: number };
type Feature = { kind: 'intro' } | { kind: 'outro'; amount: number };
type Prefs = { bet: number; sound: boolean; turbo: boolean };
const DEFAULT_PREFS: Prefs = { bet: DEFAULT_BET, sound: true, turbo: false };

function loadPrefs(): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS) || '{}') as Partial<Prefs>;
    return {
      bet: BET_STEPS.includes(Number(p.bet)) ? Number(p.bet) : DEFAULT_PREFS.bet,
      sound: p.sound !== false,
      turbo: !!p.turbo,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));
const filler = () => FILLER[Math.floor(Math.random() * FILLER.length)];
const fillers = (n: number) => Array.from({ length: n }, filler);
const applyVolumes = (on: boolean) => setVolumes(on ? 80 : 0, on ? 40 : 0);

/** Screen shown before the first spin (each reel top to bottom). */
const DEMO: string[][] = [
  ['g', 'a', 'd'],
  ['a', 'q', 'k'],
  ['d', 'q', 'h'],
  ['q', 'k', 'a'],
  ['g', 'h', 'a'],
];
let nextKey = 10;
/** Falling notes on a big win: spread across the screen, out of step with each other. */
const NOTE_RAIN = Array.from({ length: 16 }, (_, k) => ({
  x: 2 + ((k * 37) % 94),
  t: 1.6 + ((k * 29) % 9) / 10,
  d: -((k * 53) % 17) / 10,
  s: 0.7 + ((k * 41) % 7) / 10,
}));

/** A number that counts up to its value. */
function useCountUp(value: number, ms = 700) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / ms);
      const v = a + (value - a) * (1 - (1 - k) ** 3);
      from.current = v;
      setShown(v);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, ms]);
  return shown;
}

/**
 * Reel 3 once the full wild leaves: symbols that can't make a win with what
 * reels 1 and 2 show (a win needs the symbol on reel 1 and on reel 2 or a wild).
 */
function plainColumn(s: Screen) {
  const cells = s.grid.split('').map((x) => (x === 'M' ? (s.reveal ?? x) : x));
  const r1 = new Set(cells.slice(0, ROWS));
  const r2 = new Set(cells.slice(ROWS, 2 * ROWS));
  const safe = FILLER.filter((x) => x !== 'W' && !(r1.has(x) && (r2.has(x) || r2.has('W'))));
  const pick = () => safe[Math.floor(Math.random() * safe.length)] ?? 'q';
  return [pick(), pick(), pick(), pick(), pick()];
}

/** What the banner says about a screen's wins: "TURNTABLE ×4 · 6 WAYS". */
function winLine(s: Screen) {
  if (s.wins.length === 0) return '';
  const best = [...s.wins].sort((a, b) => b.payout - a.payout)[0];
  const name = (SYMBOL_BY_ID[best.symbol]?.name ?? best.symbol).toUpperCase();
  const more = s.wins.length > 1 ? ` +${s.wins.length - 1} MORE` : '';
  return `${name} ×${best.n} · ${best.ways} WAY${best.ways > 1 ? 'S' : ''}${more}`;
}

export default function NeonRavePage() {
  const [reels, setReels] = useState<Reel[]>(() =>
    DEMO.map((rows, i) => ({ key: i + 1, mode: 'rest', rows: ['a', ...rows, 'k'] })),
  );
  const [splash, setSplash] = useState(true);
  const [progress, setProgress] = useState(5);
  const [balance, setBalance] = useState(0);
  const [bet, setBet] = useState(DEFAULT_PREFS.bet);
  const [sound, setSound] = useState(true);
  const [turbo, setTurbo] = useState(false);
  const [lastWin, setLastWin] = useState(0);
  const [busy, setBusy] = useState(false);
  const [auto, setAuto] = useState(false);
  const [dancing, setDancing] = useState(false);
  const [tease, setTease] = useState(false);
  const [winFx, setWinFx] = useState<WinFx | null>(null);
  const [flip, setFlip] = useState<Set<number> | null>(null);
  const [scatterFx, setScatterFx] = useState<Set<number> | null>(null);
  const [freeMode, setFreeMode] = useState(false);
  const [free, setFree] = useState<{ n: number; win: number } | null>(null);
  const [say, setSay] = useState<{ key: number; text: string; hot?: boolean } | null>(null);
  const [tip, setTip] = useState(0);
  const [feature, setFeature] = useState<Feature | null>(null);
  const [bigWin, setBigWin] = useState<{ amount: number; tier: string } | null>(null);
  const [menu, setMenu] = useState(false);
  const [popup, setPopup] = useState<Popup | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [latency, setLatency] = useState<number | null>(null);
  const [top, setTop] = useState<RevenueRankRow[]>([]);
  const [player, setPlayer] = useState<{ name: string | null; avatar: string | null }>({ name: null, avatar: null });

  const stripEls = useRef<Array<HTMLDivElement | null>>([]);
  const landed = useRef<number[]>([0, 0, 0, 0, 0]);
  const landDone = useRef<Array<(() => void) | null>>([null, null, null, null, null]);
  const slowLand = useRef<boolean[]>([false, false, false, false, false]);
  const reelsRef = useRef(reels);
  const busyRef = useRef(false);
  const betRef = useRef(bet);
  const balanceRef = useRef(0);
  const soundRef = useRef(true);
  const turboRef = useRef(false);
  const autoRef = useRef(false);
  const toastTimer = useRef<number | null>(null);
  const holdDone = useRef<(() => void) | null>(null);
  const spinRef = useRef<() => Promise<void>>(async () => {});
  const musicStarted = useRef(false);

  useEffect(() => {
    reelsRef.current = reels;
  }, [reels]);
  useEffect(() => {
    betRef.current = bet;
  }, [bet]);

  const winShown = useCountUp(lastWin, 900);
  const bigShown = useCountUp(bigWin?.amount ?? 0, 1400);
  const outroShown = useCountUp(feature?.kind === 'outro' ? feature.amount : 0, 1400);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current != null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  const savePrefs = useCallback((p: Partial<Prefs>) => {
    try {
      localStorage.setItem(PREFS, JSON.stringify({ ...loadPrefs(), ...p }));
    } catch {
      // private mode: this visit only
    }
  }, []);

  const setShownBalance = useCallback((n: number) => {
    balanceRef.current = n;
    setBalance(n);
  }, []);

  /** Music may only start after a tap; start it on the first one. */
  const kickMusic = useCallback(() => {
    if (!soundRef.current) return;
    musicStarted.current = true;
    startMusic();
    setDancing(true);
  }, []);

  const loadTop = useCallback(() => {
    if (!getStoredApiKey()) return;
    void fetchRevenueBoard(SLUG, 'day', 3).then((r) => {
      if (r.ok) setTop(r.data.rows.slice(0, 3));
    });
  }, []);

  // ─── boot ────────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    const p = loadPrefs();
    /* eslint-disable react-hooks/set-state-in-effect -- one-time read of saved prefs on mount */
    setBet(p.bet);
    setSound(p.sound);
    setTurbo(p.turbo);
    /* eslint-enable react-hooks/set-state-in-effect */
    soundRef.current = p.sound;
    turboRef.current = p.turbo;
    applyVolumes(p.sound);
    const creep = window.setInterval(() => setProgress((x) => Math.min(90, x + 6)), 180);
    (async () => {
      const [s] = await Promise.all([
        bootstrapPlayerSession(SLUG),
        preloadImages([...Object.values(SYMBOL_ART), ...UI_ART]).catch(() => {}),
      ]);
      if (cancelled) return;
      setShownBalance(s.balance);
      setPlayer({ name: s.username, avatar: s.avatarUrl });
      if (s.serverNowSentAt != null && s.serverNowReceivedAt != null) {
        setLatency(Math.max(1, Math.round(s.serverNowReceivedAt - s.serverNowSentAt)));
      }
      if (!s.apiKey) showToast('Open the game from the app to play');
      window.clearInterval(creep);
      setProgress(100);
      window.setTimeout(() => setSplash(false), 350);
      if (s.apiKey) loadTop();
      void preloadImages(POPUP_ART).catch(() => {});
    })();
    const board = window.setInterval(loadTop, 60000);
    const tips = window.setInterval(() => setTip((t) => (t + 1) % TIPS.length), 6000);
    const onVis = () => {
      if (document.hidden) stopMusic();
      else if (musicStarted.current && soundRef.current) startMusic();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelled = true;
      window.clearInterval(creep);
      window.clearInterval(board);
      window.clearInterval(tips);
      document.removeEventListener('visibilitychange', onVis);
      stopMusic();
      sfx.spinEnd();
    };
  }, [loadTop, setShownBalance, showToast]);

  // ─── reels ───────────────────────────────────────────────────
  const setReel = useCallback((i: number, mode: Reel['mode'], rows: string[]) => {
    setReels((rs) => rs.map((r, j) => (j === i ? { key: ++nextKey, mode, rows } : r)));
  }, []);

  /** A landing strip falls onto its five symbols with a small bounce. */
  useLayoutEffect(() => {
    reels.forEach((r, i) => {
      if (r.mode !== 'land' || landed.current[i] === r.key) return;
      landed.current[i] = r.key;
      const el = stripEls.current[i];
      const done = () => {
        const d = landDone.current[i];
        landDone.current[i] = null;
        d?.();
      };
      const cell = el?.firstElementChild as HTMLElement | null;
      if (!el || !cell || typeof el.animate !== 'function') {
        done();
        return;
      }
      const p = cell.getBoundingClientRect().height;
      const n = r.rows.length - REST_ROWS;
      const dur = (turboRef.current ? 380 : 520) * (slowLand.current[i] ? 2.2 : 1);
      const anim = el.animate(
        [
          { transform: `translateY(${-n * p}px)`, filter: 'blur(1.4px)', easing: 'cubic-bezier(0.22, 0.62, 0.4, 1)' },
          { offset: 0.8, transform: `translateY(${0.12 * p}px)`, filter: 'blur(0px)', easing: 'ease-in-out' },
          { transform: 'translateY(0px)', filter: 'blur(0px)' },
        ],
        { duration: dur },
      );
      anim.finished.catch(() => {}).then(done);
    });
  }, [reels]);

  /** The reels (all but the full-wild reel in free spins) start turning from what they show. */
  const startReels = useCallback((skip: number | null) => {
    setReels((rs) =>
      rs.map((r, i) => {
        if (i === skip) return r;
        const cur = r.rows.slice(0, REST_ROWS);
        const lap = [...cur, ...fillers(LAP - REST_ROWS)];
        return { key: ++nextKey, mode: 'loop', rows: [...lap, ...lap, ...lap] };
      }),
    );
  }, []);

  /** Reel `i` lands on `rows` (5 symbols: one hidden, the 3 shown, one hidden). */
  const landReel = useCallback(
    (i: number, rows: string[], slow = false) =>
      new Promise<void>((resolve) => {
        slowLand.current[i] = slow;
        landDone.current[i] = () => {
          setReel(i, 'rest', rows);
          sfx.stop(i);
          resolve();
        };
        setReel(i, 'land', [...rows, ...fillers(LAND_ROWS)]);
      }),
    [setReel],
  );

  /** Hold until the overlay is tapped away or its time is up. */
  const finishHold = useCallback(() => {
    setBigWin(null);
    setFeature(null);
    const done = holdDone.current;
    holdDone.current = null;
    done?.();
  }, []);
  const hold = useCallback(
    (show: () => void, ms: number) =>
      new Promise<void>((done) => {
        holdDone.current = done;
        show();
        window.setTimeout(() => {
          if (holdDone.current === done) finishHold();
        }, ms);
      }),
    [finishHold],
  );

  const stopAuto = useCallback(() => {
    autoRef.current = false;
    setAuto(false);
  }, []);

  const wait = useCallback((ms: number) => sleep(turboRef.current ? ms * 0.55 : ms), []);

  /**
   * Lands the turning reels on a screen, turns its mystery notes and shows
   * its wins. `freeSpin`: reel 3 is the full wild and does not turn.
   */
  const playScreen = useCallback(
    async (s: Screen, freeSpin: boolean, onWin?: () => void) => {
      const g = s.grid;
      const gap = turboRef.current ? 110 : 190;
      const targets = Array.from({ length: COLS }, (_, c) => [filler(), g[c * 3], g[c * 3 + 1], g[c * 3 + 2], filler()]);
      // Scatters on reels 1 and 3: reel 5 takes its time.
      const suspense = !freeSpin && g.slice(0, 3).includes('X') && g.slice(6, 9).includes('X');
      let scatters = 0;
      let k = 0;
      for (let c = 0; c < COLS; c++) {
        if (freeSpin && c === WILD_REEL) continue;
        if (k++ > 0) await sleep(gap);
        const last = c === COLS - 1;
        if (last && suspense) {
          setTease(true);
          await sleep(turboRef.current ? 500 : 900);
        }
        // Each reel lands while the next one waits its turn.
        const landing = landReel(c, targets[c], last && suspense);
        if (last) await landing;
        if (targets[c].slice(1, 4).includes('X')) {
          scatters++;
          const n = scatters;
          void landing.then(() => sfx.scatter(n));
        }
      }
      // Let the last landings settle before the notes turn.
      await sleep(60);
      setTease(false);
      sfx.spinEnd();

      if (s.reveal) {
        const cells = new Set<number>();
        g.split('').forEach((x, i) => {
          if (x === 'M') cells.add(i);
        });
        sfx.reveal();
        setFlip(cells);
        await wait(320);
        const turned = targets.map((rows) => rows.map((x) => (x === 'M' ? s.reveal! : x)));
        setReels((rs) =>
          rs.map((r, c) => (r.mode === 'rest' && targets[c].includes('M') ? { ...r, rows: turned[c] } : r)),
        );
        await wait(420);
        setFlip(null);
        await wait(140);
      }

      if (s.win > 0) {
        const cells = new Set(s.wins.flatMap((w) => w.cells));
        setWinFx({ key: Date.now(), cells, amount: s.win });
        setSay({ key: Date.now(), text: winLine(s), hot: true });
        onWin?.();
        const mult = s.win / betRef.current;
        sfx.win(mult);
        window.setTimeout(() => sfx.coin(), 260);
        await wait(freeSpin ? 1100 : 1300);
      }
      return scatters;
    },
    [landReel, wait],
  );

  const spin = useCallback(async () => {
    if (busyRef.current) return;
    const b = betRef.current;
    if (!getStoredApiKey()) {
      showToast('Open the game from the app to play');
      stopAuto();
      return;
    }
    if (balanceRef.current < b) {
      showToast('Not enough coins');
      stopAuto();
      void import('@/lib/flutter-bridge').then(({ openWallet }) => openWallet());
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setMenu(false);
    setWinFx(null);
    setScatterFx(null);
    setSay(null);
    setLastWin(0);
    if (!musicStarted.current) kickMusic();
    const before = balanceRef.current;
    const oldRows = reelsRef.current.map((r) => r.rows.slice(0, REST_ROWS));
    setShownBalance(before - b);
    sfx.spinStart();
    startReels(null);
    const t0 = performance.now();
    const res = await gameApiFetch<SpinResponse>(`/games/${SLUG}/spin`, {
      method: 'POST',
      body: { amount: b },
      timeoutMs: 15000,
    });
    if (res.ok) setLatency(Math.round(performance.now() - t0));
    const spent = performance.now() - t0;
    const minSpin = turboRef.current ? 380 : 650;
    if (spent < minSpin) await sleep(minSpin - spent);

    if (!res.ok) {
      await Promise.all(oldRows.map((rows, i) => sleep(i * 150).then(() => landReel(i, rows))));
      sfx.spinEnd();
      setShownBalance(before);
      showToast(res.status === 0 ? 'Network error — check your balance' : res.error || 'Spin failed');
      if (res.status === 402) void import('@/lib/flutter-bridge').then(({ openWallet }) => openWallet());
      if (res.status === 0) {
        window.setTimeout(async () => {
          const me = await fetchMe();
          if (me.ok) setShownBalance(me.data.player.coins);
        }, 1500);
      }
      stopAuto();
      busyRef.current = false;
      setBusy(false);
      return;
    }

    const r = res.data;
    // The bet is gone now; wins are added as they show.
    setShownBalance(r.balance - r.total_win);
    await playScreen(r, false, () => setLastWin(r.win));
    let shownWin = r.win;

    if (r.free) {
      // ─── free game ───
      const cells = new Set<number>();
      r.grid.split('').forEach((x, i) => {
        if (x === 'X') cells.add(i);
      });
      setWinFx(null);
      setScatterFx(cells);
      sfx.freeStart();
      await wait(900);
      await hold(() => setFeature({ kind: 'intro' }), 3200);
      setScatterFx(null);
      setFreeMode(true);
      sfx.fullWild();
      setFree({ n: 0, win: 0 });
      await wait(700);
      let freeWin = 0;
      for (let n = 0; n < r.free.spins.length; n++) {
        const fs = r.free.spins[n];
        setWinFx(null);
        setSay(null);
        setFree({ n: n + 1, win: freeWin });
        sfx.spinStart();
        startReels(WILD_REEL);
        await wait(520);
        const sofar = freeWin + fs.win;
        await playScreen(fs, true, () => {
          setFree({ n: n + 1, win: sofar });
          setLastWin(Math.min(r.win + sofar, r.total_win));
        });
        freeWin = sofar;
        shownWin = Math.min(r.win + freeWin, r.total_win);
        if (fs.win === 0) await wait(300);
      }
      setWinFx(null);
      await hold(() => setFeature({ kind: 'outro', amount: r.free!.win }), 3600);
      setFreeMode(false);
      setFree(null);
      setSay(null);
      // The full wild leaves: reel 3 shows plain symbols again.
      setReel(WILD_REEL, 'rest', plainColumn(r.free.spins[r.free.spins.length - 1]));
    }

    setShownBalance(r.balance);
    setLastWin(r.total_win);
    if (r.total_win > 0) window.setTimeout(loadTop, 1500);
    const mult = r.total_win / b;
    if (mult >= 10) {
      sfx.bigWin();
      const tier = mult >= 50 ? 'SUPER WIN' : mult >= 25 ? 'MEGA WIN' : 'BIG WIN';
      await hold(() => setBigWin({ amount: r.total_win, tier }), 3800);
    } else if (r.total_win > 0 && shownWin !== r.total_win) {
      await wait(400);
    }

    busyRef.current = false;
    setBusy(false);
    if (autoRef.current) {
      window.setTimeout(() => {
        if (autoRef.current) void spinRef.current();
      }, turboRef.current ? 250 : 450);
    }
  }, [hold, kickMusic, landReel, loadTop, playScreen, setReel, setShownBalance, showToast, startReels, stopAuto, wait]);

  useEffect(() => {
    spinRef.current = spin;
  }, [spin]);

  // ─── controls ────────────────────────────────────────────────
  const onSpin = () => {
    if (autoRef.current) {
      sfx.click();
      stopAuto();
      return;
    }
    void spin();
  };
  const onAuto = () => {
    sfx.click();
    if (autoRef.current) {
      stopAuto();
      return;
    }
    if (!getStoredApiKey()) {
      showToast('Open the game from the app to play');
      return;
    }
    autoRef.current = true;
    setAuto(true);
    showToast('Auto spin on — tap AUTO or STOP to end');
    if (!busyRef.current) void spinRef.current();
  };
  const onTurbo = () => {
    sfx.click();
    const next = !turbo;
    setTurbo(next);
    turboRef.current = next;
    savePrefs({ turbo: next });
    showToast(next ? 'Turbo on' : 'Turbo off');
  };
  const stepBet = (dir: 1 | -1) => {
    if (busy || auto) return;
    sfx.click();
    const i = BET_STEPS.indexOf(bet);
    const next = BET_STEPS[Math.max(0, Math.min(BET_STEPS.length - 1, i + dir))];
    setBet(next);
    savePrefs({ bet: next });
  };
  const toggleSound = () => {
    const next = !sound;
    setSound(next);
    soundRef.current = next;
    applyVolumes(next);
    if (next) {
      kickMusic();
      sfx.click();
    } else {
      stopMusic();
      setDancing(false);
    }
    savePrefs({ sound: next });
  };
  const open = (p: Popup) => {
    sfx.click();
    setMenu(false);
    setPopup(p);
  };
  const onExit = () => {
    sfx.click();
    void import('@/lib/flutter-bridge').then(({ closeGame }) => closeGame());
  };
  const onWallet = () => {
    sfx.click();
    void import('@/lib/flutter-bridge').then(({ openWallet }) => openWallet());
  };

  const ping = latency == null ? null : Math.min(latency, 9999);
  const seats = [0, 1, 2].map((i) => top[i] ?? null);
  const bannerText = free
    ? `FREE SPIN ${Math.max(1, free.n)} / ${FREE_SPINS} · WIN ${fmt(free.win)}`
    : say
      ? say.text
      : TIPS[tip];
  const bannerKey = free ? `free${free.n}-${free.win}` : say ? `say${say.key}` : `tip${tip}`;

  return (
    <div
      className={`${styles.root} ${dancing ? styles.dancing : ''}`}
      style={{ ['--beat' as string]: `${BEAT}s` }}
      onPointerDown={() => {
        if (!musicStarted.current) kickMusic();
      }}
    >
      <div className={styles.frame}>
        {/* ─── room: the stage scene, stretched in the middle on tall phones ─── */}
        <i className={styles.ceiling} aria-hidden />
        <i className={styles.stageTop} aria-hidden />
        <i className={styles.stageGap} aria-hidden />
        <i className={styles.stageBot} aria-hidden />

        {/* ─── floor decor (tall phones only) ─── */}
        <div className={`${styles.band} ${styles.bandBot}`} aria-hidden>
          <i className={`${styles.uplight} ${styles.up1}`} />
          <i className={`${styles.uplight} ${styles.up2}`} />
          <i className={`${styles.uplight} ${styles.up3}`} />
          <i className={`${styles.tower} ${styles.towerL}`} />
          <i className={`${styles.tower} ${styles.towerR}`} />
          <i className={styles.eq} />
        </div>

        {/* ─── stage: DJ, speakers, ranking, reels, banner ─── */}
        <div className={`${styles.band} ${styles.bandMid}`}>
          <i className={`${styles.beam} ${styles.beamL}`} aria-hidden />
          <i className={`${styles.beam} ${styles.beamR}`} aria-hidden />
          <i className={`${styles.speaker} ${styles.spkL}`} aria-hidden />
          <i className={`${styles.speaker} ${styles.spkR}`} aria-hidden />
          <i className={styles.dj} aria-hidden />

          <button type="button" className={styles.ranking} aria-label="Today's top winners" onClick={() => open('ranking')}>
            {seats.map((s, i) => (
              <span
                key={s?.playerId ?? `empty${i}`}
                className={`${styles.seat} ${s?.avatarUrl ? '' : styles.seatEmpty}`}
                style={{
                  top: `calc(${77 + i * 69.3} * var(--u))`,
                  ...(s?.avatarUrl ? { backgroundImage: `url(${JSON.stringify(s.avatarUrl)})` } : {}),
                }}
                title={s ? `${s.username} · ${short(s.revenue)}` : undefined}
              />
            ))}
          </button>

          <div className={`${styles.machine} ${tease ? styles.tease : ''} ${freeMode ? styles.machineFree : ''}`}>
            {Array.from({ length: COLS * ROWS }, (_, i) => (
              <i
                key={i}
                className={`${styles.cell} ${(Math.floor(i / ROWS) + (i % ROWS)) % 2 ? styles.cellBlue : ''}`}
                style={{ left: `calc(${7 + 116 * Math.floor(i / ROWS)} * var(--u))`, top: `calc(${7 + 116 * (i % ROWS)} * var(--u))` }}
              />
            ))}
            {reels.map((r, c) => (
              <div key={c} className={styles.reel} style={{ left: `calc(${7 + 116 * c} * var(--u))` }}>
                {freeMode && c === WILD_REEL ? (
                  <span className={styles.fullWild} role="img" aria-label="Full wild" />
                ) : (
                  <div
                    key={r.key}
                    ref={(el) => {
                      stripEls.current[c] = el;
                    }}
                    className={`${styles.strip} ${r.mode === 'loop' ? styles.loop : ''}`}
                  >
                    {r.rows.map((code, k) => {
                      const shown = r.mode === 'rest' && k >= 1 && k <= 3;
                      const at = c * ROWS + k - 1;
                      let fx = '';
                      if (shown && flip?.has(at)) fx = styles.symFlip;
                      else if (shown && scatterFx) fx = scatterFx.has(at) ? styles.symScatter : styles.symDim;
                      else if (shown && winFx) fx = winFx.cells.has(at) ? styles.symWin : styles.symDim;
                      return (
                        <span
                          key={k}
                          className={`${styles.sym} ${code === 'X' ? styles.symWide : ''} ${fx}`}
                          style={{ backgroundImage: `url(${SYMBOL_ART[code] ?? SYMBOL_ART.q})` }}
                        />
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
            {winFx &&
              [...winFx.cells].map((i) => (
                <i
                  key={`${winFx.key}-${i}`}
                  className={styles.winCell}
                  style={{ left: `calc(${7 + 116 * Math.floor(i / ROWS)} * var(--u))`, top: `calc(${7 + 116 * (i % ROWS)} * var(--u))` }}
                />
              ))}
            {winFx && (
              <div key={`w${winFx.key}`} className={styles.winPop}>
                +{fmt(winFx.amount)}
              </div>
            )}
          </div>

          <div className={`${styles.banner} ${free ? styles.bannerFree : say?.hot ? styles.bannerHot : ''}`}>
            <span key={bannerKey}>{bannerText}</span>
          </div>
        </div>

        {/* ─── control bar and counters ─── */}
        <div className={`${styles.band} ${styles.bandBot}`}>
          <i className={styles.rail} aria-hidden />
          <button
            type="button"
            className={`${styles.btn} ${styles.bAuto} ${auto ? styles.bAutoOn : ''}`}
            aria-label={auto ? 'Stop auto spin' : 'Auto spin'}
            aria-pressed={auto}
            onClick={onAuto}
          />
          <button
            type="button"
            className={`${styles.btn} ${styles.bMinus}`}
            aria-label="Lower bet"
            disabled={busy || auto || bet === BET_STEPS[0]}
            onClick={() => stepBet(-1)}
          />
          <button
            type="button"
            className={`${styles.play} ${busy ? styles.playBusy : ''} ${auto ? styles.playStop : ''}`}
            aria-label={auto ? 'Stop auto spin' : 'Spin'}
            disabled={busy && !auto}
            onClick={onSpin}
          >
            <i className={styles.playShine} aria-hidden />
            <i className={styles.playIcon} aria-hidden />
          </button>
          <button
            type="button"
            className={`${styles.btn} ${styles.bPlus}`}
            aria-label="Raise bet"
            disabled={busy || auto || bet === BET_STEPS[BET_STEPS.length - 1]}
            onClick={() => stepBet(1)}
          />
          <button
            type="button"
            className={`${styles.btn} ${styles.bTurbo} ${turbo ? styles.bTurboOn : ''}`}
            aria-label={turbo ? 'Turbo on' : 'Turbo off'}
            aria-pressed={turbo}
            onClick={onTurbo}
          />

          <button type="button" className={`${styles.counter} ${styles.cWallet}`} aria-label={`Balance ${fmt(balance)}, add coins`} onClick={onWallet}>
            <span>{balance < 1e7 ? fmt(balance) : short(balance)}</span>
          </button>
          <div className={`${styles.counter} ${styles.cBet}`} aria-label={`Bet ${fmt(bet)}`}>
            <span>{short(bet)}</span>
          </div>
          <div className={`${styles.counter} ${styles.cWin} ${lastWin > 0 ? styles.cWinOn : ''}`} aria-label={`Win ${fmt(lastWin)}`}>
            <span>{lastWin < 1e7 ? fmt(winShown) : short(winShown)}</span>
          </div>
        </div>

        {/* ─── top corner: signal and menu (last, so the open menu covers the rest) ─── */}
        <div className={`${styles.band} ${styles.bandTop}`}>
          <div
            className={`${styles.ping} ${ping != null && ping > 600 ? styles.pingBad : ping != null && ping > 300 ? styles.pingSlow : ''}`}
            aria-label={ping == null ? 'Latency unknown' : `Latency ${ping} ms`}
          >
            <i aria-hidden />
            <span>{ping == null ? '--' : `${ping}ms`}</span>
          </div>
          {menu && <div className={styles.menuShade} onPointerDown={() => setMenu(false)} aria-hidden />}
          {menu && (
            <div className={styles.dropdown} role="menu">
              <button type="button" role="menuitem" className={`${styles.mItem} ${styles.mRecord}`} style={{ top: 'calc(107 * var(--u))' }} aria-label="Record" onClick={() => open('record')} />
              <button type="button" role="menuitem" className={`${styles.mItem} ${styles.mHelp}`} style={{ top: 'calc(197 * var(--u))' }} aria-label="Rules" onClick={() => open('rules')} />
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={sound}
                className={`${styles.mItem} ${sound ? styles.mSound : styles.mMuted}`}
                style={{ top: 'calc(287 * var(--u))' }}
                aria-label={sound ? 'Sound on' : 'Sound off'}
                onClick={toggleSound}
              />
              <button type="button" role="menuitem" className={`${styles.mItem} ${styles.mExit}`} style={{ top: 'calc(377 * var(--u))' }} aria-label="Exit" onClick={onExit} />
            </div>
          )}
          <button
            type="button"
            className={`${styles.menuBtn} ${menu ? styles.menuOn : ''}`}
            aria-label="Menu"
            aria-expanded={menu}
            onClick={() => {
              sfx.click();
              setMenu((m) => !m);
            }}
          />
        </div>
      </div>

      {feature && (
        <button type="button" className={styles.feature} onClick={finishHold} aria-label="Continue">
          <span className={styles.featureRays} aria-hidden />
          {feature.kind === 'intro' ? (
            <>
              <span className={styles.featureTitle}>FREE SPINS</span>
              <span className={styles.featureCount}>×{FREE_SPINS}</span>
              <span className={styles.featureNote}>Reel 3 turns full wild</span>
            </>
          ) : (
            <>
              <span className={styles.featureTitle}>FREE GAME WIN</span>
              <span className={styles.featureAmount}>{fmt(outroShown)}</span>
            </>
          )}
        </button>
      )}
      {bigWin && (
        <button type="button" className={styles.big} onClick={finishHold} aria-label="Close">
          <span className={styles.featureRays} aria-hidden />
          <span className={styles.notes} aria-hidden>
            {NOTE_RAIN.map((n, k) => (
              <i key={k} style={{ left: `${n.x}%`, animationDuration: `${n.t}s`, animationDelay: `${n.d}s`, scale: String(n.s) }} />
            ))}
          </span>
          <span className={styles.bigTier}>{bigWin.tier}</span>
          <span className={styles.bigAmount}>{fmt(bigShown)}</span>
        </button>
      )}
      {toast && <div className={styles.toast}>{toast}</div>}

      {popup === 'record' && <RecordPopup onClose={() => setPopup(null)} />}
      {popup === 'rules' && <RulesPopup bet={bet} onClose={() => setPopup(null)} />}
      {popup === 'ranking' && (
        <RankingPopup onClose={() => setPopup(null)} me={{ name: player.name, avatar: player.avatar }} />
      )}

      <NeonRaveSplash progress={progress} visible={splash} />
    </div>
  );
}
