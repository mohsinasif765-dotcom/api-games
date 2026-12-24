'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import styles from './fish.module.css';
import {
  COST_STEPS,
  DEFAULT_COST,
  FISH,
  FISH_BY_CODE,
  PANEL_ART,
  SLUG,
  UI_ART,
  fmt,
  short,
  type FireResponse,
  type FishDef,
} from './config';
import { Sea } from './sea';
import { PirateFishSplash } from './PirateFishSplash';
import { AutoPopup, HelpPopup, SettingsPopup, type AutoSettings } from './PirateFishPopups';
import { setVolumes, sfx, startMusic, stopMusic } from './sfx';
import { bootstrapPlayerSession } from '@/lib/bootstrapPlayerSession';
import { fetchMe, gameApiFetch } from '@/lib/game-api-client';
import { preloadImages } from '@/lib/preloadImages';

const PREFS = 'pirate_fish.prefs';
/** Hits are charged in one request at most this often. */
const BATCH_MS = 1000;
const MAX_HITS = 60;

type Popup = 'help' | 'settings' | 'auto';
type Prefs = { cost: number; sound: number; music: number; auto: AutoSettings };
const DEFAULT_AUTO: AutoSettings = {
  codes: FISH.filter((f) => f.tile).map((f) => f.code),
  under20: false,
  countOn: false,
  count: 50,
};
const DEFAULT_PREFS: Prefs = { cost: DEFAULT_COST, sound: 80, music: 40, auto: DEFAULT_AUTO };

function loadPrefs(): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS) || '{}') as Partial<Prefs>;
    const vol = (v: unknown, d: number) => (Number.isFinite(Number(v)) ? Math.max(0, Math.min(100, Number(v))) : d);
    const a = (p.auto || {}) as Partial<AutoSettings>;
    return {
      cost: COST_STEPS.includes(Number(p.cost)) ? Number(p.cost) : DEFAULT_PREFS.cost,
      sound: vol(p.sound, DEFAULT_PREFS.sound),
      music: vol(p.music, DEFAULT_PREFS.music),
      auto: {
        codes: Array.isArray(a.codes) ? a.codes.filter((c) => FISH_BY_CODE[c]?.tile) : DEFAULT_AUTO.codes,
        under20: !!a.under20,
        countOn: !!a.countOn,
        count: Number.isFinite(Number(a.count)) ? Math.max(10, Math.min(990, Number(a.count))) : DEFAULT_AUTO.count,
      },
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

function playerTag(id: string | null, name: string | null) {
  if (name) return name.length > 14 ? `${name.slice(0, 13)}…` : name;
  return id ? `No.${id.slice(0, 6).toUpperCase()}` : 'Guest';
}

type QueuedHit = { id: number; f: string; cost: number };
type Banner = { key: number; def: FishDef; win: number; mult: number };

export default function PirateFishPage() {
  const [splash, setSplash] = useState(true);
  const [progress, setProgress] = useState(5);
  const [balance, setBalance] = useState(0);
  const [cost, setCost] = useState(DEFAULT_COST);
  const [sound, setSound] = useState(DEFAULT_PREFS.sound);
  const [music, setMusic] = useState(DEFAULT_PREFS.music);
  const [autoCfg, setAutoCfg] = useState<AutoSettings>(DEFAULT_AUTO);
  const [autoOn, setAutoOn] = useState(false);
  const [lockMode, setLockMode] = useState(false);
  const [popup, setPopup] = useState<Popup | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [latency, setLatency] = useState<number | null>(null);
  const [bossClock, setBossClock] = useState('--:--');
  const [bossAlert, setBossAlert] = useState<{ key: number; def: FishDef } | null>(null);
  const [banner, setBanner] = useState<Banner | null>(null);
  const [coinPop, setCoinPop] = useState(0);
  const [player, setPlayer] = useState<{ id: string | null; name: string | null; avatar: string | null }>({
    id: null,
    name: null,
    avatar: null,
  });

  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const cannonRef = useRef<HTMLDivElement | null>(null);
  const pivotRef = useRef<HTMLSpanElement | null>(null);
  const coinRef = useRef<HTMLSpanElement | null>(null);
  const seaRef = useRef<Sea | null>(null);

  // Coins: the server's balance, less every bullet not yet settled.
  const serverBal = useRef(0);
  const airCost = useRef(0);
  const queue = useRef<QueuedHit[]>([]);
  const inflight = useRef<QueuedHit[] | null>(null);
  const caught = useRef(new Set<number>());
  const lastSend = useRef(0);
  const hasKey = useRef(false);
  const ready = useRef(false);

  const lockModeRef = useRef(false);
  const autoShots = useRef<number | null>(null);
  const toastTimer = useRef<number | null>(null);
  const bannerTimer = useRef<number | null>(null);
  const bossTimer = useRef<number | null>(null);
  const lastNoCoins = useRef(0);
  const musicOn = useRef(DEFAULT_PREFS.music > 0);
  const musicStarted = useRef(false);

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

  /** Shown coins = server balance − bullets flying, queued or being charged. */
  const recompute = useCallback(() => {
    let owed = airCost.current;
    for (const h of queue.current) owed += h.cost;
    for (const h of inflight.current ?? []) owed += h.cost;
    setBalance(Math.max(0, serverBal.current - owed));
  }, []);

  const shownBalance = useCallback(() => {
    let owed = airCost.current;
    for (const h of queue.current) owed += h.cost;
    for (const h of inflight.current ?? []) owed += h.cost;
    return serverBal.current - owed;
  }, []);

  const stopAuto = useCallback(() => {
    autoShots.current = null;
    setAutoOn(false);
    const sea = seaRef.current;
    if (sea) {
      sea.auto = null;
      sea.lockId = null;
    }
  }, []);

  const resync = useCallback(
    (delay: number) => {
      window.setTimeout(async () => {
        const me = await fetchMe();
        if (!me.ok) return;
        serverBal.current = me.data.player.coins;
        recompute();
      }, delay);
    },
    [recompute],
  );

  // ─── charging: one request for up to 60 hits of one cost ─────
  const sendBatch = useCallback(async () => {
    if (inflight.current || queue.current.length === 0) return;
    // Hits on a fish the server already caught are dropped (never charged).
    queue.current = queue.current.filter((h) => !caught.current.has(h.id));
    if (queue.current.length === 0) {
      recompute();
      return;
    }
    const c = queue.current[0].cost;
    const batch: QueuedHit[] = [];
    const rest: QueuedHit[] = [];
    for (const h of queue.current) {
      if (h.cost === c && batch.length < MAX_HITS) batch.push(h);
      else rest.push(h);
    }
    queue.current = rest;
    inflight.current = batch;
    lastSend.current = performance.now();
    const t0 = performance.now();
    const res = await gameApiFetch<FireResponse>(`/games/${SLUG}/spin`, {
      method: 'POST',
      body: { amount: c, hits: batch.map((h) => ({ id: h.id, f: h.f })) },
      timeoutMs: 15000,
    });
    inflight.current = null;
    if (!res.ok) {
      recompute();
      if (res.status === 402) {
        showToast('Not enough coins');
        stopAuto();
        void import('@/lib/flutter-bridge').then(({ openWallet }) => openWallet());
        resync(300);
      } else if (res.status === 0) {
        showToast('Network error — checking your balance');
        resync(1500);
      } else {
        showToast(res.error || 'Shot failed');
        stopAuto();
        resync(300);
      }
      return;
    }
    setLatency(Math.round(performance.now() - t0));
    const r = res.data;
    serverBal.current = r.balance;
    const sea = seaRef.current;
    let best: Banner | null = null;
    for (const h of r.hits) {
      if (!h.kill) continue;
      caught.current.add(h.id);
      const sent = batch.find((b) => b.id === h.id);
      const def = sent ? FISH_BY_CODE[sent.f] : undefined;
      if (!def || !h.mult || !h.win) continue;
      sea?.catchFish(h.id, def.code, h.mult, h.win);
      sfx.catch(h.mult);
      if (h.mult >= 40 && (!best || h.win > best.win)) best = { key: Date.now(), def, win: h.win, mult: h.mult };
    }
    if (caught.current.size > 600) caught.current = new Set([...caught.current].slice(-300));
    queue.current = queue.current.filter((h) => !caught.current.has(h.id));
    recompute();
    if (best) {
      sfx.bigCatch();
      setBanner(best);
      if (bannerTimer.current != null) window.clearTimeout(bannerTimer.current);
      bannerTimer.current = window.setTimeout(() => setBanner(null), 2600);
    }
  }, [recompute, resync, showToast, stopAuto]);

  /** Where the cannon turns and where coins fly, in canvas px. */
  const measure = useCallback(() => {
    const sea = seaRef.current;
    const stage = stageRef.current;
    if (!sea || !stage) return;
    const s = stage.getBoundingClientRect();
    sea.resize(s.width, s.height);
    const p = pivotRef.current?.getBoundingClientRect();
    if (p) {
      sea.pivot = { x: p.left + p.width / 2 - s.left, y: p.top + p.height / 2 - s.top };
      sea.reach = (s.width / 860) * 140;
    }
    const c = coinRef.current?.getBoundingClientRect();
    if (c) sea.coinTarget = { x: c.left + c.width / 2 - s.left, y: c.top + c.height / 2 - s.top };
  }, []);

  const kickMusic = useCallback(() => {
    if (!musicOn.current) return;
    musicStarted.current = true;
    startMusic();
  }, []);

  // ─── boot ────────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    const prefs = loadPrefs();
    /* eslint-disable react-hooks/set-state-in-effect -- one-time read of saved prefs on mount */
    setCost(prefs.cost);
    setSound(prefs.sound);
    setMusic(prefs.music);
    setAutoCfg(prefs.auto);
    /* eslint-enable react-hooks/set-state-in-effect */
    musicOn.current = prefs.music > 0;
    setVolumes(prefs.sound, prefs.music);

    const canvas = canvasRef.current!;
    const sea = new Sea(canvas, {
      canFire: (c) => {
        if (!hasKey.current) {
          if (performance.now() - lastNoCoins.current > 3000) {
            lastNoCoins.current = performance.now();
            showToast('Open the game from the app to play');
          }
          return false;
        }
        if (shownBalance() < c) {
          if (performance.now() - lastNoCoins.current > 3000) {
            lastNoCoins.current = performance.now();
            showToast('Not enough coins');
            stopAuto();
            void import('@/lib/flutter-bridge').then(({ openWallet }) => openWallet());
          }
          return false;
        }
        airCost.current += c;
        recompute();
        return true;
      },
      onHit: (id, f, c) => {
        airCost.current = Math.max(0, airCost.current - c);
        if (caught.current.has(id)) {
          recompute();
          return;
        }
        queue.current.push({ id, f, cost: c });
        recompute();
        sfx.hit();
      },
      onMiss: (c) => {
        airCost.current = Math.max(0, airCost.current - c);
        recompute();
      },
      onLockLost: () => {},
      onBoss: (def) => {
        sfx.boss();
        setBossAlert({ key: Date.now(), def });
        if (bossTimer.current != null) window.clearTimeout(bossTimer.current);
        bossTimer.current = window.setTimeout(() => setBossAlert(null), 2800);
      },
      onCoin: () => {
        sfx.coin();
        setCoinPop((n) => n + 1);
      },
      onShot: () => {
        sfx.shot();
        if (autoShots.current != null && sea.auto) {
          autoShots.current -= 1;
          if (autoShots.current <= 0) stopAuto();
        }
      },
    });
    sea.cost = prefs.cost;
    sea.cannonEl = cannonRef.current;
    seaRef.current = sea;
    if (process.env.NODE_ENV !== 'production') (window as unknown as { __pirateSea?: Sea }).__pirateSea = sea;

    const creep = window.setInterval(() => setProgress((x) => Math.min(90, x + 5)), 180);
    (async () => {
      const [s] = await Promise.all([
        bootstrapPlayerSession(SLUG),
        preloadImages(UI_ART).catch(() => {}),
        sea.load().catch(() => {}),
      ]);
      if (cancelled) return;
      hasKey.current = !!s.apiKey;
      serverBal.current = s.balance;
      recompute();
      setPlayer({ id: s.playerId, name: s.username, avatar: s.avatarUrl });
      if (s.serverNowSentAt != null && s.serverNowReceivedAt != null) {
        setLatency(Math.max(1, Math.round(s.serverNowReceivedAt - s.serverNowSentAt)));
      }
      if (!s.apiKey) showToast('Open the game from the app to play');
      window.clearInterval(creep);
      setProgress(100);
      measure();
      sea.start();
      ready.current = true;
      window.setTimeout(() => setSplash(false), 350);
      void preloadImages(PANEL_ART).catch(() => {});
    })();

    const onResize = () => measure();
    window.addEventListener('resize', onResize);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null;
    if (stageRef.current) ro?.observe(stageRef.current);
    const onVis = () => {
      if (document.hidden) {
        stopMusic();
        sea.trigger = null;
        void sendBatch();
      } else if (musicStarted.current && musicOn.current) {
        startMusic();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelled = true;
      window.clearInterval(creep);
      window.removeEventListener('resize', onResize);
      ro?.disconnect();
      document.removeEventListener('visibilitychange', onVis);
      sea.stop();
      stopMusic();
    };
  }, [measure, recompute, sendBatch, showToast, shownBalance, stopAuto]);

  // Send hits about once a second (one request at a time).
  useEffect(() => {
    const t = window.setInterval(() => {
      if (!ready.current || inflight.current || queue.current.length === 0) return;
      if (performance.now() - lastSend.current >= BATCH_MS || queue.current.length >= MAX_HITS) void sendBatch();
    }, 150);
    return () => window.clearInterval(t);
  }, [sendBatch]);

  // Boss countdown on the red ribbon.
  useEffect(() => {
    const t = window.setInterval(() => {
      const sea = seaRef.current;
      if (!sea?.running) return;
      if (sea.bossOnScreen()) {
        setBossClock('BOSS');
        return;
      }
      const s = Math.max(0, Math.ceil(sea.bossIn));
      setBossClock(`${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`);
    }, 500);
    return () => window.clearInterval(t);
  }, []);

  // ─── input ───────────────────────────────────────────────────
  const point = (e: React.PointerEvent) => {
    const r = stageRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const sea = seaRef.current;
    if (!sea || !ready.current) return;
    if (!musicStarted.current) kickMusic();
    const p = point(e);
    if (lockModeRef.current) {
      const id = sea.fishAt(p.x, p.y);
      if (id != null) {
        sea.lockId = id;
        sfx.click();
        return;
      }
    }
    e.currentTarget.setPointerCapture?.(e.pointerId);
    sea.lockId = lockModeRef.current ? sea.lockId : null;
    sea.trigger = p;
  };
  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const sea = seaRef.current;
    if (sea?.trigger) sea.trigger = point(e);
  };
  const onUp = () => {
    const sea = seaRef.current;
    if (sea) sea.trigger = null;
  };

  // ─── controls ────────────────────────────────────────────────
  const stepCost = (dir: 1 | -1) => {
    sfx.click();
    const i = COST_STEPS.indexOf(cost);
    const next = COST_STEPS[Math.max(0, Math.min(COST_STEPS.length - 1, i + dir))];
    setCost(next);
    if (seaRef.current) seaRef.current.cost = next;
    savePrefs({ cost: next });
  };
  const toggleLock = () => {
    sfx.click();
    const next = !lockMode;
    lockModeRef.current = next;
    setLockMode(next);
    if (!next && seaRef.current && !seaRef.current.auto) seaRef.current.lockId = null;
    if (next) showToast('Tap a fish to lock on');
  };
  const onAutoButton = () => {
    sfx.click();
    if (autoOn) {
      stopAuto();
      showToast('Auto shoot off');
      return;
    }
    setPopup('auto');
  };
  const startAuto = (cfg: AutoSettings) => {
    setAutoCfg(cfg);
    savePrefs({ auto: cfg });
    setPopup(null);
    const sea = seaRef.current;
    if (!sea) return;
    if (!hasKey.current) {
      showToast('Open the game from the app to play');
      return;
    }
    if (cfg.codes.length === 0 && !cfg.under20) {
      showToast('Pick at least one fish');
      return;
    }
    if (!musicStarted.current) kickMusic();
    sea.auto = { codes: new Set(cfg.codes), under20: cfg.under20 };
    sea.lockId = null;
    autoShots.current = cfg.countOn ? cfg.count : null;
    setAutoOn(true);
    showToast(cfg.countOn ? `Auto shoot: ${cfg.count} shots` : 'Auto shoot on');
  };
  const onSound = (v: number) => {
    setSound(v);
    setVolumes(v, music);
    savePrefs({ sound: v });
  };
  const onMusic = (v: number) => {
    setMusic(v);
    musicOn.current = v > 0;
    setVolumes(sound, v);
    if (v > 0 && musicStarted.current) startMusic();
    savePrefs({ music: v });
  };
  const exitGame = () => {
    sfx.click();
    void sendBatch();
    void import('@/lib/flutter-bridge').then(({ closeGame }) => closeGame());
  };
  const openPopup = (p: Popup) => {
    sfx.click();
    if (seaRef.current) seaRef.current.trigger = null;
    setPopup(p);
  };

  const ms = latency == null ? '—' : `${Math.min(999, latency)}ms`;
  const wifiLevel = latency == null ? 3 : latency < 150 ? 3 : latency < 400 ? 2 : 1;

  return (
    <div className={styles.game}>
      <div className={styles.stage} ref={stageRef}>
        <canvas
          ref={canvasRef}
          className={styles.sea}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onLostPointerCapture={onUp}
          aria-label="Sea — tap or hold to shoot"
        />

        {/* top: player */}
        <div className={styles.plate}>
          <span className={styles.profile}>
            <i style={player.avatar ? { backgroundImage: `url(${JSON.stringify(player.avatar)})` } : undefined} />
          </span>
          <span className={styles.plateText}>
            <b className={styles.name}>{playerTag(player.id, player.name)}</b>
            <span className={styles.coins}>
              <span key={coinPop} ref={coinRef} className={styles.coinIcon} />
              {balance >= 1e7 ? short(balance) : fmt(balance)}
            </span>
          </span>
        </div>

        {/* right: boss clock, ping, tools */}
        <div className={styles.side}>
          <div className={`${styles.timer} ${bossClock === 'BOSS' ? styles.timerBoss : ''}`}>
            <small>BOSS</small>
            {bossClock === 'BOSS' ? 'NOW' : bossClock}
          </div>
          <div className={styles.ping} data-level={wifiLevel}>
            <i />
            {ms}
          </div>
          <button type="button" className={styles.tool} onClick={exitGame}>
            <i className={styles.toolExit} />
            exit
          </button>
          <button type="button" className={styles.tool} onClick={() => openPopup('settings')}>
            <i className={styles.toolSettings} />
            settings
          </button>
          <button type="button" className={styles.tool} onClick={() => openPopup('help')}>
            <i className={styles.toolHelp}>?</i>
            help
          </button>
          <button type="button" className={styles.tool} onClick={toggleLock} aria-pressed={lockMode}>
            <i className={lockMode ? styles.toolLockOn : styles.toolLock} />
            lock
          </button>
          <button type="button" className={styles.tool} onClick={onAutoButton} aria-pressed={autoOn}>
            <i className={autoOn ? styles.toolAutoOn : styles.toolAuto} />
            {autoOn ? 'stop' : 'auto'}
          </button>
        </div>

        {/* bottom: cannon and cost */}
        <div className={styles.gun}>
          <span ref={pivotRef} className={styles.pivot} />
          <div ref={cannonRef} className={styles.cannon} />
          <div className={styles.costBar}>
            <button type="button" className={styles.costDown} aria-label="Lower cost" onClick={() => stepCost(-1)} />
            <b className={styles.cost}>{fmt(cost)}</b>
            <button type="button" className={styles.costUp} aria-label="Raise cost" onClick={() => stepCost(1)} />
          </div>
        </div>

        {autoOn && <div className={styles.autoBadge}>AUTO</div>}

        {bossAlert && (
          <div key={bossAlert.key} className={styles.bossAlert} aria-live="polite">
            <span className={styles.bossArt} style={{ backgroundImage: `url(${bossAlert.def.art})` }} />
            <b>BOSS INCOMING</b>
            <small>
              {bossAlert.def.name} · x{bossAlert.def.min} – x{bossAlert.def.max}
            </small>
          </div>
        )}
        {banner && (
          <div key={banner.key} className={styles.banner} aria-live="polite">
            <span className={styles.bannerArt} style={{ backgroundImage: `url(${banner.def.art})` }} />
            <b>BIG CATCH</b>
            <strong>+{fmt(banner.win)}</strong>
            <small>
              {banner.def.name} x{banner.mult}
            </small>
          </div>
        )}
        {toast && <div className={styles.toast}>{toast}</div>}
      </div>

      {popup === 'help' && <HelpPopup onClose={() => setPopup(null)} />}
      {popup === 'settings' && (
        <SettingsPopup sound={sound} music={music} onSound={onSound} onMusic={onMusic} onClose={() => setPopup(null)} />
      )}
      {popup === 'auto' && <AutoPopup initial={autoCfg} onStart={startAuto} onClose={() => setPopup(null)} />}

      <PirateFishSplash progress={progress} visible={splash} />
    </div>
  );
}
