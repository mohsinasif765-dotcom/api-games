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
  chartGeom,
  drawAxes,
  drawCurve,
  drawFlame,
  explode,
  stepParticles,
  xOf,
  xRangeFor,
  yOf,
  yRangeFor,
  type Particle,
} from './chart';
import {
  LuckyWinnerPopup,
  PlayersPopup,
  RoundWinnersPopup,
  TabPanel,
  TrendRoad,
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
/** Crash points kept (newest first): 9 in the strip, the rest for the trend road. */
const HISTORY_MAX = 100;
/** Multiplier chips that fit in the strip (reference: nine). */
const STRIP = 9;
/** Red_Rocket.webp: the nose points this many degrees above horizontal… */
const ART_DEG = 24;
/** …and the nozzle sits here (fraction of the art's width / height). */
const NOZZLE = { x: 0.245, y: 0.59 };
const ROCKET_W_U = 250;
/** Rocket body centre (fraction of the art), where the explosion goes. */
const BODY = { x: 0.55, y: 0.42 };
/** Heading kept between these angles above horizontal (degrees). */
const MIN_DEG = 18;
const MAX_DEG = 45;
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
  const [roundWin, setRoundWin] = useState<{ roundId: string; rows: RoundBetRow[] } | null>(null);
  /** The newest result chip stays hidden until the spark lands on it. */
  const [sparkWait, setSparkWait] = useState(false);
  const [trendOpen, setTrendOpen] = useState(false);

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
  const historyRef = useRef<HTMLDivElement | null>(null);
  /** Blast spot of the last crash we watched (chart px) and its round. */
  const blastAtRef = useRef<{ roundId: string; x: number; y: number } | null>(null);
  const sparkLayerRef = useRef<HTMLDivElement | null>(null);
  /** Round whose result chip waits for the spark to land. */
  const sparkForRef = useRef<string | null>(null);
  const blastBlobRef = useRef<Blob | null>(null);
  const blastUrlRef = useRef<string | null>(null);
  const multRef = useRef<HTMLElement | null>(null);
  const countRef = useRef<HTMLSpanElement | null>(null);
  const progFillRef = useRef<HTMLDivElement | null>(null);
  const takeAmtRef = useRef<HTMLSpanElement | null>(null);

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
      const res = await fetchRecentResults(SLUG, HISTORY_MAX);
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
    setPopup((p) => (p === 'round' ? null : p));
    setJackpotWin(total);
    sfx.jackpot();
    window.setTimeout(() => setJackpotWin(null), 4200);
    void refreshBalance();
  }, [refreshBalance]);

  /**
   * After the round's winners popup: a spark flies from the blast spot up to
   * the newest chip in the history strip, which pops in when it lands.
   * Runs once per crash; any caller after the first is a no-op.
   */
  const launchSpark = useCallback(() => {
    const rid = sparkForRef.current;
    if (!rid) return;
    sparkForRef.current = null;
    const from = blastAtRef.current;
    const chart = chartRef.current;
    const layer = sparkLayerRef.current;
    const chip = historyRef.current?.querySelector<HTMLElement>('[data-slot="0"]');
    if (!from || from.roundId !== rid || !chart || !layer || !chip) {
      setSparkWait(false);
      return;
    }
    const lr = layer.getBoundingClientRect();
    const cr = chart.getBoundingClientRect();
    const tr = chip.getBoundingClientRect();
    const u = cr.width / 868;
    const x0 = cr.left - lr.left + from.x;
    const y0 = cr.top - lr.top + from.y;
    const x1 = tr.left - lr.left + tr.width / 2;
    const y1 = tr.top - lr.top + tr.height / 2;
    // Rise first, then sweep across to the chip.
    const cx = x0 + (x1 - x0) * 0.15;
    const cy = y1 + (y0 - y1) * 0.12;
    const N = 18;
    const path: Array<[number, number]> = [];
    for (let i = 0; i <= N; i++) {
      const k = i / N;
      const a = (1 - k) * (1 - k);
      const b = 2 * (1 - k) * k;
      const c = k * k;
      path.push([a * x0 + b * cx + c * x1, a * y0 + b * cy + c * y1]);
    }
    const DUR = 720;
    const made: HTMLElement[] = [];
    // Head + a tail of smaller, fainter copies a few ms behind it: a streak.
    const TAIL = 12;
    for (let j = TAIL; j >= 0; j--) {
      const el = document.createElement('span');
      el.className = j === 0 ? `${styles.spark} ${styles.sparkHead}` : styles.spark;
      const size = (j === 0 ? 46 : 30 * (1 - j / (TAIL + 3))) * u;
      el.style.width = el.style.height = `${size}px`;
      el.style.marginLeft = el.style.marginTop = `${-size / 2}px`;
      layer.appendChild(el);
      made.push(el);
      const op = j === 0 ? 1 : 0.85 * (1 - j / (TAIL + 1));
      el.animate(
        path.map(([x, y], i) => ({
          transform: `translate(${x}px, ${y}px) scale(${i === 0 ? 0.3 : i === N ? 0.7 : 1})`,
          opacity: i === 0 ? 0 : i === N ? 0 : op,
        })),
        { duration: DUR, delay: j * 16, easing: 'cubic-bezier(0.5, 0, 0.6, 1)', fill: 'both' },
      );
    }
    sfx.spark();
    window.setTimeout(() => made.forEach((el) => el.remove()), DUR + TAIL * 16 + 40);
    window.setTimeout(() => {
      setSparkWait(false);
      sfx.land();
      const ring = document.createElement('span');
      ring.className = styles.sparkRing;
      const size = 90 * u;
      ring.style.width = ring.style.height = `${size}px`;
      ring.style.left = `${x1 - size / 2}px`;
      ring.style.top = `${y1 - size / 2}px`;
      layer.appendChild(ring);
      ring
        .animate(
          [
            { transform: 'scale(0.2)', opacity: 1 },
            { transform: 'scale(1.25)', opacity: 0 },
          ],
          { duration: 520, easing: 'ease-out' },
        )
        .finished.then(
          () => ring.remove(),
          () => ring.remove(),
        );
      historyRef.current
        ?.querySelector<HTMLElement>('[data-slot="0"]')
        ?.animate(
          [
            { transform: 'scale(1.55)', filter: 'brightness(2.2)' },
            { transform: 'scale(0.92)', filter: 'brightness(1.2)', offset: 0.6 },
            { transform: 'scale(1)', filter: 'brightness(1)' },
          ],
          { duration: 460, easing: 'ease-out' },
        );
    }, DUR - 30);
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
        cashingRef.current = false;
        setRoundBets(null);
        if (next.status === 'betting') {
          // The round's winners popup closes shortly after betting opens;
          // if it never opened, the spark goes then.
          window.setTimeout(() => {
            setPopup((p) => (p === 'round' ? null : p));
            window.setTimeout(launchSpark, 200);
          }, 1500);
          syncHistory(1200);
          void refreshBalance();
          // The previous round has just settled: pool and jackpot shares.
          window.setTimeout(() => void syncJackpot(), 600);
        }
      }

      if (next.winner_result && crashSeenRef.current !== next.id) {
        crashSeenRef.current = next.id;
        // Watched it fly → after the blast, show who won this round.
        const watched =
          !!prev && prev.id === next.id && prev.status === 'spinning' && !prev.winner_result;
        if (watched) {
          // Its chip in the strip waits for the spark.
          sparkForRef.current = next.id;
          setSparkWait(true);
        }
        if (watched && getStoredApiKey()) {
          const rid = next.id;
          window.setTimeout(async () => {
            const res = await fetchRoundBets(SLUG, rid);
            if (!res.ok || roundRef.current?.id !== rid) return;
            const rows = res.data.rows
              .filter((x) => x.cashoutMult != null)
              .sort((a, b) => b.payout - a.payout);
            setRoundWin({ roundId: rid, rows });
            setTrendOpen(false);
            setPopup((p) => (p == null ? 'round' : p));
          }, 1100);
        }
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
    [launchSpark, refreshBalance, syncHistory, syncJackpot],
  );

  // The winners popup closing (button, backdrop or auto) sends the spark.
  const popupWasRef = useRef<CrashPopup | null>(null);
  useEffect(() => {
    const was = popupWasRef.current;
    popupWasRef.current = popup;
    if (was === 'round' && popup !== 'round') {
      const id = window.setTimeout(launchSpark, 180);
      return () => window.clearTimeout(id);
    }
  }, [popup, launchSpark]);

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

  // The blast WebP plays once and browsers share one animation clock per
  // image URL, so each crash gets a fresh object URL to restart it.
  useEffect(() => {
    let alive = true;
    fetch('/crash/blast.webp')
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

  // ─── frame loop: chart, rocket, multiplier, countdown, take ──
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let headT = 0;
    let tilt = 0;
    let exploded: string | null = null;
    let flewFor: string | null = null;
    let tickSec = -1;
    let multText = '';
    let countText = '';
    let takeText = '';
    const parts: Particle[] = [];
    let blastHide = 0;

    /** Animated blast (1.5 s, plays once) centred on (x, y) in chart px. */
    const playBlast = (x: number, y: number, size: number) => {
      const img = boomRef.current;
      if (!img) return;
      const blob = blastBlobRef.current;
      if (blastUrlRef.current) URL.revokeObjectURL(blastUrlRef.current);
      blastUrlRef.current = blob ? URL.createObjectURL(blob) : null;
      img.src = blastUrlRef.current ?? `/crash/blast.webp?t=${Date.now()}`;
      img.style.width = `${size}px`;
      img.style.height = `${size}px`;
      img.style.left = `${x - size / 2}px`;
      img.style.top = `${y - size / 2}px`;
      img.style.transition = 'none';
      img.style.opacity = '1';
      window.clearTimeout(blastHide);
      blastHide = window.setTimeout(() => {
        img.style.transition = 'opacity 0.3s';
        img.style.opacity = '0';
      }, 1350);
    };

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
      const r = roundRef.current;
      const ph = phaseOf(r);
      const m0 = metaRef.current;
      const serverNow = clockRef.current.serverNow();
      const launch = r?.betting_ends_at ? Date.parse(r.betting_ends_at) : NaN;
      const tMax = Math.log(m0.maxMult) / m0.growth;

      // Head time: follows the clock while flying; after the crash it settles
      // on the crash point (the client may have run a few frames past it).
      if (ph === 'flying' && Number.isFinite(launch)) {
        // Local clock carries the flight; drift from the server estimate is
        // eased in and never runs it backwards (clock resyncs were jolts).
        const target = Math.min(tMax, Math.max(0, (serverNow - launch) / 1000));
        if (flewFor !== r?.id || Math.abs(target - headT) > 1) headT = target;
        else {
          const err = target - headT;
          headT = Math.min(tMax, headT + Math.max(0, dt + err * (1 - Math.exp(-dt / 0.3))));
        }
      } else if (ph === 'crashed' && r) {
        const tc = Math.log(Math.max(1, Number(r.winner_result) || 1)) / m0.growth;
        if (flewFor !== r.id) headT = tc;
        else headT += (tc - headT) * (1 - Math.exp(-dt / 0.08));
      } else {
        headT = 0;
      }
      const t = headT;
      const m = Math.exp(m0.growth * t);
      // Continuous view: no step jumps, the rocket settles and the chart shrinks under it.
      const xr = xRangeFor(t);
      const yr = yRangeFor(m);
      drawAxes(c, g, xr, yr);

      const rocket = rocketRef.current;
      const shown = ph === 'crashed' && r ? Number(r.winner_result) || 1 : floor2(m);
      if (ph === 'flying' || ph === 'crashed') {
        drawCurve(c, g, m0.growth, t, xr, yr, ph === 'crashed');
        const hx = xOf(g, t, xr);
        const hy = yOf(g, m, yr);
        // Heading = curve tangent on screen, kept between MIN_DEG and MAX_DEG.
        const vx = g.pw / xr;
        const vy = -(g.ph / yr) * m0.growth * m;
        const lo = (-MAX_DEG * Math.PI) / 180;
        const hi = (-MIN_DEG * Math.PI) / 180;
        const dir = Math.min(hi, Math.max(lo, Math.atan2(vy, vx)));
        const want = dir + (ART_DEG * Math.PI) / 180;
        tilt += (want - tilt) * (1 - Math.exp(-dt / 0.15));

        if (ph === 'flying') {
          flewFor = r?.id ?? null;
          drawFlame(c, hx, hy, tilt - (ART_DEG * Math.PI) / 180, g.u, now / 1000);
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
            // Blast at the rocket's body, not at the nozzle.
            const w = ROCKET_W_U * g.u;
            const h = w * ROCKET_RATIO;
            const ox = (BODY.x - NOZZLE.x) * w;
            const oy = (BODY.y - NOZZLE.y) * h;
            const bx = hx + ox * Math.cos(tilt) - oy * Math.sin(tilt);
            const by = hy + ox * Math.sin(tilt) + oy * Math.cos(tilt);
            blastAtRef.current = { roundId: r.id, x: bx, y: by };
            explode(parts, bx, by, g.u * 1.2);
            sfx.crash();
            playBlast(bx, by, 270 * g.u);
          }
        }
      } else if (rocket) {
        rocket.style.opacity = '0';
      }
      stepParticles(c, parts, dt);

      // Payout box multiplier.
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
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(blastHide);
    };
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

        {/* ─── last crash points: newest on the right, next to the trend arrow ─── */}
        <div className={styles.history} aria-label="Recent results" ref={historyRef}>
          {Array.from({ length: STRIP }, (_, i) => {
            const m = history[i];
            if (m == null) return <span key={i} className={styles.histSlot} />;
            const tone = chipTone(m);
            return (
              <span
                key={i}
                className={`${styles.chip} ${styles.histChip} ${
                  tone === 'orange' ? styles.chipOrange : tone === 'blue' ? styles.chipBlue : styles.chipGreen
                } ${i === 0 && sparkWait ? styles.chipWait : ''}`}
                style={{ left: `calc(${28 + (STRIP - 1 - i) * 85.8} * var(--u))` }}
                data-slot={i}
              >
                {m.toFixed(2)}X
              </span>
            );
          })}
          <button
            type="button"
            className={`${styles.trendBtn} ${trendOpen ? styles.trendBtnOn : ''}`}
            aria-label="Previous results"
            aria-expanded={trendOpen}
            onClick={() => {
              if (!trendOpen) syncHistory(0);
              setTrendOpen((o) => !o);
            }}
          />
          {trendOpen && (
            <>
              <div className={styles.roadCatch} onPointerDown={() => setTrendOpen(false)} />
              <TrendRoad history={history} />
            </>
          )}
        </div>

        {/* ─── flight chart ─── */}
        <div className={`${styles.chart} ${styles[`ph_${phase}`]}`} ref={chartRef}>
          <canvas className={styles.canvas} ref={canvasRef} aria-hidden />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className={styles.rocket} src="/crash/Red_Rocket.webp" alt="" ref={rocketRef} draggable={false} />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className={styles.boom} alt="" ref={boomRef} draggable={false} />
          <div className={styles.payout} aria-live="off">
            <b
              ref={(el) => {
                multRef.current = el;
              }}
            />
            <span>{phase === 'crashed' ? 'Crashed' : 'Payout'}</span>
          </div>
          <span className={styles.payoutGuide} aria-hidden />
          <div className={styles.flyCount} aria-label="Took out / players">
            <b>{cashedCount}</b>/{players}
          </div>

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
      {popup === 'round' && roundWin && (
        <RoundWinnersPopup onClose={closePopup} rows={roundWin.rows} />
      )}
      {popup === 'players' && (
        <PlayersPopup
          onClose={closePopup}
          rows={panelRows}
          players={players}
          cashed={cashedCount}
        />
      )}
      <div className={styles.sparkLayer} ref={sparkLayerRef} aria-hidden />
    </div>
  );
}
