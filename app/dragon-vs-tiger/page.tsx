'use client';

import Image from 'next/image';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import styles from './dragon-vs-tiger.module.css';
import SettingsPopup, { type SettingsTab } from './SettingsPopup';
import RankingPopup from './RankingPopup';
import { CARD_RANK_PATHS, CARD_SUIT_BIG, CARD_SUIT_SMALL } from './cardArt';
import { bootstrapPlayerSession } from '@/lib/bootstrapPlayerSession';
import { ClockSync } from '@/lib/clockSync';
import {
  fetchGameRound,
  fetchMe,
  fetchRecentResults,
  fetchRevenueRank,
  fetchRoundRank,
  getStoredApiKey,
  placeGameBet,
  type RevenueRankRow,
  type RoundRankRow,
} from '@/lib/game-api-client';
import {
  getGameSocket,
  joinGameRoom,
  leaveGameRoom,
  type GameLiveSnapshot,
} from '@/lib/gameGateway';

const SLUG = 'dragon_vs_tiger';
type Side = 'dragon' | 'tie' | 'tiger';
type Phase = 'loading' | 'betting' | 'spinning' | 'finished';

const CHIPS: Array<{ v: number; label: string; img: string }> = [
  { v: 200, label: '200', img: '/dragon-vs-tiger/Chip_200.webp' },
  { v: 1000, label: '1K', img: '/dragon-vs-tiger/Chip_1K.webp' },
  { v: 10000, label: '10K', img: '/dragon-vs-tiger/Chip_10K.webp' },
  { v: 100000, label: '100K', img: '/dragon-vs-tiger/Chip_100K.webp' },
];

const AREA_BG_CLASS: Record<Side, string> = {
  dragon: 'areaDragonBg',
  tie: 'areaTieBg',
  tiger: 'areaTigerBg',
};
const AREA_LABEL: Record<Side, { text: string; cls: string }> = {
  dragon: { text: 'Dragon', cls: 'areaLabelDragon' },
  tie: { text: 'Tie', cls: 'areaLabelTie' },
  tiger: { text: 'Tiger', cls: 'areaLabelTiger' },
};

/** Visual card rank, lowest to highest per the game rules (A < 2 < … < K). */
const CARD_RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
/** Playing-card suits. Index 0,1 are red; 2,3 are black. */
const CARD_SUITS = ['♥', '♦', '♠', '♣'] as const;
type Suit = (typeof CARD_SUITS)[number];
type Card = { rank: string; suit: Suit };

type RoundRow = {
  id: string;
  number: number | null;
  status: string;
  betting_ends_at: string | null;
  spinning_ends_at: string | null;
  round_ends_at: string | null;
  winner_result: string | null;
};
type MyBet = { roundId: string; dragon: number; tie: number; tiger: number };
type Settlement = {
  roundId: string;
  roundLabel: string;
  winner: Side;
  /** null while loading; ranks 1–3 (gold, silver, bronze). */
  top: Array<{ name: string; avatar: string | null; win: number }> | null;
  myBet: number;
  myWin: number;
};

const PAYOUT: Record<Side, number> = { dragon: 2, tie: 45, tiger: 2 };

function fmtK(n: number): string {
  const abs = Math.abs(n);
  const trim = (v: number) => v.toFixed(1).replace(/\.0$/, '');
  if (abs >= 1e6) return `${trim(n / 1e6)}M`;
  if (abs >= 1e3) return `${trim(n / 1e3)}K`;
  return String(Math.round(n));
}

/** Round-rank win: settled payout if present, else stake × payout (mid-reveal). */
function rankWin(row: RoundRankRow, winner: Side): number {
  if (row.win != null && row.win > 0) return row.win;
  return (row.bet ?? row.amount) * PAYOUT[winner];
}

function phaseOf(r: RoundRow | null): Phase {
  if (!r) return 'loading';
  if (r.status === 'betting') return 'betting';
  if (r.status === 'spinning' && !r.winner_result) return 'spinning';
  if (r.winner_result) return 'finished';
  return 'spinning';
}

function toRound(raw: Record<string, unknown> | null): RoundRow | null {
  if (!raw) return null;
  return {
    id: String(raw.id ?? ''),
    number: raw.round_number == null ? null : Number(raw.round_number),
    status: String(raw.status ?? ''),
    betting_ends_at: (raw.betting_ends_at as string) ?? null,
    spinning_ends_at: (raw.spinning_ends_at as string) ?? null,
    round_ends_at: (raw.round_ends_at as string) ?? null,
    winner_result: (raw.winner_result as string) ?? null,
  };
}

function snapToRound(s: GameLiveSnapshot): RoundRow | null {
  const r = (s.round ?? null) as Record<string, unknown> | null;
  return toRound(r);
}

/**
 * Card face like the reference: white card shading to grey, a darker lip
 * along the bottom edge, rank top-left, small suit under it, big suit
 * bottom-right. Drawn as one SVG in the card's 240×340 box so it scales with
 * the card. `gradId` must be unique among faces on screen.
 */
function PlayingCardFace({ card, gradId }: { card: Card; gradId: string }) {
  const isRed = card.suit === '♥' || card.suit === '♦';
  return (
    <svg className={styles.pcf} viewBox="0 0 240 340" aria-hidden>
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f9f9f9" />
          <stop offset="0.1" stopColor="#f7f7f7" />
          <stop offset="0.5" stopColor="#ececec" />
          <stop offset="1" stopColor="#dedede" />
        </linearGradient>
      </defs>
      <rect x="0" y="4" width="240" height="336" rx="12" fill="#8e8f92" />
      <rect
        x="0.6"
        y="0.6"
        width="238.8"
        height="334.8"
        rx="11.5"
        fill={`url(#${gradId})`}
        stroke="rgba(0,0,0,0.1)"
        strokeWidth="1.2"
      />
      <g fill={isRed ? '#ad2b27' : '#261e2b'}>
        <path d={CARD_RANK_PATHS[card.rank]} />
        <path d={CARD_SUIT_SMALL[card.suit]} />
        <path d={CARD_SUIT_BIG[card.suit]} />
      </g>
    </svg>
  );
}

/**
 * Given a winner side, pick a card pair that matches it deterministically
 * from the round id, so every client animates the same reveal.
 */
function cardsForRound(id: string, winner: Side): [Card, Card] {
  // Simple FNV-ish hash fanned out into four bytes.
  let h = 2166136261 >>> 0;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const a = h & 0xff;
  const b = (h >> 8) & 0xff;
  const sA = CARD_SUITS[(h >> 16) & 0x3];
  const sB = CARD_SUITS[(h >> 24) & 0x3];
  if (winner === 'tie') {
    const r = a % 13;
    return [
      { rank: CARD_RANKS[r], suit: sA },
      { rank: CARD_RANKS[r], suit: sB === sA ? CARD_SUITS[(h >> 20) & 0x3] : sB },
    ];
  }
  let high = a % 13;
  let low = b % 13;
  if (high === low) low = (low + 1) % 13;
  if (low > high) [high, low] = [low, high];
  const hi: Card = { rank: CARD_RANKS[high], suit: sA };
  const lo: Card = { rank: CARD_RANKS[low], suit: sB };
  return winner === 'dragon' ? [hi, lo] : [lo, hi];
}

export default function DragonVsTigerPage() {
  const [apiKey, setApiKey] = useState<string | null>(null);
  const [balance, setBalance] = useState(0);
  const [chipIdx, setChipIdx] = useState(0);
  const [round, setRound] = useState<RoundRow | null>(null);
  const [myBet, setMyBet] = useState<MyBet | null>(null);
  const [lastBet, setLastBet] = useState<Record<Side, number> | null>(null);
  const [tick, setTick] = useState(0);
  // Round id whose betting clock has hit zero on the synced server clock, so
  // the deal starts the instant the timer ends instead of on the next tick.
  const [betClosed, setBetClosed] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [me, setMe] = useState<{ name: string; avatar: string | null }>({
    name: 'Player',
    avatar: null,
  });
  const [settle, setSettle] = useState<Settlement | null>(null);
  // Settings popup: "?" opens it on Settings, the records icon on My Invest.
  const [settingsTab, setSettingsTab] = useState<SettingsTab | null>(null);
  const closeSettings = useCallback(() => setSettingsTab(null), []);
  // Ranking popup (players icon): richest players of the tenant.
  const [rankingOpen, setRankingOpen] = useState(false);
  const closeRanking = useCallback(() => setRankingOpen(false), []);
  const [online, setOnline] = useState(false);
  const [splashDone, setSplashDone] = useState(false);
  const [splashMounted, setSplashMounted] = useState(true);
  // Result strip = winners of finished rounds from the DB (newest first, no
  // round ids) + rounds revealed here since that list was fetched.
  const [serverResults, setServerResults] = useState<Side[]>([]);
  const [localResults, setLocalResults] = useState<Array<{ id: string; winner: Side }>>([]);
  // Rounds known to be inside `serverResults` (finished when it was fetched).
  const inServerListRef = useRef(new Set<string>());
  const [top5, setTop5] = useState<RevenueRankRow[]>([]);
  // Id of the newest round seen: strip + TOP5 re-sync from the DB on change.
  const [syncKey, setSyncKey] = useState<string | null>(null);
  // Round trip of the last HTTP poll (null = last poll failed / none yet).
  const [ping, setPing] = useState<number | null>(null);
  const [introFor, setIntroFor] = useState<string | null>(null);
  const [startFor, setStartFor] = useState<string | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const dragonSmallRef = useRef<HTMLDivElement>(null);
  const tigerSmallRef = useRef<HTMLDivElement>(null);
  const areaFrameRefs = useRef<Partial<Record<Side, HTMLSpanElement | null>>>({});

  const roundRef = useRef<RoundRow | null>(null);
  const myBetRef = useRef<MyBet | null>(null);
  const settledSeenRef = useRef<string | null>(null);
  const clockRef = useRef(new ClockSync());
  const toastTimer = useRef<number | null>(null);

  const showToast = useCallback((msg: string, ms = 2200) => {
    setToast(msg);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), ms);
  }, []);

  const refreshBalance = useCallback(async () => {
    const res = await fetchMe();
    if (res.ok) setBalance(res.data.player.coins);
  }, []);

  /** Round update from any source (socket / poll / boot). */
  const applyRound = useCallback(
    (next: RoundRow | null) => {
      if (!next) return;
      const prev = roundRef.current;
      // A late poll response can carry the previous round after the socket
      // already delivered the next one; never step backwards.
      if (
        prev && prev.id !== next.id &&
        prev.number != null && next.number != null &&
        next.number < prev.number
      ) return;
      if (prev && prev.id === next.id) {
        const rank = (r: RoundRow) =>
          r.status === 'betting' ? 0 : r.winner_result ? 2 : 1;
        if (rank(next) < rank(prev)) return;
      }
      if (!prev || prev.id !== next.id) {
        setSyncKey(next.id);
        // New round → the old bet is already settled; clear it.
        if (prev && prev.id !== next.id) void refreshBalance();
        if (next.status === 'betting') setMyBet(null);
      }
      // First time we see the winner on this round: toast + refresh wallet.
      if (
        next.winner_result &&
        settledSeenRef.current !== next.id
      ) {
        settledSeenRef.current = next.id;
        const my = myBetRef.current;
        if (my && my.roundId === next.id) {
          const w = next.winner_result as Side;
          const stake = my[w] || 0;
          const mult = PAYOUT[w];
          if (stake > 0) {
            showToast(`You won ${(stake * mult).toLocaleString()} coins!`);
          }
          // Keep last bet for the Repeat button, but clear "my" bet after a beat.
          setLastBet({ dragon: my.dragon, tie: my.tie, tiger: my.tiger });
        }
        // Settlement runs server-side; the next balance refresh picks it up.
        window.setTimeout(() => void refreshBalance(), 1200);
      }
      roundRef.current = next;
      setRound(next);
    },
    [refreshBalance, showToast],
  );

  // Splash: show at least 1.4s, then fade out once the first round has loaded.
  useEffect(() => {
    const id = window.setTimeout(() => setSplashDone(true), 1400);
    return () => window.clearTimeout(id);
  }, []);
  // Fade (opacity transition) once ready, then unmount when it finishes.
  const hasRound = !!round;
  const splashHide = splashDone && hasRound;
  useEffect(() => {
    if (!splashHide) return;
    const id = window.setTimeout(() => setSplashMounted(false), 500);
    return () => window.clearTimeout(id);
  }, [splashHide]);

  // Boot
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const s = await bootstrapPlayerSession(SLUG);
      if (cancelled) return;
      setApiKey(s.apiKey);
      setMe({ name: s.username?.trim() || 'Player', avatar: s.avatarUrl ?? null });
      if (s.serverNow && s.serverNowSentAt && s.serverNowReceivedAt) {
        clockRef.current.sample(
          s.serverNowSentAt,
          s.serverNowReceivedAt,
          s.serverNow,
        );
      }
      setBalance(s.balance);
      applyRound(toRound(s.round));
      if (!s.apiKey) showToast('Open the game from the app to play');
    })();
    return () => {
      cancelled = true;
    };
  }, [applyRound, showToast]);

  useEffect(() => {
    myBetRef.current = myBet;
  }, [myBet]);

  // Realtime: socket + HTTP poll fallback
  useEffect(() => {
    if (!apiKey) return;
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
        const now = Date.now();
        clockRef.current.sample(sentAt, now, res.data.server_now);
        setPing(now - sentAt);
        applyRound(toRound(res.data.round));
      } else {
        setPing(null);
      }
      timer = window.setTimeout(poll, socket.connected ? 3000 : 1500);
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
  }, [apiKey, applyRound]);

  // Countdown ticker (betting + spinning).
  useEffect(() => {
    const id = window.setInterval(() => {
      const r = roundRef.current;
      if (!r) {
        setTick(0);
        setBetClosed(null);
        return;
      }
      const endIso =
        r.status === 'betting'
          ? r.betting_ends_at
          : r.status === 'spinning'
            ? r.spinning_ends_at ?? r.round_ends_at
            : null;
      if (!endIso) {
        setTick(0);
        setBetClosed(null);
        return;
      }
      const end = Date.parse(endIso);
      const left = Math.max(0, Math.ceil((end - clockRef.current.serverNow()) / 1000));
      setTick(left);
      setBetClosed(r.status === 'betting' && left === 0 ? r.id : null);
    }, 200);
    return () => window.clearInterval(id);
  }, []);

  // Result strip + TOP5 come from the DB: loaded on open and re-synced on
  // every new round. The gateway returns winners only (["dragon", …], newest
  // first, finished rounds). Before, this read `{id, winner_result}` objects,
  // filtered every string out, and the strip always opened empty.
  useEffect(() => {
    if (!apiKey || !syncKey) return;
    let live = true;
    const cur = roundRef.current;
    const curId = cur?.id ?? null;
    const curFinished = !!cur && cur.status === 'finished';
    void fetchRecentResults(SLUG).then((res) => {
      if (!live || !res.ok) return;
      const raw = (res.data as { results?: unknown }).results;
      if (!Array.isArray(raw)) return;
      const list = raw.filter(
        (w): w is Side => w === 'dragon' || w === 'tie' || w === 'tiger',
      );
      inServerListRef.current = new Set(curFinished && curId ? [curId] : []);
      setServerResults(list);
      // Every earlier round is finished now, so the DB list already has it.
      setLocalResults((prev) => prev.filter((r) => r.id === curId && !curFinished));
    });
    void fetchRevenueRank(SLUG, 5).then((res) => {
      if (live && res.ok) setTop5(res.data.rows.slice(0, 5));
    });
    return () => {
      live = false;
    };
  }, [apiKey, syncKey]);

  // Measure the small top-card positions and sizes so the dealt cards can
  // migrate to the EXACT pixel location, regardless of viewport size.
  // Also measures the three bet panels: the win stamp drags onto the centre
  // of the winning one and shrinks to fit it.
  const measureLayout = useCallback(() => {
    const root = rootRef.current;
    const d = dragonSmallRef.current;
    const t = tigerSmallRef.current;
    if (!root || !d || !t) return;
    const rr = root.getBoundingClientRect();
    const dr = d.getBoundingClientRect();
    const tr = t.getBoundingClientRect();
    if (rr.width === 0 || rr.height === 0) return;
    const pct = (px: number, total: number) => `${(px / total) * 100}%`;
    root.style.setProperty('--dragon-x', pct(dr.left - rr.left + dr.width / 2, rr.width));
    root.style.setProperty('--dragon-y', pct(dr.top - rr.top + dr.height / 2, rr.height));
    root.style.setProperty('--tiger-x', pct(tr.left - rr.left + tr.width / 2, rr.width));
    root.style.setProperty('--tiger-y', pct(tr.top - rr.top + tr.height / 2, rr.height));
    // Dealt card width is clamp(6rem, 28cqw, 9rem); scale to the small card width.
    const dealtW = Math.min(144, Math.max(96, rr.width * 0.28));
    root.style.setProperty('--small-scale', String(dr.width / dealtW));
    for (const side of ['dragon', 'tie', 'tiger'] as Side[]) {
      const f = areaFrameRefs.current[side];
      if (!f) continue;
      const fr = f.getBoundingClientRect();
      if (fr.width === 0) continue;
      // The panel art fills the top 712/764 of the frame (the X badge hangs
      // below it), so its visual centre is at 46.6% of the frame height.
      root.style.setProperty(`--stamp-${side}-x`, pct(fr.left - rr.left + fr.width / 2, rr.width));
      root.style.setProperty(`--stamp-${side}-y`, pct(fr.top - rr.top + fr.height * 0.466, rr.height));
      if (side === 'dragon') root.style.setProperty('--stamp-end-w', `${fr.width * 0.74}px`);
    }
  }, []);
  useLayoutEffect(() => {
    const measure = measureLayout;
    measure();
    const ro = new ResizeObserver(measure);
    if (rootRef.current) ro.observe(rootRef.current);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [measureLayout]);

  // VS intro + START flash: on every new round's betting phase, sweep
  // Dragon + Tiger in with VS, then show "START" as the sequence exits.
  // Guarded by a ref, not by state, so the state updates below do not
  // re-run this effect and cancel their own timers.
  const roundId = round?.id ?? null;
  const roundStatus = round?.status ?? null;
  const introShownRef = useRef<string | null>(null);
  useEffect(() => {
    if (!roundId || roundStatus !== 'betting') return;
    if (introShownRef.current === roundId) return;
    introShownRef.current = roundId;
    setIntroFor(roundId);
    setStartFor(roundId);
    const t1 = window.setTimeout(() => setIntroFor(null), 2500);
    const t2 = window.setTimeout(() => setStartFor(null), 3500);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [roundId, roundStatus]);

  const phase = phaseOf(round);
  // Betting clock has run out but the server has not flipped the round yet:
  // bets are closed and the deal animation starts right away.
  const timeUp = phase === 'betting' && betClosed !== null && betClosed === roundId;
  const dealing = !!round && (phase === 'spinning' || phase === 'finished' || timeUp);

  const placeBet = useCallback(
    async (side: Side) => {
      if (phase !== 'betting' || timeUp || !round) return;
      if (!apiKey) {
        showToast('Open the game from the app to play');
        return;
      }
      const amount = CHIPS[chipIdx].v;
      if (amount > balance) {
        showToast('Not enough coins');
        return;
      }
      // Optimistic: deduct locally then confirm.
      setBalance((b) => b - amount);
      setMyBet((cur) => {
        const base = cur && cur.roundId === round.id ? cur : { roundId: round.id, dragon: 0, tie: 0, tiger: 0 };
        return { ...base, [side]: base[side] + amount };
      });
      const r = await placeGameBet({ slug: SLUG, roundId: round.id, option: side, amount });
      if (!r.ok) {
        // Roll back optimistic debit.
        setBalance((b) => b + amount);
        setMyBet((cur) => {
          if (!cur || cur.roundId !== round.id) return cur;
          const next = { ...cur, [side]: Math.max(0, cur[side] - amount) };
          const total = next.dragon + next.tie + next.tiger;
          return total > 0 ? next : null;
        });
        showToast(r.error || 'Bet refused');
        return;
      }
      setBalance(r.data.balance);
    },
    [phase, timeUp, round, apiKey, chipIdx, balance, showToast],
  );

  const repeatBet = useCallback(async () => {
    if (phase !== 'betting' || !round || !lastBet) return;
    for (const side of ['dragon', 'tie', 'tiger'] as const) {
      const amount = lastBet[side];
      if (amount > 0) await placeBet(side); // keeps selected chip; coarse repeat
      void amount;
    }
  }, [phase, round, lastBet, placeBet]);

  // Which cards to reveal at finish (deterministic per round).
  const winner = (round?.winner_result as Side | null) ?? null;

  // Hold the flip back until the deal animation has had time to land,
  // even if the server reveals the winner together with `spinning`.
  // Keyed by round id so every new round plays the full sequence.
  // Depends on primitives only: every socket/poll snapshot creates a new
  // `round` object, and depending on it reset this timer on each arrival,
  // which shifted the whole reveal sequence from round to round.
  const [reveal, setReveal] = useState<string | null>(null);
  const revealArmed = phase !== 'betting' && phase !== 'loading' && !!winner;
  // A stale `reveal` from an older round is harmless: every reader compares
  // it with the current round id.
  useEffect(() => {
    if (!roundId || !revealArmed) return;
    // Deal is 0.55s; wait ~0.9s before flipping so the backs are visible first.
    const id = window.setTimeout(() => setReveal(roundId), 900);
    return () => window.clearTimeout(id);
  }, [roundId, revealArmed]);

  // Re-measure when a reveal starts: the panels and small slots can move
  // without the root changing size (bars filling in, fonts loading), and the
  // card slide and the stamp drag both aim at the measured spots.
  useLayoutEffect(() => {
    if (reveal) measureLayout();
  }, [reveal, measureLayout]);

  // Add this round to the result strip once its stamp has landed (~4.7s
  // after the flip starts), never while the cards are still face down.
  // If the round ends first, the next DB re-sync brings it in instead.
  const RESULT_ADD_MS = 4700;
  useEffect(() => {
    if (!roundId || reveal !== roundId || !winner) return;
    const id = window.setTimeout(() => {
      if (inServerListRef.current.has(roundId)) return;
      setLocalResults((prev) => (prev.some((r) => r.id === roundId)
        ? prev
        : [{ id: roundId, winner }, ...prev].slice(0, 11)));
    }, RESULT_ADD_MS);
    return () => window.clearTimeout(id);
  }, [roundId, reveal, winner]);
  const shownResults: Side[] = [
    ...localResults.map((r) => r.winner),
    ...serverResults,
  ].slice(0, 11);

  const cards =
    winner && round && reveal === round.id
      ? cardsForRound(round.id, winner)
      : null;

  // Cards slide up to the small-card slots once the multi-flip (1.5s) has landed.
  const [migrated, setMigrated] = useState<string | null>(null);
  useEffect(() => {
    if (!roundId || reveal !== roundId) return;
    const id = window.setTimeout(() => setMigrated(roundId), 1700);
    return () => window.clearTimeout(id);
  }, [roundId, reveal]);

  // Settlement popup: opens once the stamp has landed (~4.7s after the flip)
  // and closes just before the reveal window ends, so the next round's VS
  // intro always plays after it. Joined too late in the window → skip it.
  const SETTLE_OPEN_MS = 5500;
  const SETTLE_CLOSE_LEAD_MS = 400;
  useEffect(() => {
    if (!roundId || reveal !== roundId || !winner) return;
    const timers: number[] = [];
    timers.push(
      window.setTimeout(() => {
        const r = roundRef.current;
        if (!r || r.id !== roundId) return;
        const endIso = r.spinning_ends_at ?? r.round_ends_at;
        const closeIn = endIso
          ? Date.parse(endIso) - clockRef.current.serverNow() - SETTLE_CLOSE_LEAD_MS
          : 6000;
        if (closeIn < 1500) return;

        const mine = myBetRef.current?.roundId === roundId ? myBetRef.current : null;
        setSettle({
          roundId,
          roundLabel: r.number != null ? String(r.number) : roundId.slice(0, 8).toUpperCase(),
          winner,
          top: null,
          myBet: mine ? mine.dragon + mine.tie + mine.tiger : 0,
          myWin: mine ? mine[winner] * PAYOUT[winner] : 0,
        });
        timers.push(
          window.setTimeout(
            () => setSettle((s) => (s?.roundId === roundId ? null : s)),
            closeIn,
          ),
        );
        void fetchRoundRank(SLUG, roundId, 3).then((res) => {
          const rows = res.ok ? res.data.rows : [];
          setSettle((s) =>
            s?.roundId === roundId
              ? {
                  ...s,
                  top: rows.slice(0, 3).map((row) => ({
                    name: row.username,
                    avatar: row.avatarUrl,
                    win: rankWin(row, winner),
                  })),
                }
              : s,
          );
        });
      }, SETTLE_OPEN_MS),
    );
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [roundId, reveal, winner]);

  // A leftover popup from a previous round never shows once a new one starts.
  const settleShown = settle && settle.roundId === roundId ? settle : null;

  return (
    <div className={styles.root} ref={rootRef}>
      {/* ─── Splash / loader ─── */}
      {splashMounted ? (
        <div className={`${styles.splash} ${splashHide ? styles.splashHidden : ''}`}>
          <span className={styles.splashLabel}>Loading…</span>
          <div className={styles.splashBar}>
            <div className={styles.splashBarFill} />
          </div>
        </div>
      ) : null}

      {/* ─── TOP ─── */}
      <header className={styles.top}>
        <button className={`${styles.iconBtn} ${styles.iconBtnBack}`} aria-label="Back" onClick={() => window.history.back()}>
          <Image src="/dragon-vs-tiger/Back.webp" alt="" width={56} height={56} />
        </button>
        <button className={`${styles.iconBtn} ${styles.iconBtnPlayers}`} aria-label="Ranking" onClick={() => setRankingOpen(true)}>
          <Image src="/dragon-vs-tiger/Players.webp" alt="" width={56} height={56} />
        </button>
        {/* Today's top winners in this game (DB), refreshed every round. */}
        <div className={styles.top5} aria-label="Top 5 winners today">
          <span className={styles.top5Title} aria-hidden />
          {Array.from({ length: 5 }).map((_, i) => {
            const p = top5[i];
            return (
              <span key={p?.playerId ?? `top5-${i}`} className={styles.top5Slot}>
                {/* eslint-disable-next-line @next/next/no-img-element -- merchant avatar URLs */}
                <img
                  className={styles.top5Avatar}
                  src={p?.avatarUrl || '/dragon-vs-tiger/Avatar.webp'}
                  alt=""
                  onError={(e) => { e.currentTarget.src = '/dragon-vs-tiger/Avatar.webp'; }}
                />
                <span className={styles.top5Name} dir="auto">{p?.username ?? ''}</span>
              </span>
            );
          })}
        </div>
        <button className={`${styles.iconBtn} ${styles.iconBtnRecords}`} aria-label="My bets" onClick={() => setSettingsTab('invest')}>
          <Image src="/dragon-vs-tiger/Records.webp" alt="" width={56} height={56} />
        </button>
        <button className={`${styles.iconBtn} ${styles.iconBtnHelp}`} aria-label="Settings and rules" onClick={() => setSettingsTab('settings')}>
          <Image src="/dragon-vs-tiger/Help.webp" alt="" width={56} height={56} />
        </button>
      </header>

      {/* ─── Arena: small cards, timer, network badge ─── */}
      <section className={styles.arena}>
        <div
          className={`${styles.cardWrap} ${styles.cardWrapDragon}`}
          aria-label="Dragon card"
          ref={dragonSmallRef}
        >
          <div className={styles.cardInner}>
            <div className={`${styles.cardFace} ${styles.cardBackRed}`} aria-hidden />
          </div>
        </div>
        {phase === 'betting' && !introFor && !timeUp && round && (
          <div className={styles.countdown} aria-label="Round timer">
            <span className={styles.countdownNum}>{tick}</span>
          </div>
        )}
        <div
          className={`${styles.cardWrap} ${styles.cardWrapTiger}`}
          aria-label="Tiger card"
          ref={tigerSmallRef}
        >
          <div className={styles.cardInner}>
            <div className={`${styles.cardFace} ${styles.cardBackBlue}`} aria-hidden />
          </div>
        </div>
        {/* Round trip of the last poll. Red: poll failed or very slow. Yellow:
            slow, or the socket is down (the game still runs on 1.5s polls). */}
        <div
          className={`${styles.netBadge} ${
            ping == null || ping >= 500 ? styles.netBad
            : ping >= 200 || !online ? styles.netSlow
            : ''
          }`}
          aria-label={ping == null ? 'Connection lost' : `Latency ${ping} ms`}
        >
          <span className={styles.netIcon} aria-hidden />
          <span>{ping == null ? '--' : `${ping}ms`}</span>
        </div>
      </section>

      {/* ─── Result history row (DB + rounds revealed here) ─── */}
      <div className={styles.resultsRow} aria-label="Recent results">
        <span className={styles.resultsLabel}>Result:</span>
        {Array.from({ length: 11 }).map((_, i) => {
          const w = shownResults[i];
          return (
            <span
              key={i}
              className={`${styles.resultDot} ${
                w === 'dragon' ? styles.resultDotDragon
                : w === 'tiger' ? styles.resultDotTiger
                : w === 'tie' ? styles.resultDotTie
                : styles.resultDotEmpty
              }`}
              aria-label={w ?? 'empty'}
            >
              {i === 0 && w && <span className={styles.resultsNew}>NEW</span>}
            </span>
          );
        })}
      </div>

      {/* ─── VS intro (plays briefly at every new round) ─── */}
      {introFor && (
        <div className={styles.intro} aria-hidden key={`intro-${introFor}`}>
          <div className={`${styles.introBeast} ${styles.introDragon}`} />
          <div className={styles.introVs} />
          <div className={`${styles.introBeast} ${styles.introTiger}`} />
        </div>
      )}

      {/* ─── START flash (shown as the VS intro exits) ─── */}
      {startFor && (
        <div className={styles.startFlash} aria-hidden key={`start-${startFor}`}>
          START
        </div>
      )}

      {/* ─── Bet areas ─── */}
      <section className={styles.areas}>
        {(['dragon', 'tie', 'tiger'] as Side[]).map((side) => {
          const isWin = winner === side && phase !== 'betting';
          const isLose = winner !== null && winner !== side && phase !== 'betting';
          const bgCls = styles[AREA_BG_CLASS[side]];
          const mine = myBet && myBet.roundId === round?.id ? myBet[side] : 0;
          return (
            <button
              key={side}
              type="button"
              className={`${styles.area} ${isWin ? styles.areaWin : ''} ${isLose ? styles.areaDim : ''}`}
              onClick={() => placeBet(side)}
              disabled={phase !== 'betting' || timeUp || !apiKey}
              aria-label={side}
            >
              <span
                ref={(el) => { areaFrameRefs.current[side] = el; }}
                className={`${styles.areaFrame} ${bgCls}`}
                aria-hidden
              >
                <span className={`${styles.areaLabel} ${styles[AREA_LABEL[side].cls]}`}>
                  {AREA_LABEL[side].text}
                </span>
                {mine > 0 && (
                  <span className={styles.areaChipStack}>
                    <Image
                      src={CHIPS[chipIdx].img}
                      alt=""
                      width={48}
                      height={48}
                      className={styles.areaChip}
                    />
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </section>
      {/* "Me: N" under each panel, as in the reference (no per-side pot: the
          gateway does not send per-option totals). */}
      <div className={styles.meRow}>
        {(['dragon', 'tie', 'tiger'] as Side[]).map((side) => (
          <span key={side}>
            Me: {fmtK(myBet && myBet.roundId === round?.id ? myBet[side] : 0)}
          </span>
        ))}
      </div>

      {/* ─── Dealt-out cards: materialize → flip → slide up to the small slots ─── */}
      {dealing && round && (
        <>
          <div
            key={`dealt-dragon-${round.id}`}
            className={`${styles.dealtCard} ${styles.dealtCardDragon} ${migrated === round.id ? styles.dealtCardUp : ''}`}
            aria-hidden
          >
            <div className={`${styles.cardInner} ${cards ? styles.cardFlip : ''}`}>
              <div className={`${styles.cardFace} ${styles.cardBackRed}`} />
              <div className={`${styles.cardFace} ${styles.cardSpinBack} ${styles.cardBackRed}`} />
              <div className={`${styles.cardFace} ${styles.cardFront}`}>
                {cards && <PlayingCardFace card={cards[0]} gradId="dvtFaceDragon" />}
              </div>
            </div>
          </div>
          <div
            key={`dealt-tiger-${round.id}`}
            className={`${styles.dealtCard} ${styles.dealtCardTiger} ${migrated === round.id ? styles.dealtCardUp : ''}`}
            aria-hidden
          >
            <div className={`${styles.cardInner} ${cards ? styles.cardFlip : ''}`}>
              <div className={`${styles.cardFace} ${styles.cardBackBlue}`} />
              <div className={`${styles.cardFace} ${styles.cardSpinBack} ${styles.cardBackBlue}`} />
              <div className={`${styles.cardFace} ${styles.cardFront}`}>
                {cards && <PlayingCardFace card={cards[1]} gradId="dvtFaceTiger" />}
              </div>
            </div>
          </div>
        </>
      )}

      {/* Shown once per round as betting closes (keyed: survives spinning → finished). */}
      {dealing && round && (
        <div key={`stop-${round.id}`} className={styles.betStopBanner} role="status">
          Betting stopped, prize drawing in progress
        </div>
      )}

      {winner && cards && round && (
        <>
          <div
            key={`mascot-${round.id}`}
            className={`${styles.winMascot} ${
              winner === 'dragon' ? styles.winMascotDragon
              : winner === 'tiger' ? styles.winMascotTiger
              : styles.winMascotTie
            }`}
            aria-hidden
          />
          <div
            key={`stamp-${round.id}`}
            className={`${styles.winStamp} ${
              winner === 'dragon' ? styles.winStampDragon
              : winner === 'tiger' ? styles.winStampTiger
              : styles.winStampTie
            }`}
            role="img"
            aria-label={winner === 'tie' ? 'Tie' : `${winner} wins`}
          />
        </>
      )}

      {/* ─── Chip tray ─── */}
      <footer className={styles.footer}>
        <span className={styles.wallet} aria-label="Balance">
          <Image src="/dragon-vs-tiger/Coin.webp" alt="" width={40} height={40} />
          {balance.toLocaleString()}
        </span>
        <div className={styles.chips}>
          {CHIPS.map((c, i) => (
            <button
              key={c.v}
              type="button"
              className={`${styles.chip} ${chipIdx === i ? styles.chipSelected : ''}`}
              onClick={() => setChipIdx(i)}
              disabled={c.v > balance}
              aria-label={`Chip ${c.label}`}
            >
              <Image src={c.img} alt={c.label} width={64} height={64} />
            </button>
          ))}
        </div>
        <button
          type="button"
          className={styles.repeatBtn}
          onClick={repeatBet}
          disabled={phase !== 'betting' || !lastBet || !apiKey}
          aria-label="Repeat last bet"
        >
          <Image src="/dragon-vs-tiger/Repeat.webp" alt="Repeat" width={140} height={70} />
        </button>
        <p className={styles.steps}>
          {phase === 'loading' ? 'Connecting…' : 'Steps: Select Amount → Click the Betting Area'}
        </p>
      </footer>

      {rankingOpen && <RankingPopup slug={SLUG} onClose={closeRanking} />}

      {settingsTab && (
        <SettingsPopup tab={settingsTab} onTab={setSettingsTab} onClose={closeSettings} slug={SLUG} />
      )}

      {settleShown && (
        <div
          className={styles.settleOverlay}
          key={`settle-${settleShown.roundId}`}
          onClick={() => setSettle(null)}
          role="dialog"
          aria-label="Round settlement"
        >
          <div className={styles.settlePanel}>
            <div className={styles.settleTitle} aria-hidden />
            <div className={styles.settleRound}>Round:{settleShown.roundLabel}</div>
            <div className={styles.settleRays} aria-hidden />
            <div
              className={`${styles.settleEmblem} ${
                settleShown.winner === 'dragon' ? styles.settleEmblemDragon
                : settleShown.winner === 'tiger' ? styles.settleEmblemTiger
                : styles.settleEmblemTie
              }`}
              role="img"
              aria-label={`${settleShown.winner} wins`}
            />
            <div className={styles.settleVictors}>
              <span className={styles.settleDividerL} aria-hidden />
              The top victors of this round
              <span className={styles.settleDividerR} aria-hidden />
            </div>
            {([
              { rank: 2, col: styles.settleColLeft, frame: styles.settleFrameSilver },
              { rank: 1, col: styles.settleColMid, frame: styles.settleFrameGold },
              { rank: 3, col: styles.settleColRight, frame: styles.settleFrameBronze },
            ] as const).map(({ rank, col, frame }) => {
              const v = settleShown.top?.[rank - 1];
              return (
                <div key={rank} className={`${styles.settleVictor} ${col}`}>
                  <div className={`${styles.settleFrame} ${frame}`}>
                    {v && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        className={styles.settleAvatar}
                        src={v.avatar || '/dragon-vs-tiger/Avatar.webp'}
                        alt=""
                        onError={(e) => { e.currentTarget.src = '/dragon-vs-tiger/Avatar.webp'; }}
                      />
                    )}
                    <span className={styles.settleName}>{v?.name ?? ''}</span>
                  </div>
                  <div className={styles.settleWinRow}>
                    <span className={styles.settleLabel}>Win</span>
                    <span className={styles.settleValue}>{v ? fmtK(v.win) : ''}</span>
                  </div>
                </div>
              );
            })}
            <div className={styles.settleFooter}>
              <div className={styles.settleMeRing}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  className={styles.settleMeAvatar}
                  src={me.avatar || '/dragon-vs-tiger/Avatar.webp'}
                  alt=""
                  onError={(e) => { e.currentTarget.src = '/dragon-vs-tiger/Avatar.webp'; }}
                />
              </div>
              <span className={styles.settleMeName}>{me.name}</span>
              <div className={styles.settleMeStats}>
                <span className={styles.settleLabel}>Bet</span>
                <span className={styles.settleValue}>{fmtK(settleShown.myBet)}</span>
                <span className={styles.settleLabel}>Win</span>
                <span className={styles.settleValue}>{fmtK(settleShown.myWin)}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {toast && <div className={styles.toast}>{toast}</div>}
    </div>
  );
}
