'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import styles from './rocket-rush.module.css';
import { GameSplash } from '@/components/GameSplash';
import { bootstrapPlayerSession } from '@/lib/bootstrapPlayerSession';
import { ClockSync } from '@/lib/clockSync';
import {
  crashCashOut,
  fetchGameHistory,
  fetchGameRound,
  fetchMe,
  fetchRecentResults,
  getStoredApiKey,
  placeGameBet,
  type GameHistoryRow,
} from '@/lib/game-api-client';
import {
  getGameSocket,
  joinGameRoom,
  leaveGameRoom,
  type GameLiveSnapshot,
} from '@/lib/gameGateway';

const SLUG = 'rocket_rush';
/** Must match game_configs.meta (growth / max_multiplier) in db/crash-game.sql. */
const GROWTH = 0.12;
const MAX_MULT = 100;
/** Bet amounts, each drawn as a fuel can (public/rocket-rush/can_<label>.webp). */
const CHIPS = [
  { value: 1000, label: '1k' },
  { value: 10000, label: '10k' },
  { value: 50000, label: '50k' },
  { value: 100000, label: '100k' },
];
const HISTORY_MAX = 30;
/** The rocket art's nose points this many degrees right of straight up. */
const ART_TILT_DEG = 28;

type Round = {
  id: string;
  number: number | null;
  status: string;
  betting_ends_at: string | null;
  spinning_ends_at: string | null;
  winner_result: string | null;
};
type Phase = 'loading' | 'betting' | 'flying' | 'crashed';
type MyRound = {
  roundId: string;
  staked: number;
  auto: number | null;
  cashed: { mult: number; payout: number } | null;
  lost: boolean;
};

const multAt = (ms: number) =>
  Math.max(1, Math.floor(Math.exp((GROWTH * Math.max(0, ms)) / 1000) * 100) / 100);
const fmtCoins = (n: number) => Math.floor(n).toLocaleString('en-US');
const fmtMult = (m: number) => `${m.toFixed(2)}x`;

function phaseOf(r: Round | null): Phase {
  if (!r) return 'loading';
  if (r.status === 'betting') return 'betting';
  if (r.status === 'spinning' && !r.winner_result) return 'flying';
  return 'crashed';
}

function toRound(raw: Record<string, unknown> | null | undefined): Round | null {
  if (!raw || !raw.id) return null;
  return {
    id: String(raw.id),
    number: raw.round_number == null || raw.round_number === '' ? null : Number(raw.round_number),
    status: String(raw.status ?? ''),
    betting_ends_at: (raw.betting_ends_at as string | null) ?? null,
    spinning_ends_at: (raw.spinning_ends_at as string | null) ?? null,
    winner_result: (raw.winner_result as string | null) ?? null,
  };
}

function snapToRound(s: GameLiveSnapshot): Round | null {
  if (!s || s.empty || !s.round_id) return null;
  return toRound({ ...s, id: s.round_id });
}

function pillClass(m: number) {
  if (m >= 10) return styles.pillGold;
  if (m >= 2) return styles.pillTeal;
  return styles.pillSlate;
}

/** Fixed star field (deterministic: same on server and client render). */
const STARS = (() => {
  let seed = 7;
  const rnd = () => {
    seed = (seed * 9301 + 49297) % 233280;
    return seed / 233280;
  };
  return Array.from({ length: 26 }, (_, i) => ({
    id: i,
    left: rnd() * 100,
    top: rnd() * 100,
    size: 6 + rnd() * 10,
    dot: rnd() > 0.45,
    twinkle: rnd() * 3,
  }));
})();

export default function RocketRushPage() {
  const [splash, setSplash] = useState(true);
  const [progress, setProgress] = useState(5);
  const [round, setRound] = useState<Round | null>(null);
  const [balance, setBalance] = useState(0);
  const [history, setHistory] = useState<number[]>([]);
  const [stakes, setStakes] = useState<[number, number]>([1000, 1000]);
  const [autoOns, setAutoOns] = useState<[boolean, boolean]>([false, false]);
  const [autoVals, setAutoVals] = useState<[number, number]>([2, 2]);
  const [mines, setMines] = useState<[MyRound | null, MyRound | null]>([null, null]);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [online, setOnline] = useState(true);
  const [ping, setPing] = useState<number | null>(null);
  const [allOpen, setAllOpen] = useState(false);
  const [recordsOpen, setRecordsOpen] = useState(false);
  const [records, setRecords] = useState<GameHistoryRow[] | null>(null);
  const [twinOn, setTwinOn] = useState(false);
  const [soundOn, setSoundOn] = useState(true);

  const clockRef = useRef(new ClockSync());
  const roundRef = useRef<Round | null>(null);
  const minesRef = useRef<[MyRound | null, MyRound | null]>([null, null]);
  const cashingRefs = useRef<[boolean, boolean]>([false, false]);
  const crashSeenRef = useRef<string | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rocketRef = useRef<HTMLDivElement | null>(null);
  const multRef = useRef<HTMLDivElement | null>(null);
  const subRef = useRef<HTMLDivElement | null>(null);
  const cashTextRefs = useRef<[HTMLSpanElement | null, HTMLSpanElement | null]>([null, null]);
  const starsRef = useRef<HTMLDivElement | null>(null);
  const readoutRef = useRef<HTMLDivElement | null>(null);
  const burstRef = useRef<HTMLDivElement | null>(null);
  const blastImgRef = useRef<HTMLImageElement | null>(null);
  const blastBlobRef = useRef<Blob | null>(null);
  const blastUrlRef = useRef<string | null>(null);

  // The blast WebP plays once. Browsers share one animation clock per image URL,
  // so each crash gets a fresh object URL to restart it from frame one.
  useEffect(() => {
    let alive = true;
    fetch('/rocket-rush/blast.webp')
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => {
        if (alive && b) blastBlobRef.current = b;
      })
      .catch(() => {});
    return () => {
      alive = false;
      if (blastUrlRef.current) URL.revokeObjectURL(blastUrlRef.current);
    };
  }, []);
  const toastTimer = useRef<number | null>(null);
  const historyTimer = useRef<number | null>(null);

  useEffect(() => {
    roundRef.current = round;
  }, [round]);
  useEffect(() => {
    minesRef.current = mines;
  }, [mines]);
  const phase = phaseOf(round);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current != null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2200);
  }, []);

  const refreshBalance = useCallback(async () => {
    if (!getStoredApiKey()) return;
    const me = await fetchMe();
    if (me.ok) setBalance(me.data.player.coins);
  }, []);

  const syncHistory = useCallback((delayMs: number) => {
    if (historyTimer.current != null) window.clearTimeout(historyTimer.current);
    historyTimer.current = window.setTimeout(async () => {
      const res = await fetchRecentResults(SLUG);
      if (!res.ok || !res.data.results?.length) return;
      if (phaseOf(roundRef.current) === 'flying') return;
      const next = res.data.results.map(Number).filter(Number.isFinite).slice(0, HISTORY_MAX);
      setHistory((prev) => (prev.join('|') === next.join('|') ? prev : next));
    }, delayMs);
  }, []);

  /** Every round update (socket push, poll, boot) goes through here. */
  const applyRound = useCallback(
    (next: Round | null) => {
      if (!next) return;
      const prev = roundRef.current;
      // Never step back to an older round (late poll after a socket push).
      if (prev && prev.id !== next.id && prev.status === 'betting' && next.status !== 'betting') {
        const prevEnd = prev.betting_ends_at ? Date.parse(prev.betting_ends_at) : NaN;
        if (Number.isFinite(prevEnd) && clockRef.current.serverNow() < prevEnd - 500) return;
      }
      if (prev && prev.id === next.id) {
        const rank = (r: Round) => (r.status === 'betting' ? 0 : r.winner_result ? 2 : 1);
        if (rank(next) < rank(prev)) return;
      }

      if (!prev || prev.id !== next.id) {
        // New round: forget last round's bet panel state.
        cashingRefs.current = [false, false];
        if (next.status === 'betting') {
          setMines([null, null]);
          syncHistory(1500);
          void refreshBalance();
        }
      }

      if (next.winner_result && crashSeenRef.current !== next.id) {
        crashSeenRef.current = next.id;
        const point = Number(next.winner_result);
        if (Number.isFinite(point)) {
          setHistory((h) => [point, ...h].slice(0, HISTORY_MAX));
        }
        const current = minesRef.current;
        const next2: [MyRound | null, MyRound | null] = [current[0], current[1]];
        let anySettled = false;
        for (let i = 0; i < 2; i++) {
          const my = current[i];
          if (my && my.roundId === next.id && !my.cashed && !my.lost) {
            anySettled = true;
            if (my.auto != null && my.auto <= point) {
              next2[i] = {
                ...my,
                cashed: { mult: my.auto, payout: Math.floor(my.staked * my.auto) },
              };
            } else {
              next2[i] = { ...my, lost: true };
            }
          }
        }
        if (anySettled) {
          setMines(next2);
          window.setTimeout(() => void refreshBalance(), 5500);
        }
      }
      roundRef.current = next;
      setRound(next);
    },
    [refreshBalance, syncHistory],
  );

  // ─── boot ────────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    const creep = window.setInterval(() => setProgress((p) => Math.min(90, p + 7)), 180);
    (async () => {
      const s = await bootstrapPlayerSession(SLUG);
      if (cancelled) return;
      if (s.serverNow && s.serverNowSentAt && s.serverNowReceivedAt) {
        clockRef.current.sample(s.serverNowSentAt, s.serverNowReceivedAt, s.serverNow);
      }
      setBalance(s.balance);
      if (s.recentResults.length) {
        setHistory(
          [...s.recentResults].reverse().map(Number).filter(Number.isFinite).slice(0, HISTORY_MAX),
        );
      }
      const r = toRound(s.round);
      if (r?.winner_result) crashSeenRef.current = r.id; // already in recent results
      applyRound(r);
      if (!s.apiKey) showToast('Open the game from the app to play');
      window.clearInterval(creep);
      setProgress(100);
      window.setTimeout(() => setSplash(false), 350);
    })();
    return () => {
      cancelled = true;
      window.clearInterval(creep);
    };
  }, [applyRound, showToast]);

  // ─── realtime: socket push + HTTP poll safety net ────────────
  useEffect(() => {
    if (!getStoredApiKey() && splash) return;
    const socket = getGameSocket();
    const onConnect = async () => {
      setOnline(true);
      await joinGameRoom(socket, SLUG);
    };
    const onSnap = (snap: GameLiveSnapshot) => {
      if (snap.slug && snap.slug !== SLUG) return;
      clockRef.current.samplePush(snap.server_now as string | undefined);
      applyRound(snapToRound(snap));
    };
    const onDown = () => setOnline(false);
    socket.on('connect', onConnect);
    socket.on('disconnect', onDown);
    socket.on('connect_error', onDown);
    socket.on('game:snapshot', onSnap);
    socket.on('game:event', onSnap);
    if (socket.connected) void onConnect();

    let stopped = false;
    let timer: number | null = null;
    const poll = async () => {
      const sentAt = Date.now();
      const res = await fetchGameRound(SLUG, 5000);
      if (stopped) return;
      if (res.ok) {
        const got = Date.now();
        clockRef.current.sample(sentAt, got, res.data.server_now);
        setPing(got - sentAt);
        applyRound(toRound(res.data.round));
      }
      const flying = phaseOf(roundRef.current) === 'flying';
      // Flying: poll every second even with a socket — a missed crash push
      // must not leave the rocket climbing.
      timer = window.setTimeout(poll, flying ? (socket.connected ? 1000 : 700) : socket.connected ? 3000 : 1500);
    };
    timer = window.setTimeout(poll, 1200);

    return () => {
      stopped = true;
      if (timer != null) window.clearTimeout(timer);
      socket.off('connect', onConnect);
      socket.off('disconnect', onDown);
      socket.off('connect_error', onDown);
      socket.off('game:snapshot', onSnap);
      socket.off('game:event', onSnap);
      leaveGameRoom(socket, SLUG);
    };
  }, [applyRound, splash]);

  // ─── cash out (per slot) ─────────────────────────────────────
  const cashOut = useCallback(async (slot: 0 | 1) => {
    const r = roundRef.current;
    const my = minesRef.current[slot];
    if (!r || !my || my.roundId !== r.id || my.cashed || my.lost || cashingRefs.current[slot]) return;
    if (phaseOf(r) !== 'flying') return;
    cashingRefs.current[slot] = true;
    setBusy(true);
    const opt = slot === 0 ? 'rocket' : 'rocket2';
    const res = await crashCashOut(SLUG, r.id, opt);
    setBusy(false);
    if (res.ok) {
      setBalance(res.data.balance);
      setMines((ms) => {
        const next: [MyRound | null, MyRound | null] = [ms[0], ms[1]];
        const cur = next[slot];
        if (cur && cur.roundId === r.id) {
          next[slot] = { ...cur, cashed: { mult: res.data.multiplier, payout: res.data.payout } };
        }
        return next;
      });
      void import('@/lib/flutter-bridge').then(({ reportGameWin }) =>
        reportGameWin({
          gameSlug: SLUG,
          gameName: 'Rocket Rush',
          winCoins: res.data.payout,
          multiplier: res.data.multiplier,
          betAmount: my.staked,
        }),
      );
    } else {
      cashingRefs.current[slot] = false;
      if (res.status !== 409) showToast(res.error || 'Cash out failed');
    }
  }, [showToast]);

  // ─── bet (per slot) ──────────────────────────────────────────
  const placeBet = useCallback(async (slot: 0 | 1, amount?: number) => {
    const amt = amount ?? stakes[slot];
    const r = roundRef.current;
    if (!r || phaseOf(r) !== 'betting') return;
    const ends = r.betting_ends_at ? Date.parse(r.betting_ends_at) : NaN;
    if (Number.isFinite(ends) && clockRef.current.serverNow() > ends - 250) return;
    if (!getStoredApiKey()) {
      showToast('Open the game from the app to play');
      return;
    }
    if (balance < amt) {
      showToast('Not enough coins');
      void import('@/lib/flutter-bridge').then(({ openWallet }) => openWallet());
      return;
    }
    const existing =
      minesRef.current[slot]?.roundId === r.id ? minesRef.current[slot] : null;
    const auto = existing ? existing.auto : autoOns[slot] ? autoVals[slot] : null;
    const option = slot === 0 ? 'rocket' : 'rocket2';
    setBusy(true);
    setBalance((b) => b - amt);
    const res = await placeGameBet({
      slug: SLUG,
      option,
      amount: amt,
      roundId: r.id,
      autoCashout: auto,
    });
    setBusy(false);
    if (res.ok) {
      setBalance(res.data.balance);
      setMines((ms) => {
        const next: [MyRound | null, MyRound | null] = [ms[0], ms[1]];
        const cur = next[slot];
        next[slot] = {
          roundId: r.id,
          staked: (cur?.roundId === r.id ? cur.staked : 0) + amt,
          auto,
          cashed: null,
          lost: false,
        };
        return next;
      });
    } else {
      setBalance((b) => b + amt);
      if (!/betting closed/i.test(res.error || '')) showToast(res.error || 'Bet failed');
      void refreshBalance();
    }
  }, [autoOns, autoVals, balance, refreshBalance, showToast, stakes]);

  const cashOutRef = useRef(cashOut);
  useEffect(() => {
    cashOutRef.current = cashOut;
  }, [cashOut]);

  // ─── frame loop: multiplier, rocket, curve, countdown ────────
  useEffect(() => {
    let raf = 0;
    let frozen: { t: number; m: number } | null = null;
    let frozenFor: string | null = null;

    const draw = () => {
      raf = requestAnimationFrame(draw);
      const r = roundRef.current;
      const stage = stageRef.current;
      const canvas = canvasRef.current;
      if (!r || !stage || !canvas) return;
      const ph = phaseOf(r);
      const now = clockRef.current.serverNow();
      const launch = r.betting_ends_at ? Date.parse(r.betting_ends_at) : NaN;

      // Canvas size follows the stage (crisp on hi-dpi).
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const W = stage.clientWidth;
      const H = stage.clientHeight;
      if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
        canvas.width = Math.round(W * dpr);
        canvas.height = Math.round(H * dpr);
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      // During flying the curve starts bottom-left, out of the pad:
      // the rocket re-enters from there after launch.
      const x0 = W * 0.12;
      const y0 = H * 0.92;
      const gw = W * 0.72;
      const gh = H * 0.62;
      // Pad centre on the moon horizon (visible only during betting).
      // padY is where the rocket bottom sits.
      const padX = W * 0.5;
      const padY = H * 0.80;

      let t = 0;
      let m = 1;
      if (ph === 'flying' && Number.isFinite(launch)) {
        t = Math.max(0, (now - launch) / 1000);
        m = Math.min(multAt(now - launch), MAX_MULT);
        frozen = null;
      } else if (ph === 'crashed') {
        const point = Number(r.winner_result) || 1;
        if (frozenFor !== r.id || !frozen) {
          frozen = { t: Math.log(point) / GROWTH, m: point };
          frozenFor = r.id;
        }
        t = frozen.t;
        m = frozen.m;
      }

      const xMax = Math.max(8, t * 1.15);
      const yMax = Math.max(1.6, m * 1.2);
      const px = (tt: number) => x0 + (tt / xMax) * gw;
      const py = (mm: number) => y0 - ((mm - 1) / (yMax - 1)) * gh;

      // Stars drift down while climbing.
      if (starsRef.current) {
        const drift = ph === 'flying' ? (t * 22) % 100 : ph === 'crashed' ? (t * 22) % 100 : 0;
        starsRef.current.style.setProperty('--drift', `${drift}%`);
      }

      // Multiplier scale on the right edge, every phase.
      ctx.fillStyle = 'rgba(200,225,255,0.6)';
      ctx.font = '600 12px system-ui, sans-serif';
      ctx.textAlign = 'right';
      for (let k = 1; k <= 5; k++) {
        const mm = 1 + ((yMax - 1) * k) / 5;
        ctx.fillText(`${mm.toFixed(1)}x`, W - 10, py(mm) + 4);
      }

      if (stage.dataset.phase !== ph) stage.dataset.phase = ph;
      if (readoutRef.current && readoutRef.current.dataset.phase !== ph) {
        readoutRef.current.dataset.phase = ph;
      }

      if (ph === 'betting') {
        const left = Number.isFinite(launch) ? Math.max(0, launch - now) : 0;
        if (multRef.current) {
          multRef.current.textContent = `${Math.ceil(left / 1000)}s`;
          multRef.current.dataset.state = 'count';
        }
        if (subRef.current) subRef.current.textContent = 'count down';
        if (rocketRef.current) {
          rocketRef.current.dataset.state = 'idle';
          // Rocket sits on the moon horizon.
          rocketRef.current.style.opacity = '1';
          rocketRef.current.style.transform = `translate(${padX - 52}px, ${padY - 138}px)`;
        }
        if (burstRef.current) burstRef.current.dataset.on = '0';
        return;
      }

      // ─── launch dash (first 0.6s of flying) ─────────────
      // The rocket shoots straight up from the pad, exits the top,
      // then re-enters at the bottom-left and follows the flight curve.
      const LAUNCH_SEC = 0.6;
      if (ph === 'flying' && t < LAUNCH_SEC) {
        const k = t / LAUNCH_SEC; // 0 → 1
        // ease-in: cheap but reads as acceleration.
        const eased = k * k;
        const rx = padX;
        const ry = padY - 70 - eased * (padY + 200); // past top of stage
        if (rocketRef.current) {
          rocketRef.current.dataset.state = 'fly';
          rocketRef.current.style.opacity = String(Math.max(0, 1 - k * 1.2));
          rocketRef.current.style.transform = `translate(${rx - 52}px, ${ry - 74}px) rotate(${-ART_TILT_DEG}deg)`;
        }
        if (burstRef.current) burstRef.current.dataset.on = '0';
        return;
      }

      // Flight path: dashed trail from the pad to the rocket.
      const steps = 64;
      ctx.beginPath();
      ctx.moveTo(px(0), py(1));
      for (let i = 1; i <= steps; i++) {
        const tt = (t * i) / steps;
        ctx.lineTo(px(tt), py(Math.min(Math.exp(GROWTH * tt), m)));
      }
      const tipX = px(t);
      const tipY = py(m);
      ctx.setLineDash([12, 9]);
      ctx.lineWidth = 3.5;
      ctx.lineCap = 'round';
      ctx.strokeStyle = ph === 'crashed' ? '#ff6a5d' : '#ffc93c';
      ctx.stroke();
      ctx.setLineDash([]);

      // Rocket at the tip, nose along the curve.
      const tt2 = Math.max(0, t - 0.25);
      const dx = tipX - px(tt2);
      const dy = tipY - py(Math.min(Math.exp(GROWTH * tt2), m));
      const heading = (Math.atan2(dx, -dy) * 180) / Math.PI; // 0 = up, 90 = right
      if (rocketRef.current) {
        rocketRef.current.dataset.state = ph === 'crashed' ? 'gone' : 'fly';
        rocketRef.current.style.opacity = '1';
        rocketRef.current.style.transform = `translate(${tipX - 52}px, ${tipY - 74}px) rotate(${heading - ART_TILT_DEG}deg)`;
      }
      if (burstRef.current) {
        const on = ph === 'crashed' ? '1' : '0';
        if (on === '1' && burstRef.current.dataset.on !== '1') {
          const img = blastImgRef.current;
          const blob = blastBlobRef.current;
          if (img && blob) {
            if (blastUrlRef.current) URL.revokeObjectURL(blastUrlRef.current);
            blastUrlRef.current = URL.createObjectURL(blob);
            img.src = blastUrlRef.current;
          }
        }
        burstRef.current.dataset.on = on;
        burstRef.current.style.transform = `translate(${tipX}px, ${tipY}px)`;
      }

      if (multRef.current) {
        multRef.current.textContent = fmtMult(m);
        multRef.current.dataset.state = ph === 'crashed' ? 'crash' : 'fly';
      }
      if (subRef.current) subRef.current.textContent = ph === 'crashed' ? 'Crashed' : 'Flight height';

      // Live cash-out value + auto cash-out, per slot.
      if (ph === 'flying') {
        for (let slot = 0 as 0 | 1; slot < 2; slot = (slot + 1) as 0 | 1) {
          const my = minesRef.current[slot];
          if (my && my.roundId === r.id && !my.cashed && !my.lost) {
            const el = cashTextRefs.current[slot];
            if (el) el.textContent = fmtCoins(my.staked * m);
            if (my.auto != null && m >= my.auto && !cashingRefs.current[slot]) {
              void cashOutRef.current(slot);
            }
          }
        }
      }
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  const openRecords = () => {
    setRecordsOpen(true);
    setRecords(null);
    if (!getStoredApiKey()) {
      setRecords([]);
      return;
    }
    void fetchGameHistory(SLUG, 40).then((res) => setRecords(res.ok ? res.data.rows : []));
  };
  const handleAdd = () => {
    void import('@/lib/flutter-bridge').then(({ openWallet }) => openWallet());
  };

  const handleBack = () => {
    void import('@/lib/flutter-bridge').then(({ closeGame }) => closeGame());
  };

  const canBet = phase === 'betting' && !busy;
  const slotMy = (slot: 0 | 1): MyRound | null => {
    const m = mines[slot];
    return m && round && m.roundId === round.id ? m : null;
  };
  const slotMainKind = (slot: 0 | 1): 'cash' | 'bet' | 'won' | 'wait' => {
    const my = slotMy(slot);
    if (phase === 'flying' && my && !my.cashed && !my.lost) return 'cash';
    if (phase === 'betting') return 'bet';
    if (my?.cashed) return 'won';
    return 'wait';
  };
  // Use slot 0 for the big crashed/won badge over the stage.
  const myHere = slotMy(0);
  const stepAuto = (slot: 0 | 1, dir: 1 | -1) =>
    setAutoVals((vs) => {
      const v = vs[slot];
      const step = v < 3 ? 0.1 : v < 10 ? 0.5 : 1;
      const next = Math.min(MAX_MULT, Math.max(1.1, Math.round((v + dir * step) * 100) / 100));
      const copy: [number, number] = [vs[0], vs[1]];
      copy[slot] = next;
      return copy;
    });
  return (
    <main className={styles.root}>
      <GameSplash
        name="Rocket Rush"
        src="/rocket-rush/splash.webp"
        placeholder="/rocket-rush/splash-tiny.webp"
        background="#0f1d33"
        progress={progress}
        visible={splash}
        cover
      />

      <header className={styles.top}>
        <div className={styles.topLeft}>
          <button type="button" className={styles.backBtn} onClick={handleBack} aria-label="Back">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/rocket-rush/back.webp" alt="" draggable={false} />
            <span>ROCKET</span>
          </button>
          <span className={`${styles.net} ${online ? '' : styles.netOff}`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/rocket-rush/wifi.webp" alt="" className={styles.wifi} draggable={false} />
            {!online ? 'reconnecting' : ping != null ? `${ping}ms` : '…'}
          </span>
        </div>
        <div className={styles.wallet}>
          <div className={styles.balance}>
            <span className={styles.balanceNum}>{fmtCoins(balance)}</span>
            <button type="button" className={styles.addBtn} onClick={handleAdd} aria-label="Add coins">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/rocket-rush/add_btn.webp" alt="" draggable={false} />
            </button>
          </div>
          <span className={styles.roundNo}>
            round: {round ? (round.number ?? round.id.slice(0, 6).toUpperCase()) : '—'}
          </span>
        </div>
        <button type="button" className={styles.iconBtn} onClick={openRecords} aria-label="My bets">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/rocket-rush/notes.webp" alt="" draggable={false} />
        </button>
        <button
          type="button"
          className={styles.iconBtn}
          onClick={() => setHelpOpen(true)}
          aria-label="How to play"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/rocket-rush/help.webp" alt="" draggable={false} />
        </button>
      </header>

      <section className={styles.stage} ref={stageRef}>
        <div className={styles.stars} ref={starsRef} aria-hidden>
          {STARS.map((s) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={s.id}
              src={s.dot ? '/rocket-rush/star_dot.webp' : '/rocket-rush/star.webp'}
              alt=""
              className={styles.star}
              style={{
                left: `${s.left}%`,
                top: `${s.top}%`,
                width: s.size,
                height: s.size,
                animationDelay: `${s.twinkle}s`,
              }}
              draggable={false}
            />
          ))}
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/rocket-rush/moon.webp" alt="" className={styles.moon} draggable={false} />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/rocket-rush/moon_horizon.webp" alt="" className={styles.horizon} draggable={false} />
        <div className={styles.moonWave} aria-hidden />
        <div className={styles.moonWaveRing} aria-hidden />
        <canvas ref={canvasRef} className={styles.canvas} />
        <div ref={burstRef} className={styles.burst} data-on="0" aria-hidden>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img ref={blastImgRef} alt="" className={styles.blastImg} draggable={false} />
        </div>
        <div ref={rocketRef} className={styles.rocket} data-state="idle" aria-hidden>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/rocket-rush/rocket-idle.webp" alt="" className={styles.rocketIdle} draggable={false} />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/rocket-rush/rocket-fly.webp" alt="" className={styles.rocketFly} draggable={false} />
        </div>
        <div className={styles.readout} ref={readoutRef}>
          <div ref={subRef} className={styles.readoutSub}>
            &nbsp;
          </div>
          <div ref={multRef} className={styles.readoutMain} data-state="count">
            &nbsp;
          </div>
          {myHere?.cashed && (
            <div className={styles.cashedTag}>
              Cashed {fmtMult(myHere.cashed.mult)} · +{fmtCoins(myHere.cashed.payout)}
            </div>
          )}
          {myHere?.lost && <div className={styles.lostTag}>Lost {fmtCoins(myHere.staked)}</div>}
        </div>
      </section>

      <div className={styles.soundRow}>
        <button
          type="button"
          className={styles.soundBtn}
          onClick={() => setSoundOn((v) => !v)}
          aria-label={soundOn ? 'Mute' : 'Unmute'}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/rocket-rush/sound_base.webp" alt="" className={styles.soundBase} draggable={false} />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={soundOn ? '/rocket-rush/sound_on.webp' : '/rocket-rush/sound_off.webp'}
            alt=""
            className={styles.soundIcon}
            draggable={false}
          />
        </button>
      </div>

      <div className={styles.historyRow}>
        <span className={styles.historyLabel}>his:</span>
        <div className={styles.history} aria-label="Recent crash points">
          {history.slice(0, 6).map((m, i) => (
            <span key={`${i}-${m}`} className={`${styles.pill} ${pillClass(m)}`}>
              {fmtMult(m)}
              {i === 0 && <span className={styles.newBadge}>new</span>}
            </span>
          ))}
        </div>
        <button type="button" className={styles.allBtn} onClick={() => setAllOpen(true)}>
          <span className={styles.allDot} aria-hidden />
          ALL
        </button>
      </div>

      <div className={`${styles.panelRow} ${twinOn ? styles.panelRow2 : ''}`}>
        {(twinOn ? ([0, 1] as const) : ([0] as const)).map((idx) => {
          const slot = idx as 0 | 1;
          const cans = twinOn ? CHIPS.slice(0, 3) : CHIPS;
          const my = slotMy(slot);
          const kind = slotMainKind(slot);
          const autoOn = autoOns[slot];
          const autoLocked = !!my && phase === 'betting';
          return (
            <section key={slot} className={styles.panel}>
              {slot === 1 && (
                <button
                  type="button"
                  className={styles.twinClose}
                  onClick={() => setTwinOn(false)}
                  aria-label="Close second panel"
                />
              )}
              <div
                className={`${styles.hazard} ${styles[`hazard_${kind}`] ?? ''}`}
                onClick={() => {
                  if (kind === 'cash') void cashOut(slot);
                }}
                role={kind === 'cash' ? 'button' : undefined}
              >
                {kind === 'wait' ? (
                  <>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src="/rocket-rush/blocked.webp" alt="" className={styles.hazardIcon} draggable={false} />
                    <span className={styles.hazardText}>wait for next round</span>
                  </>
                ) : kind === 'cash' ? (
                  <span className={styles.hazardCash}>
                    CASH OUT{' '}
                    <span
                      ref={(el) => {
                        cashTextRefs.current[slot] = el;
                      }}
                    >
                      {fmtCoins(my?.staked ?? 0)}
                    </span>
                  </span>
                ) : kind === 'won' && my?.cashed ? (
                  <span className={styles.hazardWon}>
                    WON {fmtCoins(my.cashed.payout)} @ {fmtMult(my.cashed.mult)}
                  </span>
                ) : (
                  <>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src="/rocket-rush/fuel_icon.webp" alt="" className={styles.hazardIcon} draggable={false} />
                    <span className={styles.hazardAmt}>{fmtCoins(my?.staked ?? 0)}</span>
                  </>
                )}
              </div>

              <div className={styles.chips} role="group" aria-label="Bet amount">
                {cans.map((c) => (
                  <button
                    key={c.value}
                    type="button"
                    className={styles.chip}
                    onClick={() => {
                      setStakes((ss) => {
                        const copy: [number, number] = [ss[0], ss[1]];
                        copy[slot] = c.value;
                        return copy;
                      });
                      void placeBet(slot, c.value);
                    }}
                    disabled={!canBet}
                    aria-label={`Bet ${c.label}`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/rocket-rush/can_${c.label}.webp`} alt="" draggable={false} />
                  </button>
                ))}
                <button
                  type="button"
                  className={styles.autoSpendBtn}
                  onClick={() => void placeBet(slot, stakes[slot])}
                  disabled={!canBet}
                  aria-label="Auto spend"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/rocket-rush/auto_spend.webp" alt="" draggable={false} />
                </button>
              </div>

              <div className={styles.autoRow}>
                <button
                  type="button"
                  className={`${styles.toggle} ${autoOn ? styles.toggleOn : ''}`}
                  onClick={() => {
                    if (autoLocked) return;
                    setAutoOns((os) => {
                      const copy: [boolean, boolean] = [os[0], os[1]];
                      copy[slot] = !os[slot];
                      return copy;
                    });
                  }}
                  aria-pressed={autoOn}
                  disabled={autoLocked}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/rocket-rush/switch_knob.webp" alt="" className={styles.knob} draggable={false} />
                </button>
                <span className={styles.autoLabel}>auto esc</span>
                <div className={`${styles.stepper} ${autoOn ? '' : styles.stepperOff}`}>
                  <button
                    type="button"
                    onClick={() => stepAuto(slot, -1)}
                    disabled={!autoOn || autoLocked}
                  >
                    −
                  </button>
                  <span>{fmtMult(autoVals[slot])}</span>
                  <button
                    type="button"
                    onClick={() => stepAuto(slot, 1)}
                    disabled={!autoOn || autoLocked}
                  >
                    +
                  </button>
                </div>
              </div>
            </section>
          );
        })}
        {!twinOn && (
          <button
            type="button"
            className={styles.sidePlus}
            onClick={() => setTwinOn(true)}
            aria-label="Add second bet panel"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/rocket-rush/side_base.webp" alt="" className={styles.sideBase} draggable={false} />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/rocket-rush/side_add.webp" alt="" className={styles.sideAddIcon} draggable={false} />
          </button>
        )}
      </div>

      {toast && <div className={styles.toast}>{toast}</div>}

      {recordsOpen && (
        <div className={styles.sheetBack} onClick={() => setRecordsOpen(false)}>
          <div className={styles.recordSheet} onClick={(e) => e.stopPropagation()}>
            <div className={styles.recordTop}>
              <span className={styles.grabber} aria-hidden />
              <button
                type="button"
                className={styles.closeX}
                onClick={() => setRecordsOpen(false)}
                aria-label="Close"
              />
              <h2>BET RECORD</h2>
            </div>
            <div className={styles.recordBody}>
              {records == null ? (
                <div className={styles.noData}>loading…</div>
              ) : records.length === 0 ? (
                <div className={styles.noData}>no data</div>
              ) : (
                <div className={styles.records}>
                  <div className={`${styles.recRow} ${styles.recHead}`}>
                    <span>Time</span>
                    <span>Bet</span>
                    <span>Crash</span>
                    <span>Won</span>
                  </div>
                  {records.map((r) => {
                    const staked = r.bets.reduce((a, b) => a + b.amount, 0);
                    const crash = Number(r.winnerId);
                    return (
                      <div key={r.roundId} className={styles.recRow}>
                        <span>
                          {new Date(r.playedAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                        <span>{fmtCoins(staked)}</span>
                        <span>{Number.isFinite(crash) ? fmtMult(crash) : '—'}</span>
                        <span className={r.resultAmount > 0 ? styles.recWin : styles.recLose}>
                          {r.resultAmount > 0 ? `+${fmtCoins(r.resultAmount)}` : '0'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {allOpen && (
        <div className={styles.sheetBack} onClick={() => setAllOpen(false)}>
          <div className={styles.sheet} onClick={(e) => e.stopPropagation()}>
            <h2>Last {history.length} rounds</h2>
            <div className={styles.allGrid}>
              {history.map((m, i) => (
                <span key={`${i}-${m}`} className={`${styles.pill} ${pillClass(m)}`}>
                  {fmtMult(m)}
                </span>
              ))}
            </div>
            <button type="button" className={styles.sheetClose} onClick={() => setAllOpen(false)}>
              Close
            </button>
          </div>
        </div>
      )}

      {helpOpen && (
        <div className={styles.modalBack} onClick={() => setHelpOpen(false)}>
          <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHead}>
              <h2>How to play</h2>
              <button
                type="button"
                className={styles.closeX}
                onClick={() => setHelpOpen(false)}
                aria-label="Close"
              />
            </div>
            <ol className={styles.modalBody}>
              <li>Pick a fuel can and tap BET during the countdown. You can add more before launch.</li>
              <li>At launch the multiplier starts at 1.00x and keeps climbing.</li>
              <li>Tap CASH OUT before the rocket explodes to win your bet × the multiplier shown.</li>
              <li>If the rocket explodes first, the bet is lost.</li>
              <li>
                Auto cash out (1.10x – {MAX_MULT}x) pays you at your chosen multiplier if the rocket
                reaches it, even if you close the game.
              </li>
              <li>The rocket explodes somewhere between 1.00x and {MAX_MULT}x.</li>
              <li>
                The explosion point is drawn by the server at launch, is the same for every player, and
                does not depend on anyone&apos;s bets.
              </li>
              <li>
                On a slow network your tap can reach the server late. The server&apos;s time decides
                whether a cash out made it.
              </li>
            </ol>
          </div>
        </div>
      )}
    </main>
  );
}
