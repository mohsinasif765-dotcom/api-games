'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import styles from './jester.module.css';
import {
  BET_STEPS,
  CARD_ART,
  COLS,
  COMBO,
  FREE,
  FREE_COMBO,
  ROWS,
  SLUG,
  UI_ART,
  VERSION,
  colOf,
  fmt,
  isGold,
  rowOf,
  short,
  type CascadeStep,
  type SpinResponse,
} from './config';
import { JesterSplash } from './JesterSplash';
import { RankingPopup, RecordPopup, RulesPopup } from './JesterPopups';
import { setVolumes, sfx, startMusic, stopMusic } from './sfx';
import { bootstrapPlayerSession } from '@/lib/bootstrapPlayerSession';
import { fetchMe, gameApiFetch, getStoredApiKey } from '@/lib/game-api-client';
import { preloadImages } from '@/lib/preloadImages';

/** Board shown before the first spin (column-major, row 0 on top). */
const DEMO = 'ahkqkQjsqXKajJchsakd';
const PREFS = 'jester_cascade.prefs';
const AUTO_COUNTS = [10, 20, 50, 100];

type Popup = 'ranking' | 'record' | 'rules' | 'auto';
type Fx = 'win' | 'dim' | 'gone' | 'flip' | 'scatter';
type Card = {
  id: number;
  code: string;
  col: number;
  row: number;
  fx?: Fx;
  /** New card: rows it falls from above its spot, and its start delay (ms). */
  from?: number;
  delay?: number;
};
type Banner =
  | { kind: 'intro'; spins: number }
  | { kind: 'more'; spins: number }
  | { kind: 'done'; amount: number; spins: number };

type Prefs = { bet: number; turbo: boolean; muted: boolean };
const DEFAULT_PREFS: Prefs = { bet: 1000, turbo: false, muted: false };

function loadPrefs(): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS) || '{}') as Partial<Prefs>;
    return {
      bet: BET_STEPS.includes(Number(p.bet)) ? Number(p.bet) : DEFAULT_PREFS.bet,
      turbo: !!p.turbo,
      muted: !!p.muted,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));
/** Animation time; turbo runs at 55%. */
const scaled = (fast: boolean, ms: number) => (fast ? ms * 0.55 : ms);
const applyMute = (muted: boolean) => setVolumes(muted ? 0 : 80, muted ? 0 : 40);

/** Card ids only key the DOM nodes (never rendered), so one counter is enough. */
let nextId = 100;
function makeCards(codes: string, from?: number, stagger = false): Card[] {
  return codes.split('').map((code, i) => ({
    id: ++nextId,
    code,
    col: colOf(i),
    row: rowOf(i),
    from,
    delay: stagger ? colOf(i) * 70 : 0,
  }));
}
const DEMO_CARDS: Card[] = DEMO.split('').map((code, i) => ({ id: i + 1, code, col: colOf(i), row: rowOf(i) }));
const countScatters = (cards: Card[]) => cards.filter((c) => c.code === 'X').length;

export default function JesterCascadePage() {
  const [cards, setCards] = useState<Card[]>(DEMO_CARDS);
  const [splash, setSplash] = useState(true);
  const [progress, setProgress] = useState(5);
  const [balance, setBalance] = useState(0);
  const [bet, setBet] = useState(DEFAULT_PREFS.bet);
  const [turbo, setTurbo] = useState(false);
  const [muted, setMuted] = useState(false);
  const [win, setWin] = useState(0);
  const [combo, setCombo] = useState(0);
  const [free, setFree] = useState<{ n: number; of: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [autoLeft, setAutoLeft] = useState(0);
  const [popup, setPopup] = useState<Popup | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [stepWin, setStepWin] = useState<{ key: number; amount: number; mult: number } | null>(null);
  const [bigWin, setBigWin] = useState<{ amount: number; tier: string } | null>(null);
  const [banner, setBanner] = useState<Banner | null>(null);
  const [latency, setLatency] = useState<number | null>(null);
  const [player, setPlayer] = useState<{ id: string | null; name: string | null; avatar: string | null }>({
    id: null,
    name: null,
    avatar: null,
  });

  const gridRef = useRef<HTMLDivElement | null>(null);
  const cardEls = useRef(new Map<number, HTMLDivElement>());
  const prevRows = useRef(new Map<number, number>());
  const cardsRef = useRef(cards);
  const busyRef = useRef(false);
  const betRef = useRef(bet);
  const balanceRef = useRef(0);
  const turboRef = useRef(false);
  const mutedRef = useRef(false);
  const autoRef = useRef(0);
  const toastTimer = useRef<number | null>(null);
  const holdDone = useRef<(() => void) | null>(null);
  const spinRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    cardsRef.current = cards;
  }, [cards]);
  useEffect(() => {
    betRef.current = bet;
  }, [bet]);
  useEffect(() => {
    turboRef.current = turbo;
  }, [turbo]);
  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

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

  // ─── boot ────────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    const p = loadPrefs();
    /* eslint-disable react-hooks/set-state-in-effect -- one-time read of saved prefs on mount */
    setBet(p.bet);
    setTurbo(p.turbo);
    setMuted(p.muted);
    /* eslint-enable react-hooks/set-state-in-effect */
    applyMute(p.muted);
    const creep = window.setInterval(() => setProgress((x) => Math.min(90, x + 6)), 180);
    (async () => {
      const [s] = await Promise.all([
        bootstrapPlayerSession(SLUG),
        preloadImages([...Object.values(CARD_ART), ...UI_ART]).catch(() => {}),
      ]);
      if (cancelled) return;
      setShownBalance(s.balance);
      setPlayer({ id: s.playerId, name: s.username, avatar: s.avatarUrl });
      if (s.serverNowSentAt != null && s.serverNowReceivedAt != null) {
        setLatency(s.serverNowReceivedAt - s.serverNowSentAt);
      }
      if (!s.apiKey) showToast('Open the game from the app to play');
      window.clearInterval(creep);
      setProgress(100);
      window.setTimeout(() => setSplash(false), 350);
    })();
    return () => {
      cancelled = true;
      window.clearInterval(creep);
      stopMusic();
    };
  }, [setShownBalance, showToast]);

  // ─── card motion (FLIP): new cards fall in, survivors fall to their row ──
  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const pitch = grid.clientHeight / ROWS;
    const speed = turboRef.current ? 0.55 : 1;
    const prev = prevRows.current;
    const next = new Map<number, number>();
    for (const c of cards) {
      next.set(c.id, c.row);
      const el = cardEls.current.get(c.id);
      if (!el) continue;
      const was = prev.get(c.id);
      let dy = 0;
      if (was === undefined && c.from) dy = -c.from * pitch;
      else if (was !== undefined && was !== c.row) dy = (was - c.row) * pitch;
      if (dy === 0) continue;
      el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0)' }], {
        duration: (340 + Math.min(4, Math.abs(dy / pitch)) * 40) * speed,
        delay: (c.delay ?? 0) * speed,
        easing: 'cubic-bezier(0.34, 1.22, 0.64, 1)',
        fill: 'backwards',
      });
    }
    prevRows.current = next;
  }, [cards]);

  /** Current cards fall out of the bottom, column by column. */
  const dropOut = useCallback(async () => {
    const grid = gridRef.current;
    const pitch = grid ? grid.clientHeight / ROWS : 100;
    const speed = turboRef.current ? 0.55 : 1;
    const anims: Animation[] = [];
    for (const c of cardsRef.current) {
      const el = cardEls.current.get(c.id);
      if (!el) continue;
      anims.push(
        el.animate(
          [
            { transform: 'translateY(0)', opacity: 1 },
            { transform: `translateY(${(ROWS - c.row + 0.6) * pitch}px)`, opacity: 0.9 },
          ],
          { duration: 300 * speed, delay: c.col * 45 * speed, easing: 'cubic-bezier(0.5, 0, 0.9, 0.6)', fill: 'forwards' },
        ),
      );
    }
    await Promise.all(anims.map((a) => a.finished.catch(() => {})));
  }, []);

  /** Lay a whole grid down: every column falls in from above. */
  const dropIn = useCallback(async (codes: string) => {
    setCards(makeCards(codes, ROWS + 0.4, true));
    const speed = turboRef.current ? 0.55 : 1;
    let seen = 0;
    for (let c = 0; c < COLS; c++) {
      const hasScatter = codes.slice(c * ROWS, c * ROWS + ROWS).includes('X');
      if (hasScatter) seen++;
      const n = seen;
      window.setTimeout(() => (hasScatter ? sfx.scatter(n) : sfx.land(c)), (c * 70 + 260) * speed);
    }
    await sleep((COLS * 70 + 420) * speed);
  }, []);

  /** Hold until the banner or big win is tapped away or its time is up. */
  const finishHold = useCallback(() => {
    setBanner(null);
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

  /** One cascade drop: show the win, flip golds to wilds, refill. */
  const playStep = useCallback(async (step: CascadeStep, i: number, before: number, cap: number) => {
    const fast = turboRef.current;
    // 1. Show the winning cards.
    const hit = new Set<number>();
    for (const w of step.wins) for (const x of w.cells) hit.add(x);
    setCombo(Math.min(i, 3));
    setCards((cs) => cs.map((c) => ({ ...c, fx: hit.has(c.col * ROWS + c.row) ? 'win' : 'dim', from: undefined })));
    setStepWin({ key: Date.now(), amount: step.win, mult: step.mult });
    setWin(Math.min(cap, before + step.win));
    sfx.win(i);
    await sleep(scaled(fast, 900));

    // 2. Gold cards in the win flip into wilds; the rest of the win leaves.
    const wild = new Set(step.wild);
    const gone = new Set(step.removed);
    setCards((cs) =>
      cs.map((c) => {
        const x = c.col * ROWS + c.row;
        if (wild.has(x)) return { ...c, fx: 'flip' };
        if (gone.has(x)) return { ...c, fx: 'gone' };
        return { ...c, fx: undefined };
      }),
    );
    if (wild.size) sfx.wild();
    sfx.pop();
    await sleep(scaled(fast, 200));
    if (wild.size) {
      setCards((cs) => cs.map((c) => (wild.has(c.col * ROWS + c.row) ? { ...c, code: 'W' } : c)));
    }
    await sleep(scaled(fast, 240));

    // 3. Survivors fall onto the gaps; new cards drop in on top.
    setCards((cs) => {
      const out: Card[] = [];
      for (let col = 0; col < COLS; col++) {
        const stay = cs
          .filter((c) => c.col === col && !gone.has(col * ROWS + c.row))
          .sort((a, b) => a.row - b.row);
        const fill = step.fill[col].split('');
        fill.forEach((code, j) => {
          out.push({ id: ++nextId, code, col, row: j, from: fill.length + 0.3, delay: 0 });
        });
        stay.forEach((c, j) => out.push({ ...c, row: fill.length + j, fx: undefined, from: undefined }));
      }
      return out;
    });
    if (step.fill.some((f) => f.includes('X'))) {
      window.setTimeout(() => sfx.scatter(step.grid.split('X').length - 1), scaled(fast, 260));
    }
    await sleep(scaled(fast, 520));
  }, []);

  /** Play a grid's cascades; returns the running total after them. */
  const playCascades = useCallback(
    async (steps: CascadeStep[], before: number, cap: number) => {
      let sum = before;
      for (let i = 0; i < steps.length; i++) {
        await playStep(steps[i], i, sum, cap);
        sum += steps[i].win;
      }
      setCards((cs) => cs.map((c) => ({ ...c, fx: undefined, from: undefined })));
      return sum;
    },
    [playStep],
  );

  /** The scatters on the reels light up. */
  const showScatters = useCallback(async () => {
    setCards((cs) => cs.map((c) => ({ ...c, fx: c.code === 'X' ? 'scatter' : 'dim', from: undefined })));
    sfx.scatter(countScatters(cardsRef.current) + 1);
    await sleep(scaled(turboRef.current, 1500));
    setCards((cs) => cs.map((c) => ({ ...c, fx: undefined })));
  }, []);

  const stopAuto = useCallback(() => {
    autoRef.current = 0;
    setAutoLeft(0);
  }, []);

  const spin = useCallback(async () => {
    if (busyRef.current) return;
    const b = betRef.current;
    if (!getStoredApiKey()) {
      showToast('Open the game from the app to play');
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
    if (!mutedRef.current) startMusic();
    sfx.spin();
    setCombo(0);
    setWin(0);
    const before = balanceRef.current;
    setShownBalance(before - b);
    const t0 = performance.now();
    const req = gameApiFetch<SpinResponse>(`/games/${SLUG}/spin`, {
      method: 'POST',
      body: { amount: b },
      timeoutMs: 15000,
    }).then((r) => {
      if (r.ok) setLatency(Math.round(performance.now() - t0));
      return r;
    });
    const oldCodes = [...cardsRef.current]
      .sort((x, y) => x.col * ROWS + x.row - (y.col * ROWS + y.row))
      .map((c) => c.code)
      .join('');
    await dropOut();
    const res = await req;

    if (!res.ok) {
      setShownBalance(before);
      await dropIn(oldCodes.replace(/W/g, 'a'));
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
    const cap = r.total_win;
    // Stake is gone now; the win is added once everything has played.
    setShownBalance(r.balance - r.total_win);
    await dropIn(r.grid);
    let sum = await playCascades(r.steps, 0, cap);

    // ─── free game ───
    if (r.free) {
      const baseWin = sum;
      let of = Math.min(FREE.spins, FREE.maxSpins);
      await showScatters();
      await hold(() => setBanner({ kind: 'intro', spins: of }), turboRef.current ? 1800 : 2800);
      sfx.freeStart();
      for (let k = 0; k < r.free.spins.length; k++) {
        const fs = r.free.spins[k];
        setFree({ n: k + 1, of });
        setCombo(0);
        sfx.spin();
        await dropOut();
        await dropIn(fs.grid);
        sum = await playCascades(fs.steps, sum, cap);
        if (fs.added > 0) {
          of += fs.added;
          await showScatters();
          sfx.retrigger();
          setFree({ n: k + 1, of });
          await hold(() => setBanner({ kind: 'more', spins: fs.added }), turboRef.current ? 1100 : 1700);
        }
        await sleep(scaled(turboRef.current, 380));
      }
      const freeWin = Math.max(0, Math.min(r.free.win, cap - baseWin));
      sfx.bigWin();
      await hold(
        () => setBanner({ kind: 'done', amount: freeWin, spins: r.free!.spins.length }),
        turboRef.current ? 2600 : 4200,
      );
      setFree(null);
      setCombo(0);
    }

    setCards((cs) => cs.map((c) => ({ ...c, fx: undefined, from: undefined })));
    setWin(r.total_win);
    setShownBalance(r.balance);
    if (r.total_win > 0) sfx.coin();

    const x = r.total_win / b;
    if (!r.free && x >= 10) {
      sfx.bigWin();
      await hold(
        () => setBigWin({ amount: r.total_win, tier: x >= 50 ? 'SUPER WIN' : x >= 25 ? 'MEGA WIN' : 'BIG WIN' }),
        turboRef.current ? 2600 : 4200,
      );
    }

    busyRef.current = false;
    setBusy(false);
    if (autoRef.current > 0) {
      autoRef.current -= 1;
      setAutoLeft(autoRef.current);
      if (autoRef.current > 0) {
        window.setTimeout(() => void spinRef.current(), turboRef.current ? 150 : 400);
      }
    }
  }, [dropIn, dropOut, hold, playCascades, setShownBalance, showScatters, showToast, stopAuto]);

  useEffect(() => {
    spinRef.current = spin;
  }, [spin]);

  const onSpinButton = () => {
    if (autoRef.current > 0) {
      stopAuto();
      return;
    }
    void spin();
  };
  const startAuto = (n: number) => {
    setPopup(null);
    autoRef.current = n;
    setAutoLeft(n);
    void spin();
  };
  const stepBet = (dir: 1 | -1) => {
    if (busy) return;
    sfx.click();
    const i = BET_STEPS.indexOf(bet);
    const next = BET_STEPS[Math.max(0, Math.min(BET_STEPS.length - 1, i + dir))];
    setBet(next);
    savePrefs({ bet: next });
  };
  const toggleTurbo = () => {
    sfx.click();
    const next = !turbo;
    setTurbo(next);
    savePrefs({ turbo: next });
  };
  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    applyMute(next);
    if (next) stopMusic();
    else {
      sfx.click();
      if (busyRef.current) startMusic();
    }
    savePrefs({ muted: next });
  };
  const open = (p: Popup) => {
    sfx.click();
    setPopup(p);
  };
  const onBack = () => {
    void import('@/lib/flutter-bridge').then(({ closeGame }) => closeGame());
  };
  const onWallet = () => {
    void import('@/lib/flutter-bridge').then(({ openWallet }) => openWallet());
  };

  const levels = free ? FREE_COMBO : COMBO;
  return (
    <div className={styles.root}>
      <div className={`${styles.frame} ${turbo ? styles.fast : ''} ${free ? styles.freeMode : ''}`}>
        <div className={styles.board} aria-hidden />
        <div className={styles.damask} aria-hidden />

        {/* ─── header ─── */}
        <button type="button" className={`${styles.hBtn} ${styles.hBack}`} aria-label="Back" onClick={onBack} />
        <button
          type="button"
          className={`${styles.hBtn} ${styles.hSound} ${muted ? styles.hMuted : ''}`}
          aria-label={muted ? 'Sound off' : 'Sound on'}
          aria-pressed={!muted}
          onClick={toggleMute}
        />
        <div className={styles.signal} aria-label={latency == null ? 'Latency unknown' : `Latency ${latency} ms`}>
          <i
            className={latency != null && latency > 600 ? styles.signalSlow : undefined}
            aria-hidden
          />
          <span>{latency == null ? '--' : `${Math.min(latency, 9999)}MS`}</span>
        </div>
        <button type="button" className={`${styles.hBtn} ${styles.hRanking}`} aria-label="Ranking" onClick={() => open('ranking')} />
        <button type="button" className={`${styles.hBtn} ${styles.hRules}`} aria-label="Rules" onClick={() => open('rules')} />
        <button type="button" className={`${styles.hBtn} ${styles.hRecord}`} aria-label="Record" onClick={() => open('record')} />

        {/* ─── combo bar ─── */}
        <div className={styles.bar} aria-label={`${free ? 'Free game combo' : 'Combo'} x${levels[combo]}`}>
          {levels.map((n, i) =>
            free ? (
              <span key={n} className={`${styles.chip} ${styles.chipText} ${i === combo ? styles.chipOn : ''}`}>
                ×{n}
              </span>
            ) : (
              <span
                key={n}
                className={`${styles.chip} ${i === combo ? styles.chipOn : ''}`}
                style={{ backgroundImage: `url(/jester-cascade/x${n}-${i === combo ? 'on' : 'off'}.webp)` }}
              />
            ),
          )}
        </div>

        {/* ─── reels ─── */}
        <div className={styles.reels}>
          <div className={styles.shutters} aria-hidden>
            {[0, 1, 2, 3, 4].map((c) => (
              <span key={c} style={{ ['--c' as string]: c }} />
            ))}
          </div>
          <div className={styles.clip}>
            <div className={styles.grid} ref={gridRef}>
              {cards.map((c) => (
                <div
                  key={c.id}
                  ref={(el) => {
                    if (el) cardEls.current.set(c.id, el);
                    else cardEls.current.delete(c.id);
                  }}
                  className={`${styles.card} ${c.fx ? styles[`fx_${c.fx}`] : ''} ${isGold(c.code) ? styles.gold : ''} ${
                    c.code === 'W' ? styles.wild : ''
                  } ${c.code === 'X' ? styles.scatter : ''}`}
                  style={{ ['--c' as string]: c.col, ['--r' as string]: c.row, backgroundImage: `url(${CARD_ART[c.code]})` }}
                />
              ))}
            </div>
          </div>
          {stepWin && stepWin.amount > 0 && (
            <div key={stepWin.key} className={styles.stepWin}>
              +{fmt(stepWin.amount)}
              {stepWin.mult > 1 && <small>x{stepWin.mult}</small>}
            </div>
          )}
          {banner?.kind === 'more' && <div className={styles.moreBack} aria-hidden />}
          {banner?.kind === 'more' && (
            <div className={styles.more}>
              +{banner.spins}
              <small>FREE SPINS</small>
            </div>
          )}
        </div>

        {/* ─── win ─── */}
        <div className={styles.winPanel}>
          {free && (
            <span className={styles.freeCount}>
              <small>FREE</small>
              <b>
                {free.n}/{free.of}
              </b>
            </span>
          )}
          <span className={styles.winLabel} role="img" aria-label="Win" />
          <b className={styles.winValue}>{fmt(win)}</b>
        </div>

        <span className={styles.logo} role="img" aria-label="Jester Cascade" />

        {/* ─── controls ─── */}
        <div className={styles.controls}>
          <span
            className={styles.avatar}
            style={player.avatar ? { backgroundImage: `url(${JSON.stringify(player.avatar)})` } : undefined}
            aria-hidden
          />
          <span className={styles.avatarRing} aria-hidden />
          <div className={styles.balance}>
            <i aria-hidden />
            <b>{fmt(balance)}</b>
          </div>
          <button type="button" className={styles.add} aria-label="Add coins" onClick={onWallet} />

          <button
            type="button"
            className={styles.minus}
            aria-label="Lower bet"
            disabled={busy || bet === BET_STEPS[0]}
            onClick={() => stepBet(-1)}
          />
          <div className={styles.betPill} aria-label={`Bet ${fmt(bet)}`}>
            {short(bet)}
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
            className={`${styles.turbo} ${turbo ? styles.on : ''}`}
            aria-label={turbo ? 'Turbo on' : 'Turbo off'}
            aria-pressed={turbo}
            onClick={toggleTurbo}
          />
          <button
            type="button"
            className={`${styles.auto} ${autoLeft > 0 ? styles.on : ''}`}
            aria-label="Auto spin"
            disabled={(busy && autoLeft === 0) || autoLeft > 0}
            onClick={() => (popup === 'auto' ? setPopup(null) : open('auto'))}
          />
          {popup === 'auto' && (
            <div className={styles.autoMenu} role="menu" aria-label="Auto spins">
              {AUTO_COUNTS.map((n) => (
                <button key={n} type="button" role="menuitem" onClick={() => startAuto(n)}>
                  {n}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            className={`${styles.spin} ${busy ? styles.spinBusy : ''} ${autoLeft > 0 ? styles.spinAuto : ''}`}
            aria-label={autoLeft > 0 ? 'Stop auto spin' : 'Spin'}
            disabled={busy && autoLeft === 0}
            onClick={onSpinButton}
          >
            <span className={styles.arrows} aria-hidden />
            {autoLeft > 0 && (
              <span className={styles.autoCount}>
                <b>{autoLeft}</b>
                <small>STOP</small>
              </span>
            )}
          </button>
        </div>
        <div className={styles.version}>{VERSION}</div>
      </div>

      {popup === 'auto' && <div className={styles.menuShield} onPointerDown={() => setPopup(null)} />}

      {(banner?.kind === 'intro' || banner?.kind === 'done') && (
        <button type="button" className={styles.banner} onClick={finishHold} aria-label="Continue">
          <span className={styles.bigRays} aria-hidden />
          {banner.kind === 'intro' ? (
            <>
              <span className={styles.bHat} aria-hidden />
              <span className={styles.bTitle}>FREE GAME</span>
              <span className={styles.bLine}>
                <b>{banner.spins}</b> FREE SPINS
              </span>
              <span className={styles.bLevels}>
                {FREE_COMBO.map((n) => (
                  <i key={n}>×{n}</i>
                ))}
              </span>
            </>
          ) : (
            <>
              <span className={styles.bFan} aria-hidden />
              <span className={styles.bTitle}>FREE GAME WIN</span>
              <span className={styles.bAmount}>{fmt(banner.amount)}</span>
              <span className={styles.bLine}>
                in <b>{banner.spins}</b> free spins
              </span>
            </>
          )}
        </button>
      )}
      {bigWin && (
        <button type="button" className={styles.banner} onClick={finishHold} aria-label="Close">
          <span className={styles.bigRays} aria-hidden />
          <span className={styles.bTitle}>{bigWin.tier}</span>
          <span className={styles.bAmount}>{fmt(bigWin.amount)}</span>
        </button>
      )}
      {toast && <div className={styles.toast}>{toast}</div>}

      {popup === 'ranking' && <RankingPopup onClose={() => setPopup(null)} me={player} />}
      {popup === 'record' && <RecordPopup onClose={() => setPopup(null)} />}
      {popup === 'rules' && <RulesPopup onClose={() => setPopup(null)} bet={bet} />}

      <JesterSplash progress={progress} visible={splash} />
    </div>
  );
}
