'use client';

import Image from 'next/image';
import { useCallback, useEffect, useRef, useState } from 'react';
import styles from './dragon-vs-tiger.module.css';
import { bootstrapPlayerSession } from '@/lib/bootstrapPlayerSession';
import { ClockSync } from '@/lib/clockSync';
import {
  fetchGameRound,
  fetchMe,
  fetchRecentResults,
  getStoredApiKey,
  placeGameBet,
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
 * Given a winner side, pick a card pair that matches it deterministically
 * from the round id, so every client animates the same reveal.
 */
/** Pip positions (col, row on a 3×7 grid centered on the card face). */
const PIP_LAYOUTS: Record<string, Array<[number, number]>> = {
  A: [[2, 4]],
  '2': [[2, 2], [2, 6]],
  '3': [[2, 2], [2, 4], [2, 6]],
  '4': [[1, 2], [3, 2], [1, 6], [3, 6]],
  '5': [[1, 2], [3, 2], [2, 4], [1, 6], [3, 6]],
  '6': [[1, 2], [3, 2], [1, 4], [3, 4], [1, 6], [3, 6]],
  '7': [[1, 2], [3, 2], [2, 3], [1, 4], [3, 4], [1, 6], [3, 6]],
  '8': [[1, 2], [3, 2], [2, 3], [1, 4], [3, 4], [2, 5], [1, 6], [3, 6]],
  '9': [[1, 2], [3, 2], [1, 3.5], [3, 3.5], [2, 4], [1, 4.5], [3, 4.5], [1, 6], [3, 6]],
  '10': [
    [1, 2], [3, 2], [2, 2.75], [1, 3.5], [3, 3.5],
    [1, 4.5], [3, 4.5], [2, 5.25], [1, 6], [3, 6],
  ],
};

function PlayingCardFace({ card }: { card: Card }) {
  const isRed = card.suit === '♥' || card.suit === '♦';
  const faceCls = `${styles.pcf} ${isRed ? styles.pcfRed : styles.pcfBlack}`;
  const isCourt = card.rank === 'J' || card.rank === 'Q' || card.rank === 'K';
  const pips = PIP_LAYOUTS[card.rank] ?? null;
  return (
    <div className={faceCls}>
      <div className={`${styles.pcfCorner} ${styles.pcfCornerTL}`}>
        <span className={styles.pcfCornerRank}>{card.rank}</span>
        <span className={styles.pcfCornerSuit}>{card.suit}</span>
      </div>
      <div className={styles.pcfBody}>
        {card.rank === 'A' ? (
          <span className={styles.pcfBigSuit}>{card.suit}</span>
        ) : isCourt ? (
          <span className={styles.pcfCourt}>{card.rank}</span>
        ) : pips ? (
          <div className={styles.pcfPips}>
            {pips.map(([col, row], i) => (
              <span
                key={i}
                className={`${styles.pcfPip} ${row > 4 ? styles.pcfPipFlip : ''}`}
                style={{ left: `${(col / 4) * 100}%`, top: `${(row / 8) * 100}%` }}
              >
                {card.suit}
              </span>
            ))}
          </div>
        ) : null}
      </div>
      <div className={`${styles.pcfCorner} ${styles.pcfCornerBR}`}>
        <span className={styles.pcfCornerRank}>{card.rank}</span>
        <span className={styles.pcfCornerSuit}>{card.suit}</span>
      </div>
    </div>
  );
}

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
  const [toast, setToast] = useState<string | null>(null);
  const [online, setOnline] = useState(false);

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
      if (prev && prev.id === next.id) {
        const rank = (r: RoundRow) =>
          r.status === 'betting' ? 0 : r.winner_result ? 2 : 1;
        if (rank(next) < rank(prev)) return;
      }
      if (!prev || prev.id !== next.id) {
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
          const mult = w === 'tie' ? 45 : 2;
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

  // Boot
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const s = await bootstrapPlayerSession(SLUG);
      if (cancelled) return;
      setApiKey(s.apiKey);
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
        clockRef.current.sample(sentAt, Date.now(), res.data.server_now);
        applyRound(toRound(res.data.round));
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
      if (!r) return setTick(0);
      const endIso =
        r.status === 'betting'
          ? r.betting_ends_at
          : r.status === 'spinning'
            ? r.spinning_ends_at ?? r.round_ends_at
            : null;
      if (!endIso) return setTick(0);
      const end = Date.parse(endIso);
      const left = Math.max(0, Math.ceil((end - clockRef.current.serverNow()) / 1000));
      setTick(left);
    }, 200);
    return () => window.clearInterval(id);
  }, []);

  // Recent results — used only to keep the server-known history warm for a
  // later popup; not rendered yet.
  useEffect(() => {
    if (!apiKey) return;
    void fetchRecentResults(SLUG);
  }, [apiKey, round?.winner_result]);

  const phase = phaseOf(round);

  const placeBet = useCallback(
    async (side: Side) => {
      if (phase !== 'betting' || !round) return;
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
    [phase, round, apiKey, chipIdx, balance, showToast],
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
  const cards =
    winner && round ? cardsForRound(round.id, winner) : null;

  const activeBetTotal =
    myBet && round && myBet.roundId === round.id
      ? myBet.dragon + myBet.tie + myBet.tiger
      : 0;

  return (
    <div className={styles.root}>
      {/* ─── TOP ─── */}
      <header className={styles.top}>
        <button className={styles.iconBtn} aria-label="Back" onClick={() => window.history.back()}>
          <Image src="/dragon-vs-tiger/Back.webp" alt="" width={56} height={56} />
        </button>
        <button className={styles.iconBtn} aria-label="Players">
          <Image src="/dragon-vs-tiger/Players.webp" alt="" width={56} height={56} />
        </button>
        <div className={styles.top5}>
          <Image src="/dragon-vs-tiger/Top5.webp" alt="Top 5 players" width={420} height={160} />
        </div>
        <button className={styles.iconBtn} aria-label="Records">
          <Image src="/dragon-vs-tiger/Records.webp" alt="" width={56} height={56} />
        </button>
        <button className={styles.iconBtn} aria-label="Help">
          <Image src="/dragon-vs-tiger/Help.webp" alt="" width={56} height={56} />
        </button>
      </header>

      <div className={styles.walletRow}>
        {!online && <span className={styles.offlineDot} aria-label="offline" />}
        <span className={styles.wallet}>
          <Image src="/dragon-vs-tiger/Coin.webp" alt="" width={22} height={22} />
          {balance.toLocaleString()}
        </span>
      </div>

      {/* ─── Arena ─── */}
      <section className={styles.arena}>
        <div className={styles.cardCol}>
          <div
            className={`${styles.cardWrap} ${phase !== 'betting' && phase !== 'loading' ? styles.cardWrapDealt : ''}`}
            aria-label="Dragon card"
          >
            <div className={`${styles.cardInner} ${cards ? styles.cardFlip : ''}`}>
              <div className={`${styles.cardFace} ${styles.cardBackRed}`} aria-hidden />
              <div className={`${styles.cardFace} ${styles.cardFront} ${styles.cardFrontRed}`}>
                {cards && <PlayingCardFace card={cards[0]} />}
              </div>
            </div>
          </div>
          <div className={`${styles.tray} ${styles.trayRed}`} aria-hidden />
        </div>
        <div className={styles.vsCol}>
          {phase === 'betting' && (
            <span className={styles.countdown}>Betting · {tick}s</span>
          )}
          {phase === 'spinning' && (
            <span className={styles.countdown}>Revealing · {tick}s</span>
          )}
          {phase === 'finished' && round && (
            <span className={styles.countdown}>Next round · {tick}s</span>
          )}
          <div className={styles.vsWrap} aria-label="VS" />
        </div>
        <div className={styles.cardCol}>
          <div
            className={`${styles.cardWrap} ${phase !== 'betting' && phase !== 'loading' ? styles.cardWrapDealt : ''}`}
            aria-label="Tiger card"
          >
            <div className={`${styles.cardInner} ${cards ? styles.cardFlip : ''}`}>
              <div className={`${styles.cardFace} ${styles.cardBackBlue}`} aria-hidden />
              <div className={`${styles.cardFace} ${styles.cardFront} ${styles.cardFrontBlue}`}>
                {cards && <PlayingCardFace card={cards[1]} />}
              </div>
            </div>
          </div>
          <div className={`${styles.tray} ${styles.trayBlue}`} aria-hidden />
        </div>
      </section>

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
              className={`${styles.area} ${bgCls} ${isWin ? styles.areaWin : ''} ${isLose ? styles.areaDim : ''}`}
              onClick={() => placeBet(side)}
              disabled={phase !== 'betting' || !apiKey}
              aria-label={side}
            >
              {mine > 0 && (
                <div className={styles.areaChipStack}>
                  <Image
                    src={CHIPS[chipIdx].img}
                    alt=""
                    width={48}
                    height={48}
                    className={styles.areaChip}
                  />
                  <span className={styles.areaMe}>Me: {mine.toLocaleString()}</span>
                </div>
              )}
            </button>
          );
        })}
      </section>

      {winner && phase !== 'betting' && (
        <div
          className={`${styles.outcome} ${
            winner === 'dragon' ? styles.outcomeDragon
            : winner === 'tiger' ? styles.outcomeTiger
            : styles.outcomeTie
          }`}
        >
          {winner === 'tie' ? 'TIE · x45' : `${winner.toUpperCase()} WINS · x2`}
        </div>
      )}

      {/* ─── Chip tray ─── */}
      <footer className={styles.footer}>
        <button className={styles.starBtn} aria-label="Favorites">
          <Image src="/dragon-vs-tiger/Leaderboard_Base.webp" alt="" width={60} height={60} />
        </button>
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
      </footer>

      <p className={styles.steps}>
        {phase === 'loading' ? 'Connecting…'
          : phase === 'betting' ? `Steps: Select Amount → Click the Betting Area${activeBetTotal > 0 ? `  ·  Total ${activeBetTotal.toLocaleString()}` : ''}`
          : phase === 'spinning' ? 'Dealing cards…'
          : 'Round over.'}
      </p>

      {toast && <div className={styles.toast}>{toast}</div>}
    </div>
  );
}
