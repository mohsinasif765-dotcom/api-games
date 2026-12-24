'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import styles from './super.module.css';
import {
  BET_STEPS,
  DEFAULT_BET,
  DIGIT_ART,
  FILLER,
  LINES,
  LINE_COLORS,
  POPUP_ART,
  SLUG,
  SYMBOL_ART,
  UI_ART,
  fmt,
  short,
  winCells,
  type LineWin,
  type SpinResponse,
} from './config';
import { Super777Splash } from './Super777Splash';
import { RankingPopup, RecordPopup, RulesPopup } from './Super777Popups';
import { setVolumes, sfx, startMusic, stopMusic } from './sfx';
import { bootstrapPlayerSession } from '@/lib/bootstrapPlayerSession';
import {
  fetchMe,
  fetchPeriodStats,
  fetchRevenueBoard,
  gameApiFetch,
  getStoredApiKey,
  type RevenueRankRow,
} from '@/lib/game-api-client';
import { preloadImages } from '@/lib/preloadImages';

const PREFS = 'super_777.prefs';
/** Rows each reel strip keeps: one extra symbol above and below the 3 shown. */
const REST_ROWS = 5;
/** Loop strip: the current 5 symbols + 7 more, three times (one lap = 12 rows). */
const LAP = 12;
/** Symbols that pass by while a reel lands. */
const LAND_ROWS = 8;
/** LED places on the bet readout. */
const BET_DIGITS = 7;
/** Reel geometry on the reel art (696 × 504): symbol centres. */
const CX = [148, 348, 548];
const CY = [96, 254, 412];

type Popup = 'record' | 'rules' | 'ranking';
type Reel = { key: number; mode: 'rest' | 'loop' | 'land'; rows: string[] };
type WinFx = { key: number; wins: LineWin[]; cells: Set<number>; amount: number };
type Prefs = { bet: number; sound: boolean };
const DEFAULT_PREFS: Prefs = { bet: DEFAULT_BET, sound: true };

function loadPrefs(): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS) || '{}') as Partial<Prefs>;
    return {
      bet: BET_STEPS.includes(Number(p.bet)) ? Number(p.bet) : DEFAULT_PREFS.bet,
      sound: p.sound !== false,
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
  ['M', 'D', 'C', 'D', 'G'],
  ['C', '7', '7', '7', 'W'],
  ['G', 'L', 'L', 'L', 'M'],
];
let nextKey = 10;

/** Time left until the daily ranking starts again (00:00 UTC). */
function untilReset() {
  const now = new Date();
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  const m = Math.max(0, Math.floor((next - now.getTime()) / 60000));
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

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

/** A winning line across the reel art, from edge to edge through its 3 cells. */
function linePath(line: number) {
  const rows = LINES[line];
  const y = rows.map((r) => CY[r]);
  const slope = (y[2] - y[0]) / (CX[2] - CX[0]);
  const x0 = 34;
  const x1 = 662;
  const y0 = y[0] + slope * (x0 - CX[0]);
  const y1 = y[2] + slope * (x1 - CX[2]);
  return `M${x0} ${y0} L${CX[0]} ${y[0]} L${CX[1]} ${y[1]} L${CX[2]} ${y[2]} L${x1} ${y1}`;
}

export default function Super777Page() {
  const [reels, setReels] = useState<Reel[]>(() => DEMO.map((rows, i) => ({ key: i + 1, mode: 'rest', rows })));
  const [splash, setSplash] = useState(true);
  const [progress, setProgress] = useState(5);
  const [balance, setBalance] = useState(0);
  const [bet, setBet] = useState(DEFAULT_PREFS.bet);
  const [sound, setSound] = useState(true);
  const [today, setToday] = useState(0);
  const [lastWin, setLastWin] = useState(0);
  const [busy, setBusy] = useState(false);
  const [auto, setAuto] = useState(false);
  const [tease, setTease] = useState(false);
  const [winFx, setWinFx] = useState<WinFx | null>(null);
  const [bigWin, setBigWin] = useState<{ amount: number; tier: string } | null>(null);
  const [popup, setPopup] = useState<Popup | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [latency, setLatency] = useState<number | null>(null);
  const [reset, setReset] = useState('--:--');
  const [top, setTop] = useState<RevenueRankRow[]>([]);
  const [player, setPlayer] = useState<{ id: string | null; name: string | null; avatar: string | null }>({
    id: null,
    name: null,
    avatar: null,
  });

  const stripEls = useRef<Array<HTMLDivElement | null>>([null, null, null]);
  const landed = useRef<number[]>([0, 0, 0]);
  const landDone = useRef<Array<(() => void) | null>>([null, null, null]);
  const slowLand = useRef<boolean[]>([false, false, false]);
  const reelsRef = useRef(reels);
  const busyRef = useRef(false);
  const betRef = useRef(bet);
  const balanceRef = useRef(0);
  const soundRef = useRef(true);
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

  const todayShown = useCountUp(today);
  const winShown = useCountUp(lastWin, 900);
  const bigShown = useCountUp(bigWin?.amount ?? 0, 1400);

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
    setReset(untilReset());
    /* eslint-enable react-hooks/set-state-in-effect */
    soundRef.current = p.sound;
    applyVolumes(p.sound);
    const creep = window.setInterval(() => setProgress((x) => Math.min(90, x + 6)), 180);
    (async () => {
      const [s] = await Promise.all([
        bootstrapPlayerSession(SLUG),
        preloadImages([...Object.values(SYMBOL_ART), ...UI_ART]).catch(() => {}),
      ]);
      if (cancelled) return;
      setShownBalance(s.balance);
      setPlayer({ id: s.playerId, name: s.username, avatar: s.avatarUrl });
      if (s.serverNowSentAt != null && s.serverNowReceivedAt != null) {
        setLatency(Math.max(1, Math.round(s.serverNowReceivedAt - s.serverNowSentAt)));
      }
      if (!s.apiKey) showToast('Open the game from the app to play');
      window.clearInterval(creep);
      setProgress(100);
      window.setTimeout(() => setSplash(false), 350);
      if (s.apiKey) {
        void fetchPeriodStats(SLUG, 'day').then((r) => {
          if (!cancelled && r.ok) setToday((t) => Math.max(t, r.data.win));
        });
        loadTop();
      }
      void preloadImages(POPUP_ART).catch(() => {});
    })();
    const clock = window.setInterval(() => setReset(untilReset()), 20000);
    const board = window.setInterval(loadTop, 60000);
    const onVis = () => {
      if (document.hidden) stopMusic();
      else if (musicStarted.current && soundRef.current) startMusic();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelled = true;
      window.clearInterval(creep);
      window.clearInterval(clock);
      window.clearInterval(board);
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
      const dur = 540 * (slowLand.current[i] ? 1.8 : 1);
      const anim = el.animate(
        [
          { transform: `translateY(${-n * p}px)`, filter: 'blur(1.4px)', easing: 'cubic-bezier(0.22, 0.62, 0.4, 1)' },
          { offset: 0.8, transform: `translateY(${0.14 * p}px)`, filter: 'blur(0px)', easing: 'ease-in-out' },
          { transform: 'translateY(0px)', filter: 'blur(0px)' },
        ],
        { duration: dur },
      );
      anim.finished.catch(() => {}).then(done);
    });
  }, [reels]);

  /** Every reel starts turning from the symbols it shows. */
  const startReels = useCallback(() => {
    setReels((rs) =>
      rs.map((r) => {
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

  /** Hold until the big win is tapped away or its time is up. */
  const finishHold = useCallback(() => {
    setBigWin(null);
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
    setWinFx(null);
    setLastWin(0);
    if (!musicStarted.current) kickMusic();
    const before = balanceRef.current;
    const oldRows = reelsRef.current.map((r) => r.rows.slice(0, REST_ROWS));
    setShownBalance(before - b);
    sfx.spinStart();
    startReels();
    const t0 = performance.now();
    const res = await gameApiFetch<SpinResponse>(`/games/${SLUG}/spin`, {
      method: 'POST',
      body: { amount: b },
      timeoutMs: 15000,
    });
    if (res.ok) setLatency(Math.round(performance.now() - t0));
    const spent = performance.now() - t0;
    if (spent < 650) await sleep(650 - spent);
    const gap = 240;

    if (!res.ok) {
      await Promise.all(oldRows.map((rows, i) => sleep(i * gap).then(() => landReel(i, rows))));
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
    // The bet is gone now; the win is added once the reels have stopped.
    setShownBalance(r.balance - r.total_win);
    const g = r.grid;
    const targets = [0, 1, 2].map((i) => [filler(), g[i * 3], g[i * 3 + 1], g[i * 3 + 2], filler()]);
    // Two 7s at the start of a line: the last reel takes its time.
    const suspense = LINES.some((rows) => g[rows[0]] === '7' && g[3 + rows[1]] === '7');
    await Promise.all(
      targets.map(async (rows, i) => {
        await sleep(i * gap);
        if (i === 2 && suspense) {
          setTease(true);
          await sleep(900);
        }
        await landReel(i, rows, i === 2 && suspense);
        if (rows.slice(1, 4).includes('7')) sfx.seven(i + 1);
      }),
    );
    setTease(false);
    sfx.spinEnd();
    setShownBalance(r.balance);

    if (r.total_win > 0) {
      const cells = new Set(r.wins.flatMap(winCells));
      setWinFx({ key: Date.now(), wins: r.wins, cells, amount: r.total_win });
      setLastWin(r.total_win);
      setToday((t) => t + r.total_win);
      r.wins.forEach((_, n) => window.setTimeout(() => sfx.line(n), n * 220));
      window.setTimeout(() => sfx.win(r.mult), r.wins.length * 220);
      window.setTimeout(() => sfx.coin(), r.wins.length * 220 + 250);
      window.setTimeout(loadTop, 1500);
      if (r.mult >= 10) {
        await sleep(700 + r.wins.length * 220);
        sfx.bigWin();
        const tier = r.mult >= 50 ? 'SUPER WIN' : r.mult >= 25 ? 'MEGA WIN' : 'BIG WIN';
        await hold(() => setBigWin({ amount: r.total_win, tier }), 3800);
      } else {
        await sleep(900 + r.wins.length * 220);
      }
    }

    busyRef.current = false;
    setBusy(false);
    if (autoRef.current) {
      window.setTimeout(() => {
        if (autoRef.current) void spinRef.current();
      }, 450);
    }
  }, [hold, kickMusic, landReel, loadTop, setShownBalance, showToast, startReels, stopAuto]);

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
    }
    savePrefs({ sound: next });
  };
  const open = (p: Popup) => {
    sfx.click();
    setPopup(p);
  };
  const onClose = () => {
    sfx.click();
    void import('@/lib/flutter-bridge').then(({ closeGame }) => closeGame());
  };
  const onWallet = () => {
    sfx.click();
    void import('@/lib/flutter-bridge').then(({ openWallet }) => openWallet());
  };

  const ping = latency == null ? null : Math.min(latency, 9999);
  const betText = String(bet);
  const seats = [0, 1, 2].map((i) => top[i] ?? null);
  return (
    <div
      className={styles.root}
      onPointerDown={() => {
        if (!musicStarted.current) kickMusic();
      }}
    >
      <div className={styles.frame}>
        <span className={styles.logo} role="img" aria-label="Super 777" />
        <span className={styles.spark} aria-hidden />
        <div
          className={`${styles.ping} ${ping != null && ping > 600 ? styles.pingBad : ping != null && ping > 300 ? styles.pingSlow : ''}`}
          aria-label={ping == null ? 'Latency unknown' : `Latency ${ping} ms`}
        >
          <i aria-hidden />
          <span>{ping == null ? '--' : `${ping}ms`}</span>
        </div>

        {/* ─── top bar ─── */}
        <div className={styles.balance} aria-label={`Balance ${fmt(balance)}`}>
          <span>{balance < 1e7 ? fmt(balance) : short(balance)}</span>
          <button type="button" className={styles.add} aria-label="Add coins" onClick={onWallet} />
        </div>
        <button type="button" className={`${styles.menu} ${styles.mHistory}`} aria-label="Record" onClick={() => open('record')} />
        <button
          type="button"
          className={`${styles.menu} ${sound ? styles.mSound : styles.mMute}`}
          aria-label={sound ? 'Sound on' : 'Sound off'}
          aria-pressed={sound}
          onClick={toggleSound}
        />
        <button type="button" className={`${styles.menu} ${styles.mHelp}`} aria-label="Rules" onClick={() => open('rules')} />
        <button type="button" className={`${styles.menu} ${styles.mClose}`} aria-label="Exit" onClick={onClose} />

        {/* ─── ranking and today's top three ─── */}
        <button type="button" className={styles.trophy} aria-label={`Ranking, resets in ${reset}`} onClick={() => open('ranking')}>
          <i className={styles.trophyCup} />
          <span className={styles.trophyClock}>{reset}</span>
          <span className={styles.rankingLabel} />
        </button>
        <div className={styles.seats} aria-label="Today's top winners">
          {seats.map((s, i) => (
            <div key={s?.playerId ?? `empty${i}`} className={styles.seat}>
              <span
                className={`${styles.avatar} ${s ? '' : styles.avatarEmpty}`}
                style={s?.avatarUrl ? { backgroundImage: `url(${JSON.stringify(s.avatarUrl)})` } : undefined}
              >
                {s && <b className={styles.seatRank}>{i + 1}</b>}
              </span>
              <span className={styles.seatName}>{s ? s.username : '—'}</span>
              {s && <span className={styles.seatWin}>{short(s.revenue)}</span>}
            </div>
          ))}
          <div className={styles.seatsNote}>
            <b>TODAY&apos;S</b>
            <b>TOP WINS</b>
          </div>
        </div>

        {/* ─── reels ─── */}
        <div className={`${styles.machine} ${tease ? styles.tease : ''}`}>
          {reels.map((r, i) => (
            <div key={i} className={`${styles.reel} ${styles[`reel${i}`]}`}>
              <div
                key={r.key}
                ref={(el) => {
                  stripEls.current[i] = el;
                }}
                className={`${styles.strip} ${r.mode === 'loop' ? styles.loop : ''}`}
              >
                {r.rows.map((code, k) => {
                  const shown = r.mode === 'rest' && k >= 1 && k <= 3;
                  const fx = winFx && shown ? (winFx.cells.has(i * 3 + k - 1) ? styles.symWin : styles.symDim) : '';
                  return <span key={k} className={`${styles.sym} ${fx}`} style={{ backgroundImage: `url(${SYMBOL_ART[code]})` }} />;
                })}
              </div>
            </div>
          ))}
          <span className={styles.lineLeft} aria-hidden />
          <span className={styles.lineRight} aria-hidden />
          {winFx && (
            <svg key={winFx.key} className={styles.lines} viewBox="0 0 696 504" aria-hidden>
              {winFx.wins.map((w, n) => (
                <path
                  key={w.line}
                  d={linePath(w.line)}
                  pathLength={1}
                  className={styles.linePath}
                  style={{ stroke: LINE_COLORS[w.line], animationDelay: `${n * 0.22}s` }}
                />
              ))}
            </svg>
          )}
          {winFx && (
            <div key={`w${winFx.key}`} className={styles.winPop}>
              +{fmt(winFx.amount)}
            </div>
          )}
        </div>

        {/* ─── readouts ─── */}
        <div className={styles.readBet} aria-label={`Bet ${fmt(bet)}`}>
          {Array.from({ length: BET_DIGITS }, (_, k) => {
            const d = betText[k - (BET_DIGITS - betText.length)];
            return (
              <i
                key={k}
                className={d == null ? styles.digitOff : undefined}
                style={{ backgroundImage: `url(${DIGIT_ART[d == null ? 8 : Number(d)]})` }}
              />
            );
          })}
        </div>
        <div className={styles.readDaily} aria-label={`Today's win ${fmt(today)}`}>
          {short(todayShown)}
        </div>
        <div className={`${styles.readWin} ${lastWin > 0 ? styles.readWinOn : ''}`} aria-label={`Win ${fmt(lastWin)}`}>
          {short(winShown)}
        </div>

        {/* ─── buttons ─── */}
        <button
          type="button"
          className={`${styles.btn} ${styles.bMinus}`}
          aria-label="Lower bet"
          disabled={busy || auto || bet === BET_STEPS[0]}
          onClick={() => stepBet(-1)}
        />
        <button
          type="button"
          className={`${styles.btn} ${styles.bPlus}`}
          aria-label="Raise bet"
          disabled={busy || auto || bet === BET_STEPS[BET_STEPS.length - 1]}
          onClick={() => stepBet(1)}
        />
        <button
          type="button"
          className={`${styles.btn} ${styles.bAuto} ${auto ? styles.bAutoOn : ''}`}
          aria-label={auto ? 'Stop auto spin' : 'Auto spin'}
          aria-pressed={auto}
          onClick={onAuto}
        />
        <button
          type="button"
          className={`${styles.btn} ${styles.bSpin} ${auto ? styles.bSpinStop : ''}`}
          aria-label={auto ? 'Stop auto spin' : 'Spin'}
          disabled={busy && !auto}
          onClick={onSpin}
        >
          {auto && <span>STOP</span>}
        </button>
      </div>

      {bigWin && (
        <button type="button" className={styles.big} onClick={finishHold} aria-label="Close">
          <span className={styles.bigRays} aria-hidden />
          <span className={styles.coins} aria-hidden>
            {Array.from({ length: 18 }, (_, k) => (
              <i key={k} style={{ ['--k' as string]: k }} />
            ))}
          </span>
          <span className={styles.bigTier}>{bigWin.tier}</span>
          <span className={styles.bigAmount}>{fmt(bigShown)}</span>
        </button>
      )}
      {toast && <div className={styles.toast}>{toast}</div>}

      {popup === 'record' && <RecordPopup onClose={() => setPopup(null)} />}
      {popup === 'rules' && <RulesPopup onClose={() => setPopup(null)} />}
      {popup === 'ranking' && (
        <RankingPopup onClose={() => setPopup(null)} me={{ name: player.name, avatar: player.avatar }} />
      )}

      <Super777Splash progress={progress} visible={splash} />
    </div>
  );
}
