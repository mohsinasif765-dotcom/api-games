'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import styles from './crash.module.css';
import { CrashSplash } from './CrashSplash';
import { bootstrapPlayerSession } from '@/lib/bootstrapPlayerSession';
import { ClockSync } from '@/lib/clockSync';
import {
  crashCashOut,
  fetchGameRound,
  fetchJackpot,
  fetchMe,
  fetchRecentResults,
  fetchRoundBets,
  getStoredApiKey,
  placeGameBet,
  type RoundBetRow,
} from '@/lib/game-api-client';
import {
  getGameSocket,
  joinGameRoom,
  leaveGameRoom,
  type GameLiveSnapshot,
} from '@/lib/gameGateway';
import {
  X_TICKS,
  Y_TICKS,
  chartGeom,
  drawAxes,
  drawCurve,
  drawFlame,
  explode,
  fmtStepLabel,
  stepParticles,
  xOf,
  xStepFor,
  yOf,
  yStepFor,
  type Particle,
} from './chart';
import {
  LuckyWinnerPopup,
  PlayersPopup,
  TabPanel,
  TrendPopup,
  chipTone,
  type CrashPopup,
  type PanelTab,
} from './CrashPopups';
import { loadMuted, setMuted as storeMuted, sfx } from './sfx';

const SLUG = 'crash';
/** The one bet option of game_configs.crash (meta.options). */
const OPTION = 'crash';
const GAME_NAME = 'Crash';
/** Investment amounts, each a fuel can (public/crash/Fuel_<label>.webp). */
const CHIPS = [
  { value: 1000, label: '1K', img: '/crash/Fuel_1K.webp', off: '/crash/Fuel_1K_Empty.webp' },
  { value: 5000, label: '5K', img: '/crash/Fuel_5K.webp', off: '/crash/Fuel_5K_Empty.webp' },
  { value: 10000, label: '10K', img: '/crash/Fuel_10K.webp', off: '/crash/Fuel_10K_Empty.webp' },
  { value: 100000, label: '100K', img: '/crash/Fuel_100K.webp', off: '/crash/Fuel_100K_Empty.webp' },
] as const;
const HISTORY_MAX = 20;
/** Multiplier chips that fit in the strip (reference: nine). */
const STRIP = 9;
/** Red_Rocket.webp: the nose points this many degrees above horizontal… */
const ART_DEG = 24;
/** …and the nozzle sits here (fraction of the art's width / height). */
const NOZZLE = { x: 0.245, y: 0.59 };
const ROCKET_W_U = 130;
const ROCKET_RATIO = 320 / 512;

/** Auto Take steps: 1.1–2 by 0.1, 2.5–10 by 0.5, 15–100 by 5. */
const AUTO_LADDER = (() => {
  const a: number[] = [];
  for (let i = 11; i <= 20; i++) a.push(i / 10);
  for (let v = 2.5; v <= 10; v += 0.5) a.push(v);
  for (let v = 15; v <= 100; v += 5) a.push(v);
  return a;
})();
function stepAuto(v: number, dir: 1 | -1) {
  let i = AUTO_LADDER.findIndex((x) => x >= v - 1e-9);
  if (i < 0) i = AUTO_LADDER.length - 1;
  return AUTO_LADDER[Math.min(AUTO_LADDER.length - 1, Math.max(0, i + dir))];
}

type Meta = {
  growth: number;
  bettingSeconds: number;
  maxMult: number;
  minMult: number;
  pct: number;
};
const DEFAULT_META: Meta = { growth: 0.08, bettingSeconds: 10, maxMult: 100, minMult: 10, pct: 1 };
function readMeta(raw: unknown): Meta {
  const m = (raw ?? {}) as Record<string, unknown>;
  const jp = (m.jackpot ?? {}) as Record<string, unknown>;
  const num = (v: unknown, d: number) => (Number(v) > 0 ? Number(v) : d);
  return {
    growth: num(m.growth, DEFAULT_META.growth),
    bettingSeconds: num(m.betting_seconds, DEFAULT_META.bettingSeconds),
    maxMult: num(m.max_multiplier, DEFAULT_META.maxMult),
    minMult: num(jp.min_mult, DEFAULT_META.minMult),
    pct: num(jp.pct, DEFAULT_META.pct),
  };
}

type Round = {
  id: string;
  number: number | null;
  status: string;
  betting_ends_at: string | null;
  spinning_ends_at: string | null;
  winner_result: string | null;
};
type Phase = 'loading' | 'betting' | 'flying' | 'crashed';
type Mine = {
  roundId: string;
  staked: number;
  /** Auto Take target, fixed by the first investment of the round. */
  auto: number | null;
  cashed: { mult: number; payout: number } | null;
  lost: boolean;
};
type RoundBets = { roundId: string; players: number; cashed: number; rows: RoundBetRow[] };
type Taker = { id: number; name: string; mult: number };

const fmt = (n: number) => Math.floor(n).toLocaleString('en-US');
const floor2 = (m: number) => Math.floor(m * 100) / 100;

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

export default function CrashPage() {
  const [splash, setSplash] = useState(true);
  const [progress, setProgress] = useState(5);
  const [round, setRound] = useState<Round | null>(null);
  const [meta, setMeta] = useState<Meta>(DEFAULT_META);
  const [balance, setBalance] = useState(0);
  const [history, setHistory] = useState<number[]>([]);
  const [jackpotPool, setJackpotPool] = useState<number | null>(null);
  const [roundBets, setRoundBets] = useState<RoundBets | null>(null);
  const [mine, setMine] = useState<Mine | null>(null);
  const [chipIdx, setChipIdx] = useState(0);
  const [autoOn, setAutoOn] = useState(false);
  const [autoVal, setAutoVal] = useState(1.1);
  const [muted, setMutedState] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [popup, setPopup] = useState<CrashPopup | null>(null);
  const [jackpotWin, setJackpotWin] = useState<number | null>(null);
  const [takers, setTakers] = useState<Taker[]>([]);

  const clockRef = useRef(new ClockSync());
  const roundRef = useRef<Round | null>(null);
  const mineRef = useRef<Mine | null>(null);
  const metaRef = useRef<Meta>(DEFAULT_META);
  const cashingRef = useRef(false);
  const crashSeenRef = useRef<string | null>(null);
  const celebratedRef = useRef<Set<string> | null>(null);
  const takersSeenRef = useRef<{ roundId: string; names: Set<string> }>({ roundId: '', names: new Set() });
  const takerIdRef = useRef(0);
  const toastTimer = useRef<number | null>(null);
  const historyTimer = useRef<number | null>(null);

  const chartRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rocketRef = useRef<HTMLImageElement | null>(null);
  const boomRef = useRef<HTMLImageElement | null>(null);
  const multRef = useRef<HTMLDivElement | null>(null);
  const countRef = useRef<HTMLSpanElement | null>(null);
  const progFillRef = useRef<HTMLDivElement | null>(null);
  const takeAmtRef = useRef<HTMLSpanElement | null>(null);
  const yLabRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const xLabRefs = useRef<Array<HTMLSpanElement | null>>([]);

  useEffect(() => {
    roundRef.current = round;
  }, [round]);
  useEffect(() => {
    mineRef.current = mine;
  }, [mine]);
  useEffect(() => {
    metaRef.current = meta;
  }, [meta]);

  const phase = phaseOf(round);
  const myRound = mine && round && mine.roundId === round.id ? mine : null;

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

  /** Pool + "did I just win a share?" (shares of the last 15 min come back). */
  const syncJackpot = useCallback(async () => {
    if (!getStoredApiKey()) return;
    const res = await fetchJackpot(SLUG);
    if (!res.ok || !res.data.enabled) return;
    setJackpotPool(res.data.pool);
    const seen = celebratedRef.current;
    if (!seen) {
      // First load: shares from before the page opened are old news.
      celebratedRef.current = new Set(res.data.mine.map((m) => m.round_id));
      return;
    }
    const fresh = res.data.mine.filter((m) => !seen.has(m.round_id));
    if (fresh.length === 0) return;
    for (const m of fresh) seen.add(m.round_id);
    const total = fresh.reduce((s, m) => s + m.amount, 0);
    setJackpotWin(total);
    sfx.jackpot();
    window.setTimeout(() => setJackpotWin(null), 4200);
    void refreshBalance();
  }, [refreshBalance]);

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
        cashingRef.current = false;
        setRoundBets(null);
        if (next.status === 'betting') {
          syncHistory(1200);
          void refreshBalance();
          // The previous round has just settled: pool and jackpot shares.
          window.setTimeout(() => void syncJackpot(), 600);
        }
      }

      if (next.winner_result && crashSeenRef.current !== next.id) {
        crashSeenRef.current = next.id;
        const point = Number(next.winner_result);
        if (Number.isFinite(point)) setHistory((h) => [point, ...h].slice(0, HISTORY_MAX));
        const my = mineRef.current;
        if (my && my.roundId === next.id && !my.cashed && !my.lost) {
          const won = my.auto != null && my.auto <= point;
          const settled: Mine = won
            ? { ...my, cashed: { mult: my.auto!, payout: Math.floor(my.staked * my.auto!) } }
            : { ...my, lost: true };
          mineRef.current = settled;
          setMine(settled);
          // Payouts land when the crash pause ends.
          window.setTimeout(() => void refreshBalance(), 5500);
        }
      }
      roundRef.current = next;
      setRound(next);
    },
    [refreshBalance, syncHistory, syncJackpot],
  );

  // ─── boot ────────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    const creep = window.setInterval(() => setProgress((p) => Math.min(90, p + 7)), 180);
    (async () => {
      const s = await bootstrapPlayerSession(SLUG);
      if (cancelled) return;
      setMutedState(loadMuted());
      if (s.serverNow && s.serverNowSentAt && s.serverNowReceivedAt) {
        clockRef.current.sample(s.serverNowSentAt, s.serverNowReceivedAt, s.serverNow);
      }
      const m = readMeta(s.gameMeta);
      metaRef.current = m;
      setMeta(m);
      setBalance(s.balance);
      if (s.recentResults.length) {
        setHistory(
          [...s.recentResults].reverse().map(Number).filter(Number.isFinite).slice(0, HISTORY_MAX),
        );
      }
      const r = toRound(s.round);
      if (r?.winner_result) crashSeenRef.current = r.id; // already in recent results
      applyRound(r);
      void syncJackpot();
      if (!s.apiKey) showToast('Open the game from the app to play');
      window.clearInterval(creep);
      setProgress(100);
      window.setTimeout(() => setSplash(false), 350);
    })();
    return () => {
      cancelled = true;
      window.clearInterval(creep);
    };
  }, [applyRound, showToast, syncJackpot]);

  // ─── realtime: socket push + HTTP poll safety net ────────────
  useEffect(() => {
    if (!getStoredApiKey() && splash) return;
    const socket = getGameSocket();
    const onConnect = async () => {
      await joinGameRoom(socket, SLUG);
    };
    const onSnap = (snap: GameLiveSnapshot) => {
      if (snap.slug && snap.slug !== SLUG) return;
      clockRef.current.samplePush(snap.server_now as string | undefined);
      applyRound(snapToRound(snap));
    };
    socket.on('connect', onConnect);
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
        clockRef.current.sample(sentAt, Date.now(), res.data.server_now);
        applyRound(toRound(res.data.round));
      }
      const flying = phaseOf(roundRef.current) === 'flying';
      // Flying: poll every second even with a socket, so a missed crash push
      // never leaves the rocket climbing.
      timer = window.setTimeout(
        poll,
        flying ? (socket.connected ? 1000 : 700) : socket.connected ? 3000 : 1500,
      );
    };
    timer = window.setTimeout(poll, 1200);
    return () => {
      stopped = true;
      if (timer != null) window.clearTimeout(timer);
      socket.off('connect', onConnect);
      socket.off('game:snapshot', onSnap);
      socket.off('game:event', onSnap);
      leaveGameRoom(socket, SLUG);
    };
  }, [applyRound, splash]);

  // Jackpot pool safety net (it only changes when a round settles).
  useEffect(() => {
    if (splash) return;
    const id = window.setInterval(() => void syncJackpot(), 15000);
    return () => window.clearInterval(id);
  }, [splash, syncJackpot]);

  // ─── who invested / who took out (invest panel, players, take tags) ──
  const roundId = round?.id ?? null;
  useEffect(() => {
    if (splash || !roundId || !getStoredApiKey()) return;
    let stopped = false;
    let timer: number | null = null;
    const load = async () => {
      const res = await fetchRoundBets(SLUG, roundId);
      if (stopped) return;
      if (res.ok) {
        setRoundBets({
          roundId,
          players: res.data.players,
          cashed: res.data.cashed,
          rows: res.data.rows,
        });
        // Other players' take-outs while the rocket flies → small tags.
        const seen = takersSeenRef.current;
        if (seen.roundId !== roundId) takersSeenRef.current = { roundId, names: new Set() };
        const names = takersSeenRef.current.names;
        const fresh: Taker[] = [];
        for (const row of res.data.rows) {
          if (row.cashoutMult == null || row.me || names.has(row.username)) continue;
          names.add(row.username);
          if (phaseOf(roundRef.current) === 'flying') {
            fresh.push({ id: ++takerIdRef.current, name: row.username, mult: row.cashoutMult });
          }
        }
        if (fresh.length) {
          setTakers((t) => [...t, ...fresh].slice(-4));
          const ids = new Set(fresh.map((f) => f.id));
          window.setTimeout(() => setTakers((t) => t.filter((x) => !ids.has(x.id))), 2600);
        }
      }
      timer = window.setTimeout(load, phaseOf(roundRef.current) === 'flying' ? 1500 : 2500);
    };
    timer = window.setTimeout(load, 300);
    return () => {
      stopped = true;
      if (timer != null) window.clearTimeout(timer);
    };
  }, [roundId, splash]);

  // ─── take (cash out every open investment of this round) ─────
  const cashOut = useCallback(async () => {
    const r = roundRef.current;
    const my = mineRef.current;
    if (!r || !my || my.roundId !== r.id || my.cashed || my.lost || cashingRef.current) return;
    if (phaseOf(r) !== 'flying') return;
    cashingRef.current = true;
    const res = await crashCashOut(SLUG, r.id, OPTION);
    if (res.ok) {
      setBalance(res.data.balance);
      const taken = { mult: res.data.multiplier, payout: res.data.payout };
      setMine((cur) => (cur && cur.roundId === r.id ? { ...cur, cashed: taken } : cur));
      sfx.take();
      void import('@/lib/flutter-bridge').then(({ reportGameWin }) =>
        reportGameWin({
          gameSlug: SLUG,
          gameName: GAME_NAME,
          winCoins: res.data.payout,
          multiplier: res.data.multiplier,
          betAmount: my.staked,
        }),
      );
    } else {
      cashingRef.current = false;
      if (res.status !== 409) showToast(res.error || 'Take failed');
    }
  }, [showToast]);
  const cashOutRef = useRef(cashOut);
  useEffect(() => {
    cashOutRef.current = cashOut;
  }, [cashOut]);

  // ─── invest (tap a fuel can) ─────────────────────────────────
  const invest = useCallback(
    async (idx: number) => {
      setChipIdx(idx);
      const amt = CHIPS[idx].value;
      const r = roundRef.current;
      if (!r || phaseOf(r) !== 'betting') {
        showToast('Wait for the next round');
        return;
      }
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
      const existing = mineRef.current?.roundId === r.id ? mineRef.current : null;
      const auto = existing ? existing.auto : autoOn ? autoVal : null;
      setBalance((b) => b - amt);
      sfx.fuel();
      const res = await placeGameBet({
        slug: SLUG,
        option: OPTION,
        amount: amt,
        roundId: r.id,
        autoCashout: auto,
      });
      if (res.ok) {
        setBalance(res.data.balance);
        setMine((cur) => {
          const next: Mine = {
            roundId: r.id,
            staked: (cur?.roundId === r.id ? cur.staked : 0) + amt,
            auto: cur?.roundId === r.id ? cur.auto : auto,
            cashed: null,
            lost: false,
          };
          mineRef.current = next;
          return next;
        });
      } else {
        setBalance((b) => b + amt);
        if (!/betting closed/i.test(res.error || '')) showToast(res.error || 'Invest failed');
        void refreshBalance();
      }
    },
    [autoOn, autoVal, balance, refreshBalance, showToast],
  );

  const autoLocked = !!myRound;
  const toggleAuto = () => {
    if (autoLocked) {
      showToast('Auto Take is set for this round');
      return;
    }
    setAutoOn((v) => !v);
  };
  const nudgeAuto = (dir: 1 | -1) => {
    if (autoLocked) {
      showToast('Auto Take is set for this round');
      return;
    }
    setAutoVal((v) => stepAuto(v, dir));
  };

  // ─── frame loop: chart, rocket, multiplier, countdown, take ──
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let dispY = 0.1;
    let dispX = 1;
    let shownY = -1;
    let shownX = -1;
    let tilt = 0;
    let exploded: string | null = null;
    let flewFor: string | null = null;
    let tickSec = -1;
    let multText = '';
    let countText = '';
    let takeText = '';
    const parts: Particle[] = [];
    let puffAcc = 0;

    const draw = () => {
      raf = requestAnimationFrame(draw);
      const now = performance.now();
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const box = chartRef.current;
      const canvas = canvasRef.current;
      if (!box || !canvas) return;
      const W = box.clientWidth;
      const H = box.clientHeight;
      if (W < 10 || H < 10) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
        canvas.width = Math.round(W * dpr);
        canvas.height = Math.round(H * dpr);
      }
      const c = canvas.getContext('2d');
      if (!c) return;
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, W, H);
      const g = chartGeom(W, H);
      drawAxes(c, g);

      const r = roundRef.current;
      const ph = phaseOf(r);
      const m0 = metaRef.current;
      const serverNow = clockRef.current.serverNow();
      const launch = r?.betting_ends_at ? Date.parse(r.betting_ends_at) : NaN;

      let t = 0;
      let m = 1;
      if (ph === 'flying' && Number.isFinite(launch)) {
        t = Math.max(0, (serverNow - launch) / 1000);
        t = Math.min(t, Math.log(m0.maxMult) / m0.growth);
        m = Math.exp(m0.growth * t);
      } else if (ph === 'crashed' && r) {
        m = Math.max(1, Number(r.winner_result) || 1);
        t = Math.log(m) / m0.growth;
      }

      // Axis scale: nice steps, eased so the zoom-out is smooth.
      const yT = ph === 'flying' || ph === 'crashed' ? yStepFor(m) : 0.1;
      const xT = ph === 'flying' || ph === 'crashed' ? xStepFor(t) : 1;
      const k = 1 - Math.exp(-dt / 0.22);
      dispY += (yT - dispY) * k;
      dispX += (xT - dispX) * k;
      if (Math.abs(yT - dispY) < 1e-4) dispY = yT;
      if (Math.abs(xT - dispX) < 1e-4) dispX = xT;
      if (yT !== shownY) {
        shownY = yT;
        yLabRefs.current.forEach((el, i) => {
          if (el) el.textContent = fmtStepLabel(1 + (i + 1) * yT);
        });
      }
      if (xT !== shownX) {
        shownX = xT;
        xLabRefs.current.forEach((el, i) => {
          if (el) el.textContent = `${(i + 1) * xT}s`;
        });
      }

      const rocket = rocketRef.current;
      const shown = floor2(m);
      if (ph === 'flying' || ph === 'crashed') {
        drawCurve(c, g, m0.growth, t, dispX, dispY, ph === 'crashed');
        const hx = xOf(g, t, dispX);
        const hy = yOf(g, m, dispY);
        // Heading = curve tangent on screen.
        const vx = g.xSp / dispX;
        const vy = -(g.ySp / dispY) * m0.growth * m;
        const dir = Math.atan2(vy, vx);
        const want = dir + (ART_DEG * Math.PI) / 180;
        tilt += (want - tilt) * (1 - Math.exp(-dt / 0.12));

        if (ph === 'flying') {
          flewFor = r?.id ?? null;
          drawFlame(c, hx, hy, tilt - (ART_DEG * Math.PI) / 180, g.u, now / 1000);
          // Smoke puffs from the nozzle.
          puffAcc += dt;
          while (puffAcc > 0.045) {
            puffAcc -= 0.045;
            const back = dir + Math.PI + (Math.random() - 0.5) * 0.5;
            parts.push({
              x: hx,
              y: hy,
              vx: Math.cos(back) * 60 * g.u,
              vy: Math.sin(back) * 60 * g.u,
              life: 0,
              max: 0.7,
              size: (4 + Math.random() * 4) * g.u,
              color: 'rgba(255,190,240,0.35)',
              glow: false,
            });
          }
          if (rocket) {
            const w = ROCKET_W_U * g.u;
            const h = w * ROCKET_RATIO;
            rocket.style.width = `${w}px`;
            rocket.style.transformOrigin = `${NOZZLE.x * w}px ${NOZZLE.y * h}px`;
            rocket.style.transform = `translate(${hx - NOZZLE.x * w}px, ${hy - NOZZLE.y * h}px) rotate(${tilt}rad)`;
            rocket.style.opacity = '1';
          }
        } else {
          if (rocket) rocket.style.opacity = '0';
          // Blow up only if we watched it fly (not when opened mid-pause).
          if (r && exploded !== r.id && flewFor === r.id) {
            exploded = r.id;
            explode(parts, hx, hy, g.u);
            sfx.crash();
            const boom = boomRef.current;
            if (boom) {
              const size = 150 * g.u;
              boom.style.width = `${size}px`;
              boom.style.left = `${hx - size / 2}px`;
              boom.style.top = `${hy - size / 2}px`;
              boom.animate(
                [
                  { transform: 'scale(0.2) rotate(0deg)', opacity: 1 },
                  { transform: 'scale(1.1) rotate(25deg)', opacity: 1, offset: 0.35 },
                  { transform: 'scale(1.3) rotate(40deg)', opacity: 0 },
                ],
                { duration: 900, easing: 'ease-out' },
              );
            }
          }
        }
      } else if (rocket) {
        rocket.style.opacity = '0';
      }
      stepParticles(c, parts, dt);

      // Big multiplier.
      const mt = ph === 'flying' || ph === 'crashed' ? `${shown.toFixed(2)}X` : '';
      if (mt !== multText && multRef.current) {
        multText = mt;
        multRef.current.textContent = mt;
      }

      // Countdown + progress bar + last-seconds tick.
      if (ph === 'betting' && Number.isFinite(launch)) {
        const left = Math.max(0, (launch - serverNow) / 1000);
        const secs = Math.ceil(left);
        const ct = `${secs}s`;
        if (ct !== countText && countRef.current) {
          countText = ct;
          countRef.current.textContent = ct;
        }
        if (progFillRef.current) {
          const frac = Math.min(1, left / Math.max(1, m0.bettingSeconds));
          progFillRef.current.style.transform = `scaleX(${frac})`;
        }
        if (secs !== tickSec) {
          tickSec = secs;
          if (secs > 0 && secs <= 3) sfx.tick();
        }
      }
      if (ph === 'flying' && r && flewFor === r.id && t < 0.25 && tickSec !== -2) {
        tickSec = -2;
        sfx.launch();
      }
      if (ph === 'betting') {
        exploded = null;
        flewFor = null;
      }

      // Take button: live payout, and Auto Take when the target is passed.
      const my = mineRef.current;
      if (ph === 'flying' && r && my && my.roundId === r.id && !my.cashed && !my.lost) {
        const tt = `+${fmt(my.staked * shown)}`;
        if (tt !== takeText && takeAmtRef.current) {
          takeText = tt;
          takeAmtRef.current.textContent = tt;
        }
        if (my.auto != null && shown >= my.auto) void cashOutRef.current();
      } else {
        takeText = '';
      }
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  const onBack = () => {
    void import('@/lib/flutter-bridge').then(({ closeGame }) => closeGame());
  };
  const toggleSound = () => {
    const next = !muted;
    storeMuted(next);
    setMutedState(next);
  };
  const closePopup = useCallback(() => setPopup(null), []);

  const canInvest = phase === 'betting';
  const panelRows = roundBets && round && roundBets.roundId === round.id ? roundBets.rows : [];
  const players = roundBets && round && roundBets.roundId === round.id ? roundBets.players : 0;
  const cashedCount = roundBets && round && roundBets.roundId === round.id ? roundBets.cashed : 0;
  const showTake = phase === 'flying' && !!myRound && !myRound.cashed && !myRound.lost;
  const showResult = (phase === 'flying' || phase === 'crashed') && !!myRound && !showTake;

  return (
    <div className={styles.root}>
      <CrashSplash progress={progress} visible={splash} />
      <div className={styles.frame}>
        {/* ─── header: buttons + jackpot ─── */}
        <header className={styles.top}>
          <button type="button" className={`${styles.btn} ${styles.btnBack}`} aria-label="Back" onClick={onBack} />
          <button
            type="button"
            className={`${styles.btn} ${styles.btnPeople}`}
            aria-label="Players"
            onClick={() => setPopup('players')}
          />
          <button
            type="button"
            className={`${styles.btn} ${styles.btnSound} ${muted ? styles.btnMuted : ''}`}
            aria-label={muted ? 'Sound on' : 'Sound off'}
            onClick={toggleSound}
          />
          <button
            type="button"
            className={`${styles.btn} ${styles.btnStats}`}
            aria-label="My investments"
            onClick={() => setPopup('invest')}
          />
          <button
            type="button"
            className={`${styles.btn} ${styles.btnHelp}`}
            aria-label="Rules"
            onClick={() => setPopup('rule')}
          />
          <button
            type="button"
            className={styles.jackpot}
            aria-label="Jackpot winners"
            onClick={() => setPopup('winners')}
          >
            <span className={styles.jackpotTitle} aria-hidden />
            <span className={styles.jackpotValue}>
              {jackpotPool == null ? '—' : fmt(jackpotPool)}
            </span>
          </button>
          <span className={`${styles.triangle} ${styles.triangleL}`} aria-hidden />
          <span className={`${styles.triangle} ${styles.triangleR}`} aria-hidden />
        </header>

        {/* ─── last crash points ─── */}
        <div className={styles.history} aria-label="Recent results">
          {Array.from({ length: STRIP }, (_, i) => {
            const m = history[i];
            if (m == null) return <span key={i} className={styles.histSlot} />;
            const tone = chipTone(m);
            return (
              <span
                key={i}
                className={`${styles.chip} ${styles.histChip} ${
                  tone === 'gold' ? styles.chipGold : tone === 'blue' ? styles.chipBlue : styles.chipGreen
                }`}
                style={{ left: `calc(${28 + i * 85.8} * var(--u))` }}
              >
                {m.toFixed(2)}X
              </span>
            );
          })}
          <button
            type="button"
            className={styles.trendBtn}
            aria-label="Trend"
            onClick={() => setPopup('trend')}
          />
        </div>

        {/* ─── flight chart ─── */}
        <div className={`${styles.chart} ${styles[`ph_${phase}`]}`} ref={chartRef}>
          <canvas className={styles.canvas} ref={canvasRef} aria-hidden />
          {Array.from({ length: Y_TICKS }, (_, i) => (
            <span
              key={`y${i}`}
              className={styles.yLab}
              style={{ ['--i' as string]: i + 1 }}
              ref={(el) => {
                yLabRefs.current[i] = el;
              }}
            >
              {fmtStepLabel(1 + (i + 1) * 0.1)}
            </span>
          ))}
          {Array.from({ length: X_TICKS }, (_, i) => (
            <span
              key={`x${i}`}
              className={styles.xLab}
              style={{ left: `calc(${80 + (i + 1) * 69.3} * var(--u))` }}
              ref={(el) => {
                xLabRefs.current[i] = el;
              }}
            >
              {i + 1}s
            </span>
          ))}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className={styles.rocket} src="/crash/Red_Rocket.webp" alt="" ref={rocketRef} draggable={false} />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className={styles.boom} src="/crash/pop/Explosion.webp" alt="" ref={boomRef} draggable={false} />
          <div className={styles.mult} ref={multRef} aria-live="off" />
          {phase === 'crashed' && <div className={styles.crashedTag}>Crashed</div>}

          <div className={styles.takers} aria-hidden>
            {takers.map((tk) => (
              <span key={tk.id} className={styles.taker}>
                <b dir="auto">{tk.name}</b> {tk.mult.toFixed(2)}X
              </span>
            ))}
          </div>

          {/* Betting: launch pad, countdown, investors. */}
          <div className={styles.stage}>
            <div className={styles.pad}>
              <span className={styles.rocketTile} aria-hidden />
              <span className={styles.startsIn}>Starts in</span>
              <span className={styles.progTrack} aria-hidden>
                <span className={styles.progFill} ref={progFillRef} />
              </span>
              <span className={styles.guide} aria-hidden />
              <span className={styles.timer}>
                <span ref={countRef}>{meta.bettingSeconds}s</span>
              </span>
            </div>
            <div className={styles.invest}>
              <div className={styles.investTitle}>
                {myRound ? `Invested ${fmt(myRound.staked)}` : 'Please Invest'}
              </div>
              <ul className={styles.investList}>
                {panelRows.slice(0, 5).map((r, i) => (
                  <li key={i} className={`${styles.investRow} ${r.me ? styles.investMe : ''}`}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={r.avatarUrl || '/dragon-vs-tiger/Avatar.webp'}
                      alt=""
                      className={styles.investAvatar}
                      onError={(e) => {
                        e.currentTarget.src = '/dragon-vs-tiger/Avatar.webp';
                      }}
                    />
                    <span className={styles.investName} dir="auto">
                      {r.username}
                    </span>
                    <span className={styles.investAmt}>{fmt(r.amount)}</span>
                    <span className={styles.investTook}>
                      {r.cashoutMult != null ? `${r.cashoutMult.toFixed(2)}X` : ''}
                    </span>
                  </li>
                ))}
              </ul>
              <div className={styles.investCount}>
                {cashedCount}/{players}
              </div>
            </div>
            <div className={styles.notice}>
              More than {meta.minMult}X will share the Jackpot
            </div>
          </div>
        </div>

        {/* ─── footer: balance, fuel cans, auto take ─── */}
        <footer className={styles.footer}>
          <div className={styles.balance} aria-label="Balance">
            <span className={styles.bean} aria-hidden />
            <span className={styles.balanceText}>{fmt(balance)}</span>
          </div>

          <span className={styles.tray} aria-hidden />
          {canInvest && (
            <span
              className={styles.glow}
              style={{ left: `calc(${248 + chipIdx * 97.7 - 21} * var(--u))` }}
              aria-hidden
            />
          )}
          {CHIPS.map((ch, i) => (
            <button
              key={ch.label}
              type="button"
              className={`${styles.can} ${canInvest ? '' : styles.canOff}`}
              style={{
                left: `calc(${248 + i * 97.7} * var(--u))`,
                backgroundImage: `url('${canInvest ? ch.img : ch.off}')`,
              }}
              aria-label={`Invest ${ch.label}`}
              onClick={() => void invest(i)}
            />
          ))}

          {showTake && (
            <button type="button" className={styles.take} onClick={() => void cashOut()}>
              <span className={styles.takeLabel}>TAKE</span>
              <span className={styles.takeAmt} ref={takeAmtRef} />
            </button>
          )}
          {showResult && myRound && (
            <div className={`${styles.result} ${myRound.cashed ? styles.resultWin : styles.resultLost}`}>
              <span className={styles.resultArt} aria-hidden />
              {myRound.cashed ? (
                <span className={styles.resultText}>
                  <span>Take {myRound.cashed.mult.toFixed(2)}X</span>
                  <b>+{fmt(myRound.cashed.payout)}</b>
                </span>
              ) : (
                <span className={styles.resultText}>
                  <span>Crashed at {Number(round?.winner_result ?? 0).toFixed(2)}X</span>
                  <b>-{fmt(myRound.staked)}</b>
                </span>
              )}
            </div>
          )}

          <button
            type="button"
            className={`${styles.check} ${autoOn ? styles.checkOn : ''} ${autoLocked ? styles.locked : ''}`}
            aria-label="Auto Take"
            aria-pressed={autoOn}
            onClick={toggleAuto}
          />
          <span className={styles.autoText} onClick={toggleAuto}>
            Auto Take
          </span>
          <div className={`${styles.stepper} ${autoLocked ? styles.locked : ''} ${autoOn ? '' : styles.stepperOff}`}>
            <button type="button" className={styles.stepMinus} aria-label="Lower" onClick={() => nudgeAuto(-1)} />
            <span className={styles.stepValue}>{autoVal.toFixed(2)}X</span>
            <button type="button" className={styles.stepPlus} aria-label="Higher" onClick={() => nudgeAuto(1)} />
          </div>
        </footer>
      </div>

      {toast && <div className={styles.toast}>{toast}</div>}
      {jackpotWin != null && (
        <div className={styles.jackpotWin} role="status">
          <span className={styles.jackpotWinTitle} aria-hidden />
          <b>+{fmt(jackpotWin)}</b>
          <span>Your share of the jackpot</span>
        </div>
      )}

      {(popup === 'settings' || popup === 'invest' || popup === 'rule') && (
        <TabPanel
          tab={popup}
          onTab={(t: PanelTab) => setPopup(t)}
          onClose={closePopup}
          slug={SLUG}
          minMult={meta.minMult}
          pct={meta.pct}
          maxMult={meta.maxMult}
          muted={muted}
          onToggleSound={toggleSound}
        />
      )}
      {popup === 'winners' && <LuckyWinnerPopup onClose={closePopup} slug={SLUG} />}
      {popup === 'trend' && <TrendPopup onClose={closePopup} history={history} />}
      {popup === 'players' && (
        <PlayersPopup
          onClose={closePopup}
          rows={panelRows}
          players={players}
          cashed={cashedCount}
        />
      )}
    </div>
  );
}
