'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import styles from './slot.module.css';
import {
  BET_STEPS,
  FILLER,
  POPUP_ART,
  SLUG,
  SYMBOL_ART,
  TABLE_CELL,
  UI_ART,
  VERSION,
  fmt,
  short,
  winningCells,
  type ComboId,
  type SpinResponse,
} from './config';
import { Slot777Splash } from './Slot777Splash';
import { MenuPanel, RecordPopup, RulesPopup } from './Slot777Popups';
import { setVolumes, sfx, startMusic, stopMusic } from './sfx';
import { bootstrapPlayerSession } from '@/lib/bootstrapPlayerSession';
import { fetchMe, fetchPeriodStats, gameApiFetch, getStoredApiKey } from '@/lib/game-api-client';
import { preloadImages } from '@/lib/preloadImages';

const PREFS = 'slot_777.prefs';
/** Rows each reel strip keeps: one extra card above and below the 3 shown. */
const REST_ROWS = 5;
/** Loop strip: the current 5 cards + 7 more, three times (one lap = 12 rows). */
const LAP = 12;
/** Cards that pass by while a reel lands. */
const LAND_ROWS = 8;
const HOLD_MS = 600;

type Popup = 'menu' | 'record' | 'rules';
type Reel = { key: number; mode: 'rest' | 'loop' | 'land'; rows: string[] };
type WinFx = { key: number; cells: boolean[]; combo: ComboId | null; amount: number };
type Prefs = { bet: number; fast: boolean; music: boolean; effect: boolean };
const DEFAULT_PREFS: Prefs = { bet: 1000, fast: false, music: true, effect: true };

function loadPrefs(): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS) || '{}') as Partial<Prefs>;
    return {
      bet: BET_STEPS.includes(Number(p.bet)) ? Number(p.bet) : DEFAULT_PREFS.bet,
      fast: !!p.fast,
      music: p.music !== false,
      effect: p.effect !== false,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));
const filler = () => FILLER[Math.floor(Math.random() * FILLER.length)];
const fillers = (n: number) => Array.from({ length: n }, filler);
const applyVolumes = (effect: boolean, music: boolean) => setVolumes(effect ? 80 : 0, music ? 40 : 0);

/** Board shown before the first spin (each reel top to bottom, middle = payline). */
const DEMO: string[][] = [
  ['L', 'C', 'O', '7', 'G'],
  ['B', 'C', 'O', '7', 'D'],
  ['T', 'L', 'G', 'O', 'C'],
];
let nextKey = 10;

/** "No." + the player's number when the username is one, else the name. */
function playerTag(id: string | null, name: string | null) {
  if (name && /^\d+$/.test(name)) return `No.${name}`;
  if (name) return name.length > 12 ? `${name.slice(0, 11)}…` : name;
  return id ? `No.${id.slice(0, 6).toUpperCase()}` : 'No.—';
}

/** A number that counts up to its value (Today Win, big win). */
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

export default function Slot777Page() {
  const [reels, setReels] = useState<Reel[]>(() => DEMO.map((rows, i) => ({ key: i + 1, mode: 'rest', rows })));
  const [splash, setSplash] = useState(true);
  const [progress, setProgress] = useState(5);
  const [balance, setBalance] = useState(0);
  const [bet, setBet] = useState(DEFAULT_PREFS.bet);
  const [fast, setFast] = useState(false);
  const [music, setMusic] = useState(true);
  const [effect, setEffect] = useState(true);
  const [today, setToday] = useState(0);
  const [busy, setBusy] = useState(false);
  const [auto, setAuto] = useState(false);
  const [tease, setTease] = useState(false);
  const [winFx, setWinFx] = useState<WinFx | null>(null);
  const [bigWin, setBigWin] = useState<{ amount: number; tier: string } | null>(null);
  const [popup, setPopup] = useState<Popup | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [latency, setLatency] = useState<number | null>(null);
  const [player, setPlayer] = useState<{ id: string | null; name: string | null }>({ id: null, name: null });

  const stripEls = useRef<Array<HTMLDivElement | null>>([null, null, null]);
  const landed = useRef<number[]>([0, 0, 0]);
  const landDone = useRef<Array<(() => void) | null>>([null, null, null]);
  const slowLand = useRef<boolean[]>([false, false, false]);
  const reelsRef = useRef(reels);
  const busyRef = useRef(false);
  const betRef = useRef(bet);
  const balanceRef = useRef(0);
  const fastRef = useRef(false);
  const musicRef = useRef(true);
  const autoRef = useRef(false);
  const toastTimer = useRef<number | null>(null);
  const holdTimer = useRef<number | null>(null);
  const holdDone = useRef<(() => void) | null>(null);
  const spinRef = useRef<() => Promise<void>>(async () => {});
  const musicStarted = useRef(false);

  useEffect(() => {
    reelsRef.current = reels;
  }, [reels]);
  useEffect(() => {
    betRef.current = bet;
  }, [bet]);
  useEffect(() => {
    fastRef.current = fast;
  }, [fast]);
  useEffect(() => {
    musicRef.current = music;
  }, [music]);

  const todayShown = useCountUp(today);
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
    if (!musicRef.current) return;
    musicStarted.current = true;
    startMusic();
  }, []);

  // ─── boot ────────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    const p = loadPrefs();
    /* eslint-disable react-hooks/set-state-in-effect -- one-time read of saved prefs on mount */
    setBet(p.bet);
    setFast(p.fast);
    setMusic(p.music);
    setEffect(p.effect);
    /* eslint-enable react-hooks/set-state-in-effect */
    musicRef.current = p.music;
    applyVolumes(p.effect, p.music);
    const creep = window.setInterval(() => setProgress((x) => Math.min(90, x + 6)), 180);
    (async () => {
      const [s] = await Promise.all([
        bootstrapPlayerSession(SLUG),
        preloadImages([...Object.values(SYMBOL_ART), ...UI_ART]).catch(() => {}),
      ]);
      if (cancelled) return;
      setShownBalance(s.balance);
      setPlayer({ id: s.playerId, name: s.username });
      if (s.serverNowSentAt != null && s.serverNowReceivedAt != null) {
        setLatency(s.serverNowReceivedAt - s.serverNowSentAt);
      }
      if (!s.apiKey) showToast('Open the game from the app to play');
      window.clearInterval(creep);
      setProgress(100);
      window.setTimeout(() => setSplash(false), 350);
      if (s.apiKey) {
        void fetchPeriodStats(SLUG, 'day').then((r) => {
          if (!cancelled && r.ok) setToday((t) => Math.max(t, r.data.win));
        });
      }
      void preloadImages(POPUP_ART).catch(() => {});
    })();
    const onVis = () => {
      if (document.hidden) stopMusic();
      else if (musicStarted.current && musicRef.current) startMusic();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelled = true;
      window.clearInterval(creep);
      document.removeEventListener('visibilitychange', onVis);
      stopMusic();
      sfx.spinEnd();
    };
  }, [setShownBalance, showToast]);

  // ─── reels ───────────────────────────────────────────────────
  const setReel = useCallback((i: number, mode: Reel['mode'], rows: string[]) => {
    setReels((rs) => rs.map((r, j) => (j === i ? { key: ++nextKey, mode, rows } : r)));
  }, []);

  /** A landing strip falls onto its five cards with a small bounce. */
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
      const dur = (fastRef.current ? 360 : 540) * (slowLand.current[i] ? 1.7 : 1);
      const anim = el.animate(
        [
          { transform: `translateY(${-n * p}px)`, filter: 'blur(1.4px)', easing: 'cubic-bezier(0.22, 0.62, 0.4, 1)' },
          { offset: 0.8, transform: `translateY(${0.16 * p}px)`, filter: 'blur(0px)', easing: 'ease-in-out' },
          { transform: 'translateY(0px)', filter: 'blur(0px)' },
        ],
        { duration: dur },
      );
      anim.finished.catch(() => {}).then(done);
    });
  }, [reels]);

  /** Every reel starts turning from the cards it shows. */
  const startReels = useCallback(() => {
    setReels((rs) =>
      rs.map((r) => {
        const cur = r.rows.slice(0, REST_ROWS);
        const lap = [...cur, ...fillers(LAP - REST_ROWS)];
        return { key: ++nextKey, mode: 'loop', rows: [...lap, ...lap, ...lap] };
      }),
    );
  }, []);

  /** Reel `i` lands on `rows` (5 cards, middle = payline). */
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
    if (!musicStarted.current) kickMusic();
    const fast = fastRef.current;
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
    const minSpin = fast ? 220 : 620;
    const spent = performance.now() - t0;
    if (spent < minSpin) await sleep(minSpin - spent);
    const gap = fast ? 110 : 230;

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
    // Stake is gone now; the win is added once the reels have stopped.
    setShownBalance(r.balance - r.total_win);
    const targets = [0, 1, 2].map((i) => [filler(), r.grid[i * 3], r.grid[i * 3 + 1], r.grid[i * 3 + 2], filler()]);
    // Two 7s on the line: the last reel takes its time.
    const suspense = r.line[0] === '7' && r.line[1] === '7';
    let sevens = 0;
    await Promise.all(
      targets.map(async (rows, i) => {
        await sleep(i * gap);
        if (i === 2 && suspense) {
          setTease(true);
          await sleep(fast ? 450 : 900);
        }
        await landReel(i, rows, i === 2 && suspense);
        if (rows[2] === '7') sfx.seven(++sevens);
      }),
    );
    setTease(false);
    sfx.spinEnd();
    setShownBalance(r.balance);

    if (r.total_win > 0) {
      setWinFx({ key: Date.now(), cells: winningCells(r.line, r.combo), combo: r.combo, amount: r.total_win });
      setToday((t) => t + r.total_win);
      sfx.win(r.mult);
      window.setTimeout(() => sfx.coin(), 250);
      if (r.mult >= 10) {
        await sleep(fast ? 350 : 650);
        sfx.bigWin();
        const tier = r.combo === '777' ? 'JACKPOT' : r.mult >= 15 ? 'MEGA WIN' : 'BIG WIN';
        await hold(() => setBigWin({ amount: r.total_win, tier }), fast ? 2400 : 3800);
      } else {
        await sleep(fast ? 500 : 1000);
      }
    }

    busyRef.current = false;
    setBusy(false);
    if (autoRef.current) {
      window.setTimeout(() => {
        if (autoRef.current) void spinRef.current();
      }, fast ? 200 : 450);
    }
  }, [hold, kickMusic, landReel, setShownBalance, showToast, startReels, stopAuto]);

  useEffect(() => {
    spinRef.current = spin;
  }, [spin]);

  // ─── spin button: tap spins (or stops auto), hold starts auto ──
  const cancelHold = () => {
    if (holdTimer.current != null) window.clearTimeout(holdTimer.current);
    holdTimer.current = null;
  };
  const tapSpin = () => {
    if (autoRef.current) {
      sfx.click();
      stopAuto();
      return;
    }
    void spin();
  };
  const onSpinDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    cancelHold();
    holdTimer.current = window.setTimeout(() => {
      holdTimer.current = null;
      if (autoRef.current) return;
      autoRef.current = true;
      setAuto(true);
      showToast('Auto spin on — tap SPIN to stop');
      void spinRef.current();
    }, HOLD_MS);
  };
  const onSpinUp = () => {
    if (holdTimer.current == null) return; // a hold already started auto
    cancelHold();
    tapSpin();
  };

  const stepBet = (dir: 1 | -1) => {
    if (busy) return;
    sfx.click();
    const i = BET_STEPS.indexOf(bet);
    const next = BET_STEPS[Math.max(0, Math.min(BET_STEPS.length - 1, i + dir))];
    setBet(next);
    savePrefs({ bet: next });
  };
  const toggleFast = () => {
    sfx.click();
    const next = !fast;
    setFast(next);
    savePrefs({ fast: next });
  };
  const toggleMusic = () => {
    const next = !music;
    setMusic(next);
    musicRef.current = next;
    applyVolumes(effect, next);
    if (next) kickMusic();
    else stopMusic();
    sfx.click();
    savePrefs({ music: next });
  };
  const toggleEffect = () => {
    const next = !effect;
    setEffect(next);
    applyVolumes(next, music);
    if (music && musicStarted.current) startMusic();
    sfx.click();
    savePrefs({ effect: next });
  };
  const open = (p: Popup) => {
    sfx.click();
    setPopup(p);
  };
  const onBack = () => {
    void import('@/lib/flutter-bridge').then(({ closeGame }) => closeGame());
  };
  const onWallet = () => {
    sfx.click();
    void import('@/lib/flutter-bridge').then(({ openWallet }) => openWallet());
  };

  const cell = winFx?.combo ? TABLE_CELL[winFx.combo] : undefined;
  const ping = latency == null ? null : Math.min(latency, 9999);
  return (
    <div
      className={styles.root}
      onPointerDown={() => {
        if (!musicStarted.current) kickMusic();
      }}
    >
      <div className={`${styles.frame} ${fast ? styles.fastOn : ''}`}>
        <div className={styles.sky} aria-hidden />
        <div className={styles.cabTop} aria-hidden />
        <div className={styles.cabMid} aria-hidden />
        <div className={styles.cabBot} aria-hidden />

        {/* ─── header ─── */}
        <div className={styles.header} aria-hidden />
        <button type="button" className={`${styles.hBtn} ${styles.hBack}`} aria-label="Back" onClick={onBack} />
        <div className={styles.tag}>{playerTag(player.id, player.name)}</div>
        <div
          className={`${styles.ping} ${ping != null && ping > 600 ? styles.pingBad : ping != null && ping > 300 ? styles.pingSlow : ''}`}
          aria-label={ping == null ? 'Latency unknown' : `Latency ${ping} ms`}
        >
          <i aria-hidden />
          <span>{ping == null ? '--' : `${ping}ms`}</span>
        </div>
        <button
          type="button"
          className={`${styles.hBtn} ${styles.hMenu}`}
          aria-label="Menu"
          aria-expanded={popup === 'menu'}
          onClick={() => (popup === 'menu' ? setPopup(null) : open('menu'))}
        />

        <span className={styles.title} role="img" aria-label="Slot 777" />

        {/* ─── pay table ─── */}
        <div className={styles.table} aria-label="Pay table">
          {cell && <span key={winFx!.key} className={styles.tableHit} style={{ ['--r' as string]: cell[0], ['--c' as string]: cell[1] }} />}
        </div>

        {/* ─── reels ─── */}
        <div className={`${styles.window} ${tease ? styles.tease : ''}`}>
          {reels.map((r, i) => (
            <div key={i} className={`${styles.reel} ${tease && i === 2 ? styles.reelTease : ''}`}>
              <div
                key={r.key}
                ref={(el) => {
                  stripEls.current[i] = el;
                }}
                className={`${styles.strip} ${r.mode === 'loop' ? styles.loop : ''}`}
              >
                {r.rows.map((code, k) => {
                  const fx =
                    winFx && r.mode === 'rest' ? (k === 2 && winFx.cells[i] ? styles.symWin : styles.symDim) : '';
                  return (
                    <span
                      key={k}
                      className={`${styles.sym} ${fx}`}
                      style={{ backgroundImage: `url(${SYMBOL_ART[code]})` }}
                    />
                  );
                })}
              </div>
            </div>
          ))}
          <div className={styles.shade} aria-hidden />
          {winFx && <div key={winFx.key} className={styles.payline} aria-hidden />}
          {winFx && (
            <div key={`w${winFx.key}`} className={styles.winPop}>
              +{fmt(winFx.amount)}
            </div>
          )}
        </div>

        {/* ─── footer ─── */}
        <div className={styles.footTop} aria-hidden />
        <div className={styles.footMid} aria-hidden />
        <div className={styles.footBot} aria-hidden />
        <div className={styles.score} aria-label={`Today win ${fmt(today)}`}>
          <b>{fmt(todayShown)}</b>
          <span>Today Win</span>
        </div>

        <button type="button" className={styles.bean} aria-label="Add coins" onClick={onWallet} />
        <button type="button" className={styles.balance} aria-label={`Balance ${fmt(balance)}`} onClick={onWallet}>
          <span style={{ ['--n' as string]: short(balance).length }}>{short(balance)}</span>
        </button>
        <div className={styles.betBar} aria-hidden />
        <button
          type="button"
          className={styles.minus}
          aria-label="Lower bet"
          disabled={busy || bet === BET_STEPS[0]}
          onClick={() => stepBet(-1)}
        />
        <div className={styles.betValue} aria-label={`Bet ${fmt(bet)}`}>
          {fmt(bet)}
        </div>
        <button
          type="button"
          className={styles.plus}
          aria-label="Raise bet"
          disabled={busy || bet === BET_STEPS[BET_STEPS.length - 1]}
          onClick={() => stepBet(1)}
        />
        <button
          type="button"
          className={`${styles.fast} ${fast ? styles.on : ''}`}
          aria-label={fast ? 'Fast spin on' : 'Fast spin off'}
          aria-pressed={fast}
          onClick={toggleFast}
        />
        <button
          type="button"
          className={`${styles.spin} ${busy && !auto ? styles.spinBusy : ''} ${auto ? styles.spinAuto : ''}`}
          aria-label={auto ? 'Stop auto spin' : 'Spin (hold for auto)'}
          onPointerDown={onSpinDown}
          onPointerUp={onSpinUp}
          onPointerLeave={cancelHold}
          onPointerCancel={cancelHold}
          onContextMenu={(e) => e.preventDefault()}
          onClick={(e) => {
            // Keyboard (Enter / Space) only; pointer taps go through onPointerUp.
            if (e.detail === 0) tapSpin();
          }}
        >
          {auto && (
            <span className={styles.autoText}>
              <b>STOP</b>
              <small>AUTO</small>
            </span>
          )}
        </button>
        <div className={styles.version}>{VERSION}</div>
      </div>

      {bigWin && (
        <button type="button" className={styles.big} onClick={finishHold} aria-label="Close">
          <span className={styles.bigRays} aria-hidden />
          <span className={styles.bigTier}>{bigWin.tier}</span>
          <span className={styles.bigAmount}>{fmt(bigShown)}</span>
        </button>
      )}
      {toast && <div className={styles.toast}>{toast}</div>}

      {popup === 'menu' && (
        <MenuPanel
          onClose={() => setPopup(null)}
          music={music}
          effect={effect}
          onMusic={toggleMusic}
          onEffect={toggleEffect}
          onRecord={() => open('record')}
          onRules={() => open('rules')}
        />
      )}
      {popup === 'record' && <RecordPopup onClose={() => setPopup(null)} />}
      {popup === 'rules' && <RulesPopup onClose={() => setPopup(null)} />}

      <Slot777Splash progress={progress} visible={splash} />
    </div>
  );
}
