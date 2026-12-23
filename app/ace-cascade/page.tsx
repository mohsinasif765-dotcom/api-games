'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import styles from './ace.module.css';
import {
  BET_STEPS,
  CARD_ART,
  COLS,
  ROWS,
  SLUG,
  UI_ART,
  colOf,
  fmt,
  isGold,
  rowOf,
  type SpinResponse,
} from './config';
import { AceSplash } from './AceSplash';
import { AutoPicker, BoardPopup, RecordsPopup, RulesPopup, SettingsPopup, type Popup } from './AcePopups';
import { setVolumes, sfx, startMusic, stopMusic } from './sfx';
import { bootstrapPlayerSession } from '@/lib/bootstrapPlayerSession';
import { fetchMe, gameApiFetch, getStoredApiKey } from '@/lib/game-api-client';
import { preloadImages } from '@/lib/preloadImages';

/** Board shown before the first spin (column-major, row 0 on top). */
const DEMO = 'ahkqkQjsqdKajJchsakd';
const PREFS = 'ace_cascade.prefs';

type Card = {
  id: number;
  code: string;
  col: number;
  row: number;
  fx?: 'win' | 'dim' | 'gone' | 'flip';
  /** New card: rows it falls from above its spot, and its start delay (ms). */
  from?: number;
  delay?: number;
};

type Prefs = { bet: number; turbo: boolean; sound: number; music: number };
const DEFAULT_PREFS: Prefs = { bet: 1000, turbo: false, sound: 80, music: 40 };

function loadPrefs(): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS) || '{}') as Partial<Prefs>;
    return {
      bet: BET_STEPS.includes(Number(p.bet)) ? Number(p.bet) : DEFAULT_PREFS.bet,
      turbo: !!p.turbo,
      sound: Number.isFinite(p.sound) ? Number(p.sound) : DEFAULT_PREFS.sound,
      music: Number.isFinite(p.music) ? Number(p.music) : DEFAULT_PREFS.music,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));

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

export default function AceCascadePage() {
  const [cards, setCards] = useState<Card[]>(DEMO_CARDS);
  const [splash, setSplash] = useState(true);
  const [progress, setProgress] = useState(5);
  const [balance, setBalance] = useState(0);
  const [bet, setBet] = useState(DEFAULT_PREFS.bet);
  const [turbo, setTurbo] = useState(false);
  const [vol, setVol] = useState({ sound: DEFAULT_PREFS.sound, music: DEFAULT_PREFS.music });
  const [win, setWin] = useState(0);
  const [combo, setCombo] = useState(0);
  const [busy, setBusy] = useState(false);
  const [autoLeft, setAutoLeft] = useState(0);
  const [popup, setPopup] = useState<Popup | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [stepWin, setStepWin] = useState<{ key: number; amount: number; mult: number } | null>(null);
  const [bigWin, setBigWin] = useState<{ amount: number; tier: string } | null>(null);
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
  const autoRef = useRef(0);
  const toastTimer = useRef<number | null>(null);
  const bigWinDone = useRef<(() => void) | null>(null);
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

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current != null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  const savePrefs = useCallback((p: Partial<Prefs>) => {
    try {
      const cur = { ...loadPrefs(), ...p };
      localStorage.setItem(PREFS, JSON.stringify(cur));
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
    setVol({ sound: p.sound, music: p.music });
    /* eslint-enable react-hooks/set-state-in-effect */
    setVolumes(p.sound, p.music);
    const creep = window.setInterval(() => setProgress((x) => Math.min(90, x + 6)), 180);
    (async () => {
      const [s] = await Promise.all([
        bootstrapPlayerSession(SLUG),
        preloadImages([...Object.values(CARD_ART), ...UI_ART]).catch(() => {}),
      ]);
      if (cancelled) return;
      setShownBalance(s.balance);
      setPlayer({ id: s.playerId, name: s.username, avatar: s.avatarUrl });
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

  const T = (ms: number) => (turboRef.current ? ms * 0.55 : ms);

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
    window.setTimeout(() => {
      for (let c = 0; c < COLS; c++) window.setTimeout(() => sfx.land(c), (c * 70 + 260) * speed);
    }, 0);
    await sleep((COLS * 70 + 420) * speed);
  }, []);

  const playStep = useCallback(
    async (step: SpinResponse['steps'][number], i: number, before: number) => {
      // 1. Show the winning cards.
      const hit = new Set<number>();
      for (const w of step.wins) for (const x of w.cells) hit.add(x);
      setCombo(Math.min(i, 3));
      setCards((cs) => cs.map((c) => ({ ...c, fx: hit.has(c.col * ROWS + c.row) ? 'win' : 'dim', from: undefined })));
      setStepWin({ key: Date.now(), amount: step.win, mult: step.mult });
      setWin(before + step.win);
      sfx.win(i);
      await sleep(T(900));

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
      await sleep(T(200));
      if (wild.size) {
        setCards((cs) => cs.map((c) => (wild.has(c.col * ROWS + c.row) ? { ...c, code: 'W' } : c)));
      }
      await sleep(T(240));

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
      await sleep(T(520));
    },
    [],
  );

  const finishBigWin = useCallback(() => {
    setBigWin(null);
    const done = bigWinDone.current;
    bigWinDone.current = null;
    done?.();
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
      autoRef.current = 0;
      setAutoLeft(0);
      void import('@/lib/flutter-bridge').then(({ openWallet }) => openWallet());
      return;
    }
    busyRef.current = true;
    setBusy(true);
    startMusic();
    sfx.spin();
    setCombo(0);
    setWin(0);
    const before = balanceRef.current;
    setShownBalance(before - b);
    const req = gameApiFetch<SpinResponse>(`/games/${SLUG}/spin`, {
      method: 'POST',
      body: { amount: b },
      timeoutMs: 15000,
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
      autoRef.current = 0;
      setAutoLeft(0);
      busyRef.current = false;
      setBusy(false);
      return;
    }

    const r = res.data;
    // Stake is gone now; the win is added once the cascades have played.
    setShownBalance(r.balance - r.total_win);
    await dropIn(r.grid);
    let sum = 0;
    for (let i = 0; i < r.steps.length; i++) {
      await playStep(r.steps[i], i, sum);
      sum += r.steps[i].win;
    }
    setCards((cs) => cs.map((c) => ({ ...c, fx: undefined, from: undefined })));
    setWin(r.total_win);
    setShownBalance(r.balance);
    if (r.total_win > 0) sfx.coin();

    const x = r.total_win / b;
    if (x >= 10) {
      sfx.bigWin();
      await new Promise<void>((done) => {
        bigWinDone.current = done;
        setBigWin({ amount: r.total_win, tier: x >= 50 ? 'SUPER WIN' : x >= 25 ? 'MEGA WIN' : 'BIG WIN' });
        window.setTimeout(() => {
          if (bigWinDone.current === done) finishBigWin();
        }, turboRef.current ? 2600 : 4200);
      });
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
  }, [dropIn, dropOut, finishBigWin, playStep, setShownBalance, showToast]);

  useEffect(() => {
    spinRef.current = spin;
  }, [spin]);

  const onSpinButton = () => {
    if (autoRef.current > 0) {
      autoRef.current = 0;
      setAutoLeft(0);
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
  const changeVol = (v: { sound: number; music: number }) => {
    setVol(v);
    setVolumes(v.sound, v.music);
    if (v.music > 0) startMusic();
    savePrefs(v);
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

  return (
    <div className={styles.root}>
      <div className={`${styles.frame} ${turbo ? styles.fast : ''}`}>
        {/* ─── header ─── */}
        <div className={styles.headBtns}>
          <button type="button" className={styles.hBtn} style={{ backgroundImage: 'url(/ace-cascade/btn-back.webp)' }} aria-label="Back" onClick={onBack} />
          <button type="button" className={styles.hBtn} style={{ backgroundImage: 'url(/ace-cascade/btn-settings.webp)' }} aria-label="Settings" onClick={() => open('settings')} />
          <button type="button" className={styles.hBtn} style={{ backgroundImage: 'url(/ace-cascade/btn-records.webp)' }} aria-label="Records" onClick={() => open('records')} />
          <button type="button" className={styles.hBtn} style={{ backgroundImage: 'url(/ace-cascade/btn-stats.webp)' }} aria-label="Leaderboard" onClick={() => open('board')} />
          <button type="button" className={styles.hBtn} style={{ backgroundImage: 'url(/ace-cascade/btn-help.webp)' }} aria-label="Rules" onClick={() => open('rules')} />
        </div>
        <div className={styles.wallet}>
          <span className={styles.coin} aria-hidden />
          <b>{fmt(balance)}</b>
          <button type="button" className={styles.walletPlus} aria-label="Add coins" onClick={onWallet} />
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className={styles.title} src="/ace-cascade/title.webp" alt="Ace Cascade" draggable={false} />

        {/* ─── combo bar ─── */}
        <div className={styles.bar} aria-label={`Combo x${[1, 2, 3, 5][combo]}`}>
          {[1, 2, 3, 5].map((n, i) => (
            <span
              key={n}
              className={`${styles.chip} ${i === combo ? styles.chipOn : ''}`}
              style={{ backgroundImage: `url(/ace-cascade/x${n}-${i === combo ? 'on' : 'off'}.webp)` }}
            />
          ))}
        </div>

        {/* ─── reels ─── */}
        <div className={styles.middle}>
          <div className={styles.reels}>
            <div className={styles.tray} aria-hidden>
              <span className={`${styles.jester} ${styles.jesterRed}`} />
              <span className={`${styles.jester} ${styles.jesterGreen}`} />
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
                    className={`${styles.card} ${c.fx ? styles[`fx_${c.fx}`] : ''} ${isGold(c.code) ? styles.gold : ''} ${c.code === 'W' ? styles.wild : ''}`}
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
          </div>
        </div>

        {/* ─── win / bet ─── */}
        <div className={styles.rim}>
          <span className={styles.rimLabel}>WIN</span>
          <span className={styles.rimValue}>{fmt(win)}</span>
          <span className={styles.rimGap} />
          <span className={styles.rimLabel}>BET</span>
          <span className={styles.rimValue}>{fmt(bet)}</span>
        </div>

        {/* ─── controls ─── */}
        <div className={styles.controls}>
          <button
            type="button"
            className={styles.cBtn}
            style={{ backgroundImage: `url(/ace-cascade/${turbo ? 'btn-turbo' : 'btn-turbo-off'}.webp)` }}
            aria-label={turbo ? 'Turbo on' : 'Turbo off'}
            aria-pressed={turbo}
            onClick={toggleTurbo}
          />
          <button
            type="button"
            className={styles.cBtn}
            style={{ backgroundImage: 'url(/ace-cascade/btn-minus.webp)' }}
            aria-label="Lower bet"
            disabled={busy || bet === BET_STEPS[0]}
            onClick={() => stepBet(-1)}
          />
          <button
            type="button"
            className={`${styles.spin} ${busy ? styles.spinBusy : ''} ${autoLeft > 0 ? styles.spinAuto : ''}`}
            aria-label={autoLeft > 0 ? 'Stop auto spin' : 'Spin'}
            disabled={busy && autoLeft === 0}
            onClick={onSpinButton}
          >
            {autoLeft > 0 && (
              <span className={styles.autoCount}>
                <b>{autoLeft}</b>
                <small>STOP</small>
              </span>
            )}
          </button>
          <button
            type="button"
            className={styles.cBtn}
            style={{ backgroundImage: 'url(/ace-cascade/btn-plus.webp)' }}
            aria-label="Raise bet"
            disabled={busy || bet === BET_STEPS[BET_STEPS.length - 1]}
            onClick={() => stepBet(1)}
          />
          <button
            type="button"
            className={styles.cBtn}
            style={{ backgroundImage: 'url(/ace-cascade/btn-auto.webp)' }}
            aria-label="Auto spin"
            disabled={busy || autoLeft > 0}
            onClick={() => open('auto')}
          />
        </div>
      </div>

      {bigWin && (
        <button type="button" className={styles.bigWin} onClick={finishBigWin} aria-label="Close">
          <span className={styles.bigRays} aria-hidden />
          <span className={styles.bigTier}>{bigWin.tier}</span>
          <span className={styles.bigAmount} style={{ ['--to' as string]: bigWin.amount }}>
            {fmt(bigWin.amount)}
          </span>
        </button>
      )}
      {toast && <div className={styles.toast}>{toast}</div>}

      {popup === 'settings' && (
        <SettingsPopup
          onClose={() => setPopup(null)}
          sound={vol.sound}
          music={vol.music}
          onChange={changeVol}
          uid={player.id}
        />
      )}
      {popup === 'board' && <BoardPopup onClose={() => setPopup(null)} me={player} />}
      {popup === 'records' && <RecordsPopup onClose={() => setPopup(null)} />}
      {popup === 'rules' && <RulesPopup onClose={() => setPopup(null)} bet={bet} />}
      {popup === 'auto' && <AutoPicker onClose={() => setPopup(null)} onPick={startAuto} />}

      <AceSplash progress={progress} visible={splash} />
    </div>
  );
}
