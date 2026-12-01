'use client';

import {
  RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { GamePlayerAvatar } from '@/components/GamePlayerAvatar';
import {
  BET_OPTIONS,
  CARD_BACK_SRC,
  CHIPS,
  canPlaceBets,
  cardAssetPath,
  dealPartyHands,
  formatChip,
  optionById,
  resolveWinnerOptionId,
  RoundAnimationController,
  type PlayingCard,
  type RoundAnimSnapshot,
  type RoundUiPhase,
} from '@/lib/teen-patti-phaser/config';
import type {
  ControllerEvents,
  GameRound,
  RoundTopWinner,
  TableChip,
  TeenPattiController,
} from '@/lib/teen-patti-phaser/TeenPattiController';
import styles from './teen-patti.module.css';

/** Index-based pile layout — each chip visibly separate (reference 1K piles). */
function chipScatter(index: number): { ox: number; oy: number } {
  // Cap visual pile so 20×1K does not become an unreadable blob.
  const i = Math.min(index, 11);
  const col = i % 4;
  const row = Math.floor(i / 4);
  // Wider horizontal gaps + short rows so coins read as separate discs.
  const ox = (col - 1.5) * 0.95 + (row % 2 === 0 ? -0.06 : 0.22);
  const oy = row * 0.42 + (col % 2) * 0.06;
  return { ox, oy };
}

type RuleMiniCard = { r: string; s: 'S' | 'H' | 'D' | 'C' };

const SUIT_GLYPH: Record<RuleMiniCard['s'], string> = {
  S: '♠',
  H: '♥',
  D: '♦',
  C: '♣',
};

/** Hand-type examples matching the reference Game Rules sheet. */
const RULE_HAND_TYPES: { title: string; hands: RuleMiniCard[][] }[] = [
  {
    title: 'Three of a Kind',
    hands: [
      [
        { r: 'A', s: 'S' },
        { r: 'A', s: 'H' },
        { r: 'A', s: 'C' },
      ],
      [
        { r: 'K', s: 'S' },
        { r: 'K', s: 'H' },
        { r: 'K', s: 'C' },
      ],
      [
        { r: '2', s: 'S' },
        { r: '2', s: 'H' },
        { r: '2', s: 'C' },
      ],
    ],
  },
  {
    title: 'Flush Straight',
    hands: [
      [
        { r: 'A', s: 'S' },
        { r: 'K', s: 'S' },
        { r: 'Q', s: 'S' },
      ],
      [
        { r: 'A', s: 'S' },
        { r: '2', s: 'S' },
        { r: '3', s: 'S' },
      ],
      [
        { r: 'K', s: 'D' },
        { r: 'Q', s: 'D' },
        { r: 'J', s: 'D' },
      ],
      [
        { r: '4', s: 'D' },
        { r: '3', s: 'D' },
        { r: '2', s: 'D' },
      ],
    ],
  },
  {
    title: 'Straight',
    hands: [
      [
        { r: 'A', s: 'S' },
        { r: 'K', s: 'C' },
        { r: 'Q', s: 'H' },
      ],
      [
        { r: 'A', s: 'S' },
        { r: '2', s: 'D' },
        { r: '3', s: 'H' },
      ],
      [
        { r: 'K', s: 'S' },
        { r: 'Q', s: 'D' },
        { r: 'J', s: 'H' },
      ],
      [
        { r: '4', s: 'D' },
        { r: '3', s: 'D' },
        { r: '2', s: 'H' },
      ],
    ],
  },
  {
    title: 'Flush',
    hands: [
      [
        { r: 'A', s: 'S' },
        { r: 'K', s: 'S' },
        { r: 'J', s: 'S' },
      ],
      [
        { r: 'A', s: 'H' },
        { r: 'K', s: 'H' },
        { r: 'J', s: 'H' },
      ],
      [
        { r: '5', s: 'D' },
        { r: '3', s: 'D' },
        { r: '2', s: 'D' },
      ],
    ],
  },
  {
    title: 'Pair',
    hands: [
      [
        { r: 'A', s: 'S' },
        { r: 'A', s: 'H' },
        { r: 'K', s: 'S' },
      ],
      [
        { r: 'A', s: 'S' },
        { r: 'A', s: 'H' },
        { r: 'K', s: 'H' },
      ],
      [
        { r: '3', s: 'D' },
        { r: '2', s: 'S' },
        { r: '2', s: 'D' },
      ],
    ],
  },
];

function RuleCardFace({ card }: { card: RuleMiniCard }) {
  const red = card.s === 'H' || card.s === 'D';
  return (
    <span
      className={`${styles.ruleMiniCard} ${
        red ? styles.ruleMiniCardRed : styles.ruleMiniCardBlack
      }`}
      aria-label={`${card.r}${SUIT_GLYPH[card.s]}`}
    >
      <span className={styles.ruleMiniRank}>{card.r}</span>
      <span className={styles.ruleMiniSuit}>{SUIT_GLYPH[card.s]}</span>
    </span>
  );
}

/** Pin modals to the visible scaled game stage (fixes side-drift under transform). */
function StagePortal({
  stageEl,
  children,
}: {
  stageEl: HTMLElement | null;
  children: ReactNode;
}) {
  const [box, setBox] = useState<{
    top: number;
    left: number;
    width: number;
    height: number;
  } | null>(null);

  useLayoutEffect(() => {
    if (!stageEl) return;
    const sync = () => {
      const r = stageEl.getBoundingClientRect();
      setBox({
        top: r.top,
        left: r.left,
        width: r.width,
        height: r.height,
      });
    };
    sync();
    window.addEventListener('resize', sync);
    window.addEventListener('scroll', sync, true);
    const ro = new ResizeObserver(sync);
    ro.observe(stageEl);
    return () => {
      window.removeEventListener('resize', sync);
      window.removeEventListener('scroll', sync, true);
      ro.disconnect();
    };
  }, [stageEl]);

  if (!box || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={styles.stagePortal}
      style={{
        top: box.top,
        left: box.left,
        width: box.width,
        height: box.height,
      }}
    >
      {children}
    </div>,
    document.body,
  );
}

type FlyingChip = {
  id: string;
  src: string;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  /** Collect-to-people vs bet-place flight. */
  kind?: 'bet' | 'collect';
};

type Props = {
  controller: TeenPattiController | null;
  canvasHostRef: RefObject<HTMLDivElement | null>;
};

export function TeenPattiHud({ controller, canvasHostRef }: Props) {
  const [balance, setBalance] = useState(0);
  const [round, setRound] = useState<GameRound | null>(null);
  const [selectedChip, setSelectedChip] = useState(1000);
  const [toast, setToast] = useState<string | null>(null);
  const [startBetting, setStartBetting] = useState(false);
  const [result, setResult] = useState<ControllerEvents['spinComplete'] | null>(
    null,
  );
  const [spinning, setSpinning] = useState(false);
  const [muted, setMuted] = useState(false);
  const [topScorers, setTopScorers] = useState<RoundTopWinner[]>([]);
  const [liveBettors, setLiveBettors] = useState<RoundTopWinner[]>([]);
  const [tableChips, setTableChips] = useState<Record<string, TableChip[]>>(
    {},
  );
  const [lastWinnerId, setLastWinnerId] = useState<string | null>(null);
  const [myBets, setMyBets] = useState<Record<string, number>>({});
  const [optionPots, setOptionPots] = useState<Record<string, number>>({});
  const [countdown, setCountdown] = useState(0);
  const [flyingChips, setFlyingChips] = useState<FlyingChip[]>([]);
  const [animSnap, setAnimSnap] = useState<RoundAnimSnapshot | null>(null);
  const [handWinnerId, setHandWinnerId] = useState<string | null>(null);
  const [rankingOpen, setRankingOpen] = useState(false);
  const [rankingBoard, setRankingBoard] = useState<RoundTopWinner[]>([]);
  const [rankingLoading, setRankingLoading] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [rulesTab, setRulesTab] = useState<'records' | 'rules'>('rules');
  const [winPopup, setWinPopup] = useState<ControllerEvents['spinComplete'] | null>(
    null,
  );
  const [winPopupSecs, setWinPopupSecs] = useState(0);
  const [winCount, setWinCount] = useState(0);
  const [canRepeat, setCanRepeat] = useState(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const hudRef = useRef<HTMLDivElement | null>(null);
  const [stageEl, setStageEl] = useState<HTMLElement | null>(null);
  const chipBtnRefs = useRef<Record<number, HTMLButtonElement | null>>({});
  const panelRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const peopleBtnRef = useRef<HTMLButtonElement | null>(null);
  const lastRoundIdRef = useRef<string | null>(null);
  const animCtrlRef = useRef<RoundAnimationController | null>(null);
  const prevAnimPhaseRef = useRef<RoundUiPhase | null>(null);
  const chipsCollectedRef = useRef(false);
  const tableChipsRef = useRef(tableChips);
  tableChipsRef.current = tableChips;
  const pendingResultRef = useRef<ControllerEvents['spinComplete'] | null>(
    null,
  );
  const winPopupTimerRef = useRef<number | null>(null);
  const showWinRef = useRef<(payload: ControllerEvents['spinComplete']) => void>(
    () => {},
  );
  showWinRef.current = (payload) => {
    if (!payload || payload.winCoins <= 0) return;
    pendingResultRef.current = null;
    if (winPopupTimerRef.current) window.clearTimeout(winPopupTimerRef.current);
    setResult(payload);
    setWinPopup(payload);
    winPopupTimerRef.current = window.setTimeout(() => {
      setResult(null);
      setWinPopup(null);
      winPopupTimerRef.current = null;
    }, 2200);
  };

  if (!animCtrlRef.current) {
    animCtrlRef.current = new RoundAnimationController(
      BET_OPTIONS.map((o) => o.id),
    );
  }

  useLayoutEffect(() => {
    setStageEl(hudRef.current?.parentElement ?? null);
  }, []);

  useEffect(() => {
    const ctrl = animCtrlRef.current;
    if (!ctrl) return;
    return ctrl.subscribe((snap) => {
      setAnimSnap(snap);
      setHandWinnerId(snap.handWinnerPanelId);
      const prevPhase = prevAnimPhaseRef.current;
      const winnerOn =
        snap.phase === 'RESULT' || snap.phase === 'WINNER_HIGHLIGHT';
      if (winnerOn && prevPhase !== snap.phase && pendingResultRef.current) {
        showWinRef.current(pendingResultRef.current);
      }
      if (
        prevPhase === 'WINNER_HIGHLIGHT' &&
        (snap.phase === 'SELECTING' ||
          snap.phase === 'WAITING' ||
          snap.phase === 'RESET')
      ) {
        setStartBetting(true);
        window.setTimeout(() => setStartBetting(false), 1600);
        // Celebration done — safe to drop prior-round You/POT/chips.
        setMyBets({});
        setOptionPots({});
        setTableChips({});
        setLiveBettors([]);
        // Popup should already be up with the gold frame. If the payout
        // arrived late, show it now instead of waiting another round.
        const pending = pendingResultRef.current;
        if (pending && pending.winCoins > 0) {
          showWinRef.current(pending);
        }
      }
      prevAnimPhaseRef.current = snap.phase;
    });
  }, []);

  const startReveal = useCallback(
    (input: {
      roundId: string;
      settlementWinnerId: string | null;
      spinningStartedAt: number;
      spinningEndsAt: number | null;
      now?: number;
    }) => {
      const hands = dealPartyHands(input.roundId, input.settlementWinnerId);
      animCtrlRef.current?.onSpinningRound({
        roundId: input.roundId,
        settlementWinnerId: input.settlementWinnerId,
        hands,
        spinningStartedAt: input.spinningStartedAt,
        spinningEndsAt: input.spinningEndsAt,
        now: input.now ?? Date.now(),
      });
    },
    [],
  );

  useEffect(() => {
    if (!controller) return;
    setBalance(controller.balance);
    setSelectedChip(controller.selectedChip);
    setRound(controller.currentRound);
    setMuted(controller.isMuted);
    setMyBets({ ...controller.currentBets });
    setOptionPots({ ...controller.allBets });
    setTableChips({ ...controller.tableChips });
    setLiveBettors([...controller.liveBettors]);
    setSpinning(controller.isSpinning);

    const liveRound = controller.currentRound;
    if (liveRound?.id && liveRound.status === 'spinning' && liveRound.winner_result) {
      const wid =
        resolveWinnerOptionId(liveRound.winner_result) ||
        liveRound.winner_result;
      setLastWinnerId(wid);
      const ends = liveRound.spinning_ends_at
        ? Date.parse(liveRound.spinning_ends_at)
        : NaN;
      const now = Date.now();
      // teen_patti spinning_seconds ≈ 10 (fast profile).
      const started = Number.isFinite(ends) ? ends - 10_000 : now;
      startReveal({
        roundId: liveRound.id,
        settlementWinnerId: wid,
        spinningStartedAt: started,
        spinningEndsAt: Number.isFinite(ends) ? ends : null,
        now,
      });
    } else if (liveRound?.id && liveRound.status === 'betting') {
      animCtrlRef.current?.onBettingRound({
        roundId: liveRound.id,
        countdown: controller.currentRound ? 15 : 0,
      });
    }

    const offs = [
      controller.on('balance', setBalance),
      controller.on('round', (r) => {
        setRound(r);
        if (r?.id && r.id !== lastRoundIdRef.current) {
          lastRoundIdRef.current = r.id;
          if (r.status === 'betting') {
            animCtrlRef.current?.onBettingRound({
              roundId: r.id,
              countdown: 15,
            });
            if (!animCtrlRef.current?.snapshot().celebrationActive) {
              setResult(null);
            }
          }
        }
        if (r?.winner_result) {
          setLastWinnerId(
            resolveWinnerOptionId(r.winner_result) || r.winner_result,
          );
        }
      }),
      controller.on('selectedChip', setSelectedChip),
      controller.on('muted', setMuted),
      controller.on('bets', setMyBets),
      controller.on('optionPots', setOptionPots),
      controller.on('tableChips', setTableChips),
      controller.on('liveBettors', setLiveBettors),
      controller.on('countdown', (c) => {
        setCountdown(c);
        const r = controller.currentRound;
        const anim = animCtrlRef.current;
        if (r?.id && r.status === 'betting' && anim) {
          // Avoid resetting timers every tick; only sync SELECTING/LOCKED.
          const snap = anim.snapshot();
          if (snap.celebrationActive) {
            anim.onBettingRound({ roundId: r.id, countdown: c });
            return;
          }
          const want: RoundUiPhase =
            c > 0 && c <= 1 ? 'LOCKED' : c <= 0 ? 'LOCKED' : 'SELECTING';
          if (snap.phase !== want || snap.roundId !== r.id) {
            anim.onBettingRound({ roundId: r.id, countdown: c });
          }
        }
      }),
      controller.on('toast', (msg) => {
        setToast(msg);
        window.setTimeout(() => setToast(null), 2200);
      }),
      controller.on('startBetting', () => {
        setSpinning(false);
        if (animCtrlRef.current?.snapshot().celebrationActive) {
          return;
        }
        setStartBetting(true);
        setResult(null);
        setWinPopup(null);
        setMyBets({});
        setOptionPots({});
        setTableChips({});
        setLiveBettors([]);
        window.setTimeout(() => setStartBetting(false), 1600);
      }),
      controller.on('spinStart', (payload) => {
        setSpinning(true);
        setResult(null);
        setCanRepeat(
          Object.values(controller.lastPlacedBets).some((a) => a > 0),
        );
        const wid =
          resolveWinnerOptionId(payload.winnerId) || payload.winnerId;
        setLastWinnerId(wid);
        startReveal({
          roundId: payload.roundId,
          settlementWinnerId: wid,
          spinningStartedAt: payload.spinningStartedAt ?? Date.now(),
          spinningEndsAt: payload.spinningEndsAt ?? null,
        });
      }),
      controller.on('spinComplete', (payload) => {
        setSpinning(false);
        setLastWinnerId(
          resolveWinnerOptionId(payload.winnerId) || payload.winnerId,
        );
        if (payload.topWinners?.length) {
          setTopScorers(payload.topWinners.slice(0, 6));
        }
        // Show with the gold frame. Don't wait for the frame to finish.
        const snap = animCtrlRef.current?.snapshot();
        const winnerOn =
          snap?.phase === 'RESULT' || snap?.phase === 'WINNER_HIGHLIGHT';
        if (winnerOn) showWinRef.current(payload);
        else pendingResultRef.current = payload;
      }),
      controller.on('bettingCleared', () => {
        setSpinning(false);
        // Keep You/POT/chips visible through gold-frame celebration.
        if (animCtrlRef.current?.snapshot().celebrationActive) return;
        setMyBets({});
        setOptionPots({});
        setTableChips({});
        setLiveBettors([]);
      }),
      controller.on('ready', (payload) => {
        setBalance(payload.balance);
        setRound(payload.round);
        setMyBets({ ...controller.currentBets });
        setOptionPots({ ...controller.allBets });
        setTableChips({ ...controller.tableChips });
        setLiveBettors([...controller.liveBettors]);
        setSpinning(controller.isSpinning);
        lastRoundIdRef.current = payload.round?.id ?? null;
        if (payload.round?.status === 'spinning' && payload.round.winner_result) {
          const wid =
            resolveWinnerOptionId(payload.round.winner_result) ||
            payload.round.winner_result;
          setLastWinnerId(wid);
          const ends = payload.round.spinning_ends_at
            ? Date.parse(payload.round.spinning_ends_at)
            : NaN;
          const now = Date.now();
          // teen_patti spinning_seconds ≈ 10 (fast profile).
          const started = Number.isFinite(ends) ? ends - 10_000 : now;
          startReveal({
            roundId: payload.round.id!,
            settlementWinnerId: wid,
            spinningStartedAt: started,
            spinningEndsAt: Number.isFinite(ends) ? ends : null,
            now,
          });
        } else if (payload.round?.status === 'betting' && payload.round.id) {
          animCtrlRef.current?.onBettingRound({
            roundId: payload.round.id,
            countdown: 15,
          });
        }
      }),
    ];
    return () => offs.forEach((off) => off());
  }, [controller, startReveal]);

  const phase: RoundUiPhase = animSnap?.phase ?? 'WAITING';
  const celebrationActive = !!animSnap?.celebrationActive;
  const flippedMask = animSnap?.flippedMask ?? {};
  const showRibbons = !!animSnap?.showRibbons;
  const resultRoundId = animSnap?.resultRoundId ?? null;
  const flipMs = animCtrlRef.current?.flipMs ?? 400;

  const showCards =
    phase === 'SELECTING' ||
    phase === 'LOCKED' ||
    phase === 'REVEALING' ||
    phase === 'COMPARING' ||
    phase === 'RESULT' ||
    phase === 'WINNER_HIGHLIGHT' ||
    (round?.status === 'betting' && countdown > 0);

  const hands: Record<string, PlayingCard[]> | null = useMemo(() => {
    const handRoundId =
      (celebrationActive && resultRoundId) || round?.id || null;
    if (!handRoundId) return null;
    if (
      phase === 'REVEALING' ||
      phase === 'COMPARING' ||
      phase === 'RESULT' ||
      phase === 'WINNER_HIGHLIGHT' ||
      phase === 'LOCKED' ||
      phase === 'SELECTING' ||
      showCards
    ) {
      return dealPartyHands(handRoundId, animSnap?.settlementWinnerId);
    }
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [round?.id, phase, showCards, celebrationActive, resultRoundId, animSnap?.settlementWinnerId]);

  const bettingAllowed = canPlaceBets(phase) && !celebrationActive;

  const spawnChipFly = useCallback(
    (optionId: string, amount: number) => {
      const chipEl =
        chipBtnRefs.current[amount] || chipBtnRefs.current[selectedChip];
      const panelEl = panelRefs.current[optionId];
      const stage = stageRef.current;
      if (!chipEl || !panelEl || !stage) return;
      const stageBox = stage.getBoundingClientRect();
      const from = chipEl.getBoundingClientRect();
      const to = panelEl.getBoundingClientRect();
      const chip =
        CHIPS.find((c) => c.amount === amount) ||
        CHIPS.find((c) => c.amount === selectedChip) ||
        CHIPS[0];
      const id = `fly-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setFlyingChips((prev) => [
        ...prev,
        {
          id,
          src: chip.image,
          kind: 'bet',
          fromX: from.left + from.width / 2 - stageBox.left,
          fromY: from.top + from.height / 2 - stageBox.top,
          toX: to.left + to.width / 2 - stageBox.left + (Math.random() - 0.5) * 28,
          toY: to.top + to.height * 0.62 - stageBox.top + (Math.random() - 0.5) * 12,
        },
      ]);
      window.setTimeout(() => {
        setFlyingChips((prev) => prev.filter((f) => f.id !== id));
      }, 380);
    },
    [selectedChip],
  );

  /** Table chips → people button, then vanish (reference win settle). */
  const collectChipsToPeople = useCallback(
    (chips: Record<string, TableChip[]>) => {
      const stage = stageRef.current;
      const people = peopleBtnRef.current;
      if (!stage || !people) {
        setTableChips({});
        return;
      }
      const stageBox = stage.getBoundingClientRect();
      const dest = people.getBoundingClientRect();
      const toX = dest.left + dest.width / 2 - stageBox.left;
      const toY = dest.top + dest.height / 2 - stageBox.top;
      const flies: FlyingChip[] = [];
      let delay = 0;
      for (const [optId, pieces] of Object.entries(chips)) {
        const panel = panelRefs.current[optId];
        const box = panel?.getBoundingClientRect();
        const slice = pieces.slice(0, 12);
        slice.forEach((piece, i) => {
          const id = `collect-${piece.id}-${i}-${Date.now()}`;
          const ox = (i % 4 - 1.5) * 14;
          const oy = Math.floor(i / 4) * 10;
          flies.push({
            id,
            src: piece.src,
            kind: 'collect',
            fromX: box
              ? box.left + box.width / 2 - stageBox.left + ox
              : toX,
            fromY: box
              ? box.top + box.height * 0.68 - stageBox.top + oy
              : toY,
            toX: toX + (Math.random() - 0.5) * 12,
            toY: toY + (Math.random() - 0.5) * 12,
          });
          delay = Math.max(delay, 80 + i * 35);
        });
      }
      if (flies.length === 0) {
        setTableChips({});
        return;
      }
      setTableChips({});
      setFlyingChips((prev) => [...prev, ...flies]);
      window.setTimeout(() => {
        setFlyingChips((prev) =>
          prev.filter((f) => !flies.some((x) => x.id === f.id)),
        );
      }, 560 + delay);
    },
    [],
  );

  const onBet = useCallback(
    (optionId: string) => {
      if (!controller || !bettingAllowed) return;
      if (round?.id && lastRoundIdRef.current && round.id !== lastRoundIdRef.current) {
        return;
      }
      // Fly starts from controller `chipPlaced` only after bet is accepted.
      controller.placeBetOnOption(optionId);
    },
    [controller, bettingAllowed, round?.id],
  );

  useEffect(() => {
    if (!controller) return;
    return controller.on('chipPlaced', ({ optionId, amount }) => {
      spawnChipFly(optionId, amount);
    });
  }, [controller, spawnChipFly]);

  // After gold-frame result — fly table chips up into the people button.
  // Do NOT collect on COMPARING/REVEALING — chips must stay on the panel
  // until the winner is shown (user report: 10K vanished after a few seconds).
  useEffect(() => {
    if (phase === 'SELECTING' || phase === 'WAITING' || phase === 'RESET') {
      chipsCollectedRef.current = false;
      return;
    }
    if (phase !== 'RESULT' && phase !== 'WINNER_HIGHLIGHT') return;
    if (chipsCollectedRef.current) return;
    if (Object.keys(tableChipsRef.current).length === 0) return;
    chipsCollectedRef.current = true;
    collectChipsToPeople(tableChipsRef.current);
  }, [phase, collectChipsToPeople]);

  // Pro win modal: fanfare + coin SFX, countdown, amount count-up.
  useEffect(() => {
    if (!winPopup || winPopup.winCoins <= 0) {
      setWinPopupSecs(0);
      setWinCount(0);
      return;
    }
    const total = Math.max(1, Math.floor(winPopup.winCoins));
    setWinCount(0);
    setWinPopupSecs(3);
    controller?.playSound('/teen-patti/sounds/win_fanfare.mp3');
    const coinDelay = window.setTimeout(() => {
      controller?.playSound('/teen-patti/sounds/win_coins.mp3');
    }, 200);

    const start = performance.now();
    const dur = 780;
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / dur);
      const eased = 1 - (1 - t) ** 3;
      setWinCount(Math.round(total * eased));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    const timer = window.setInterval(() => {
      setWinPopupSecs((s) => Math.max(0, s - 1));
    }, 1000);

    return () => {
      window.clearTimeout(coinDelay);
      window.clearInterval(timer);
      cancelAnimationFrame(raf);
    };
  }, [winPopup, controller]);

  const roundLabel =
    round?.round_number != null ? `NO.${round.round_number}` : null;

  const showGuessingOverlay = phase === 'SELECTING' || phase === 'LOCKED';
  const showRank = showRibbons;
  // Money / gold-frame truth = server settlement. Hand eval can diverge from
  // dealPartyHands vs winner_result — never frame the unpaid panel.
  const settlementWinnerId = animSnap?.settlementWinnerId ?? null;
  const displayWinnerId =
    resolveWinnerOptionId(settlementWinnerId) ||
    settlementWinnerId ||
    handWinnerId;
  // Sticky badge winner — stays until the next round's winner replaces it.
  const badgeWinnerId =
    lastWinnerId ||
    resolveWinnerOptionId(settlementWinnerId) ||
    settlementWinnerId ||
    handWinnerId;
  const badgeWinnerOpt = badgeWinnerId ? optionById(badgeWinnerId) : null;

  return (
    <>
      <div className={styles.hud} ref={hudRef}>
        <div ref={canvasHostRef} className={styles.canvasHost} />

        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/teen-patti/logo.webp?v=3"
          alt="Teen Patti"
          className={styles.logo}
          draggable={false}
        />

        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/teen-patti/thermoce.webp?v=2"
          alt=""
          className={styles.thermoce}
          draggable={false}
        />

        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/teen-patti/guldast.webp?v=4"
          alt=""
          className={styles.guldast}
          draggable={false}
        />

        {roundLabel && (
          <div className={styles.roundNo} aria-label={roundLabel}>
            {roundLabel}
          </div>
        )}

        <div
          className={styles.newBadge}
          aria-label={
            badgeWinnerOpt
              ? `Last winner ${badgeWinnerOpt.panelTitle}`
              : 'New'
          }
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/teen-patti/rezalt.webp?v=3"
            alt=""
            className={styles.newBadgeArt}
            draggable={false}
          />
          {badgeWinnerOpt?.dessertImage ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={badgeWinnerId || 'winner'}
              src={badgeWinnerOpt.dessertImage}
              alt=""
              className={styles.newBadgeWinnerImg}
              draggable={false}
            />
          ) : (
            <span className={styles.newBadgeText}>NEW</span>
          )}
        </div>

        <div
          className={styles.topScorer}
          aria-label={
            phase === 'SELECTING' || phase === 'LOCKED'
              ? 'Live bettors'
              : 'Top scorers'
          }
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/teen-patti/top-cseorer.webp?v=3"
            alt=""
            className={styles.topScorerArt}
            draggable={false}
          />
          <div className={styles.topScorerAvatars}>
            {(() => {
              const showLive =
                phase === 'SELECTING' ||
                phase === 'LOCKED' ||
                phase === 'WAITING';
              const row = showLive
                ? liveBettors.length > 0
                  ? liveBettors
                  : topScorers
                : topScorers.length > 0
                  ? topScorers
                  : liveBettors;
              if (row.length === 0) {
                return Array.from({ length: 3 }).map((_, i) => (
                  <div key={`empty-${i}`} className={styles.topScorerSlotEmpty} />
                ));
              }
              return row.slice(0, 6).map((p) => (
                <div key={p.userId} className={styles.topScorerSlot} title={p.name}>
                  <GamePlayerAvatar
                    src={p.avatar}
                    playerId={p.userId}
                    className={styles.topScorerDp}
                    alt={p.name}
                  />
                </div>
              ));
            })()}
          </div>
        </div>

        <button
          ref={peopleBtnRef}
          type="button"
          className={styles.peopleBtn}
          aria-label="Ranking"
          onClick={() => {
            setRankingOpen(true);
            const fallback =
              liveBettors.length > 0 ? liveBettors : topScorers;
            if (!controller) {
              setRankingBoard(fallback);
              return;
            }
            setRankingLoading(true);
            void controller
              .loadRankingBoard()
              .then((rows) => {
                setRankingBoard(rows.length ? rows : fallback);
              })
              .catch(() => setRankingBoard(fallback))
              .finally(() => setRankingLoading(false));
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/teen-patti/people_button.webp?v=3"
            alt=""
            draggable={false}
          />
          {liveBettors.length > 0 &&
            (phase === 'SELECTING' || phase === 'LOCKED') && (
              <span className={styles.peopleLiveDot} aria-hidden />
            )}
        </button>
        <button
          type="button"
          className={`${styles.soundBtn} ${muted ? styles.soundBtnMuted : ''}`}
          aria-label={muted ? 'Unmute' : 'Mute'}
          onClick={() => {
            controller?.unlockAudio();
            controller?.toggleMute();
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/teen-patti/sound_button.webp?v=3"
            alt=""
            draggable={false}
          />
        </button>
        <button
          type="button"
          className={styles.helpBtn}
          aria-label="Help"
          onClick={() => {
            setRulesTab('rules');
            setRulesOpen(true);
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/teen-patti/help_button.webp?v=3"
            alt=""
            draggable={false}
          />
        </button>

        <div className={styles.coinStackWrap}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/teen-patti/cone-stack.webp?v=3"
            alt=""
            className={styles.coinStack}
            draggable={false}
          />
          <button
            type="button"
            className={styles.backBtn}
            aria-label="Back"
            onClick={() => window.history.back()}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/teen-patti/back-butten.webp?v=2"
              alt=""
              draggable={false}
            />
          </button>
        </div>

        <div className={styles.boxesStage} ref={stageRef}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/teen-patti/game-boxes.webp?v=2"
            alt=""
            className={styles.boxesArt}
            draggable={false}
          />

          {BET_OPTIONS.map((opt, i) => {
            const left = i === 0 ? '17.5%' : i === 1 ? '50%' : '80.5%';
            const dessertClass =
              opt.id === 'andar'
                ? styles.chocolateIce
                : opt.id === 'bahar'
                  ? styles.coffeeCup
                  : styles.strawberryCake;
            const isWinner =
              !!displayWinnerId &&
              displayWinnerId === opt.id &&
              (phase === 'RESULT' || phase === 'WINNER_HIGHLIGHT');
            return (
              <div
                key={`food-${opt.id}`}
                className={`${styles.foodMark} ${
                  isWinner ? styles.foodMarkActive : ''
                }`}
                style={{ left, animationDelay: `${-i * 0.85}s` }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={opt.dessertImage}
                  alt=""
                  className={dessertClass}
                  draggable={false}
                />
              </div>
            );
          })}

          {/* Gold frame centered on each hit column (not dessert mark). */}
          {BET_OPTIONS.map((opt, i) => {
            // Match boxesHitRow column centers (inset 4% / 3 cols / 2% gap).
            const left = i === 0 ? '18.7%' : i === 1 ? '50%' : '81.3%';
            const showFrame =
              (phase === 'RESULT' || phase === 'WINNER_HIGHLIGHT') &&
              !!animSnap?.allCardsRevealed &&
              !!animSnap?.winnerFrameVisible &&
              !!displayWinnerId &&
              displayWinnerId === opt.id &&
              !!animSnap?.resultRoundId;
            if (!showFrame) return null;
            return (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={`win-frame-${opt.id}`}
                src="/teen-patti/gold-frame.webp?v=8"
                alt=""
                className={styles.boxWinFrameOverlay}
                style={{ left }}
                draggable={false}
              />
            );
          })}

          {showGuessingOverlay && (
            <div className={styles.guessingOverlay} aria-live="polite">
              <div className={styles.guessingBanner}>
                <span className={styles.guessingTitle}>Guessing Stage</span>
                <span className={styles.guessingClock}>
                  {String(Math.max(0, countdown)).padStart(2, '0')}
                </span>
              </div>
            </div>
          )}

          <div className={styles.boxesHitRow}>
            {BET_OPTIONS.map((opt) => {
              const pot = optionPots[opt.id] || 0;
              const you = myBets[opt.id] || 0;
              const pieces = tableChips[opt.id] || [];
              const cards = hands?.[opt.id] ?? null;
              const mask = flippedMask[opt.id] || 0;
              const rank =
                showRank && cards && mask === 7
                  ? animSnap?.handResults?.[opt.id]?.label ?? null
                  : null;
              const isWinnerPanel =
                (phase === 'RESULT' || phase === 'WINNER_HIGHLIGHT') &&
                !!displayWinnerId &&
                displayWinnerId === opt.id;
              const isLoser =
                (phase === 'RESULT' || phase === 'WINNER_HIGHLIGHT') &&
                !!displayWinnerId &&
                displayWinnerId !== opt.id;
              const faceDownPhase =
                phase === 'SELECTING' ||
                phase === 'LOCKED' ||
                phase === 'REVEALING';

              return (
                <button
                  key={opt.id}
                  type="button"
                  ref={(el) => {
                    panelRefs.current[opt.id] = el;
                  }}
                  className={`${styles.boxHit} ${
                    isWinnerPanel ? styles.boxHitWinner : ''
                  } ${isLoser ? styles.boxHitDim : ''}`}
                  disabled={!bettingAllowed}
                  onPointerDown={() => controller?.unlockAudio()}
                  onClick={() => onBet(opt.id)}
                  aria-label={`Bet on ${opt.panelTitle}`}
                >
                  <div className={styles.boxMeta}>
                    <div className={styles.boxPotBanner}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src="/teen-patti/rank_banner.webp?v=2"
                        alt=""
                        className={styles.boxPotArt}
                        draggable={false}
                      />
                      <span className={styles.boxPot}>
                        POT: {formatChip(pot)}
                      </span>
                    </div>
                    <span className={styles.boxYou}>
                      You: {formatChip(you)}
                    </span>
                  </div>

                  {showCards && cards && (
                    <div className={styles.cardArea} aria-hidden>
                      <div className={styles.cardRow}>
                        {cards.map((card, ci) => {
                          const faceUp =
                            !faceDownPhase || (mask & (1 << ci)) !== 0;
                          return (
                            <div
                              key={`${opt.id}-${ci}`}
                              className={`${styles.cardFlip} ${
                                faceUp ? styles.cardFlipUp : ''
                              }`}
                              style={
                                {
                                  '--ci': ci,
                                  '--flip-ms': `${flipMs}ms`,
                                } as CSSProperties
                              }
                            >
                              <div className={styles.cardInner}>
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={CARD_BACK_SRC}
                                  alt=""
                                  className={styles.cardFaceBack}
                                  draggable={false}
                                />
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={cardAssetPath(card)}
                                  alt=""
                                  className={styles.cardFaceFront}
                                  draggable={false}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      {rank && (
                        <div
                          className={`${styles.boxRank} ${
                            isWinnerPanel ? styles.boxRankWinner : ''
                          }`}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src="/teen-patti/win_ribbon.webp?v=2"
                            alt=""
                            className={styles.boxRankArt}
                            draggable={false}
                          />
                          <span className={styles.boxRankText}>{rank}</span>
                        </div>
                      )}
                    </div>
                  )}

                  {pieces.length > 0 && (
                    <div className={styles.boxChipStack} aria-hidden>
                      {pieces.slice(0, 12).map((piece, i) => {
                        const scatter = chipScatter(i);
                        return (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            key={`${piece.id}-${i}`}
                            src={piece.src}
                            alt=""
                            className={styles.boxChip}
                            style={
                              {
                                '--i': i,
                                '--ox': `${scatter.ox}rem`,
                                '--oy': `${scatter.oy}rem`,
                              } as CSSProperties
                            }
                            draggable={false}
                          />
                        );
                      })}
                    </div>
                  )}
                </button>
              );
            })}
          </div>

          {flyingChips.map((f) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={f.id}
              src={f.src}
              alt=""
              className={
                f.kind === 'collect' ? styles.chipCollect : styles.chipFly
              }
              style={
                {
                  '--from-x': `${f.fromX}px`,
                  '--from-y': `${f.fromY}px`,
                  '--to-x': `${f.toX}px`,
                  '--to-y': `${f.toY}px`,
                } as CSSProperties
              }
              draggable={false}
            />
          ))}

          <div className={styles.balanceBar}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/teen-patti/balance_bar.webp?v=1"
              alt=""
              className={styles.balanceBarArt}
              draggable={false}
            />
            <span className={styles.balanceBarValue}>
              {balance.toLocaleString('en-US')}
            </span>
          </div>
          <div className={styles.chipTrack}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/teen-patti/chip_track.webp?v=1"
              alt=""
              className={styles.chipTrackArt}
              draggable={false}
            />
            <div className={styles.chipRow}>
              {CHIPS.map((chip) => (
                <button
                  key={chip.amount}
                  type="button"
                  ref={(el) => {
                    chipBtnRefs.current[chip.amount] = el;
                  }}
                  className={`${styles.chipBtn} ${
                    selectedChip === chip.amount ? styles.chipSelected : ''
                  }`}
                  onClick={() => controller?.setSelectedChip(chip.amount)}
                  aria-label={chip.label}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={chip.image} alt={chip.label} draggable={false} />
                </button>
              ))}
            </div>
          </div>
          <button
            type="button"
            className={styles.repeatBtn}
            aria-label="Repeat"
            disabled={!bettingAllowed || !canRepeat}
            onPointerDown={() => controller?.unlockAudio()}
            onClick={() => {
              void controller?.repeatBets();
            }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/teen-patti/repeat-buten.webp?v=8"
              alt="Repeat"
              draggable={false}
            />
          </button>
        </div>

      {toast && <div className={styles.toast}>{toast}</div>}
      {startBetting && phase === 'SELECTING' && (
        <div className={styles.banner}>START BETTING</div>
      )}
      {result && result.winCoins > 0 && phase === 'SELECTING' && !winPopup && (
        <div className={styles.banner} aria-live="polite">
          +{formatChip(result.winCoins)}
        </div>
      )}

      {(rulesOpen || rankingOpen || winPopup) && (
        <StagePortal stageEl={stageEl}>
          {winPopup && (() => {
            const wid =
              resolveWinnerOptionId(winPopup.winnerId) || winPopup.winnerId;
            const winnerOpt = optionById(wid);
            const mult = winnerOpt?.multiplier || 2.85;
            const victors = (
              winPopup.topWinners?.length
                ? winPopup.topWinners
                : topScorers
            ).slice(0, 3);
            return (
              <div
                className={styles.winPopupOverlay}
                role="dialog"
                aria-modal="true"
                aria-label="You win"
                onClick={() => setWinPopup(null)}
              >
                <div className={styles.winBurst} aria-hidden>
                  {Array.from({ length: 18 }).map((_, i) => (
                    <span
                      key={i}
                      className={styles.winSpark}
                      style={
                        {
                          '--a': `${(i / 18) * 360}deg`,
                          '--d': `${0.55 + (i % 5) * 0.12}s`,
                          '--r': `${1.6 + (i % 4) * 0.35}rem`,
                        } as CSSProperties
                      }
                    />
                  ))}
                </div>
                <div className={styles.winCoinsRain} aria-hidden>
                  {Array.from({ length: 12 }).map((_, i) => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      key={i}
                      src={CHIPS[i % CHIPS.length].image}
                      alt=""
                      className={styles.winCoinDrop}
                      style={
                        {
                          '--x': `${8 + (i * 7.5) % 84}%`,
                          '--delay': `${(i % 6) * 0.08}s`,
                          '--spin': `${(i % 2 === 0 ? 1 : -1) * (220 + i * 20)}deg`,
                        } as CSSProperties
                      }
                      draggable={false}
                    />
                  ))}
                </div>
                <div
                  className={styles.winPopup}
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className={styles.winPopupGlow} aria-hidden />
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/teen-patti/win_popup.webp?v=2"
                    alt=""
                    className={styles.winPopupFrame}
                    draggable={false}
                  />
                  <button
                    type="button"
                    className={styles.winPopupClose}
                    aria-label="Close"
                    onClick={() => setWinPopup(null)}
                  >
                    ×
                  </button>
                  <div className={styles.winPopupTimer} aria-hidden>
                    {winPopupSecs}s
                  </div>
                  <div className={styles.winPopupTitleSlot}>YOU WIN</div>
                  <div className={styles.winPopupBody}>
                    {winnerOpt?.dessertImage ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={winnerOpt.dessertImage}
                        alt={winnerOpt.panelTitle}
                        className={styles.winPopupDessert}
                        draggable={false}
                      />
                    ) : null}
                    <div className={styles.winPopupMult}>×{mult}</div>
                    <div className={styles.winPopupAmount} aria-live="polite">
                      +{winCount.toLocaleString('en-US')}
                    </div>
                    <div className={styles.winPopupSub}>
                      Bet {formatChip(winPopup.userBetOnWinner)} ·{' '}
                      {winnerOpt?.panelTitle || 'Winner'}
                    </div>
                    {victors.length > 0 && (
                      <div className={styles.winPopupVictors}>
                        <div className={styles.winPopupVictorsLabel}>
                          Top victors
                        </div>
                        <div className={styles.winPopupVictorsRow}>
                          {victors.map((p, i) => (
                            <div
                              key={p.userId}
                              className={`${styles.winPopupVictor} ${
                                i === 0 ? styles.winPopupVictorGold : ''
                              }`}
                              title={p.name}
                            >
                              <GamePlayerAvatar
                                src={p.avatar}
                                playerId={p.userId}
                                className={styles.winPopupVictorDp}
                                alt={p.name}
                              />
                              <span className={styles.winPopupVictorName}>
                                {p.name}
                              </span>
                              <span className={styles.winPopupVictorWin}>
                                {formatChip(p.win)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })()}
          {rulesOpen && (
            <div
              className={styles.rulesOverlay}
              role="dialog"
              aria-modal="true"
              aria-label="Game Rules"
              onClick={() => setRulesOpen(false)}
            >
              <div
                className={styles.rulesPanel}
                onClick={(e) => e.stopPropagation()}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/teen-patti/teen_patti_rules_popup.webp?v=7"
                  alt=""
                  className={styles.rulesArt}
                  draggable={false}
                />
                <div className={styles.rulesTitle}>TeenPatti</div>
                <button
                  type="button"
                  className={styles.rulesClose}
                  aria-label="Close rules"
                  onClick={() => setRulesOpen(false)}
                />
                <div className={styles.rulesTabs} role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={rulesTab === 'records'}
                    className={`${styles.rulesTab} ${
                      rulesTab === 'records' ? styles.rulesTabActive : ''
                    }`}
                    onClick={() => setRulesTab('records')}
                  >
                    My Records
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={rulesTab === 'rules'}
                    className={`${styles.rulesTab} ${
                      rulesTab === 'rules' ? styles.rulesTabActive : ''
                    }`}
                    onClick={() => setRulesTab('rules')}
                  >
                    Game Rules
                  </button>
                </div>
                <div className={styles.rulesBody}>
                  {rulesTab === 'rules' ? (
                    <>
                      <p className={styles.rulesHandTypeLabel}>Hand Type</p>
                      {RULE_HAND_TYPES.map((group) => (
                        <div key={group.title} className={styles.rulesHandBlock}>
                          <p className={styles.rulesHandTitle}>{group.title}</p>
                          <div className={styles.rulesHandRow}>
                            {group.hands.map((hand, hi) => (
                              <div
                                key={`${group.title}-${hi}`}
                                className={styles.rulesHandSet}
                              >
                                {hand.map((c, ci) => (
                                  <RuleCardFace
                                    key={`${group.title}-${hi}-${ci}`}
                                    card={c}
                                  />
                                ))}
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                      <p className={styles.rulesLineStrong}>
                        Straight &gt; Flush &gt; Pair &gt; High Card
                      </p>
                      <p className={styles.rulesLine}>
                        If both hands have the same hand ranking, the hand with
                        the higher card wins.
                      </p>
                      <p className={styles.rulesLine}>
                        (A &gt; K &gt; Q &gt; J &gt; 10 &gt; 9 &gt; 8 &gt; 7 &gt; 6 &gt; 5 &gt; 4 &gt; 3 &gt; 2)
                      </p>
                      <p className={styles.rulesLine}>
                        If both hands have the same hand ranking and the same
                        card value, suits are ranked as follows:
                      </p>
                      <p className={styles.rulesLineStrong}>
                        Spades &gt; Hearts &gt; Clubs &gt; Diamonds
                      </p>
                      <p className={styles.rulesLine}>The service fee is 2%.</p>
                      <p className={styles.rulesRewardsHead}>
                        Rewards Announcement
                      </p>
                      <div className={styles.rulesTable}>
                        <div className={styles.rulesTableHead}>
                          <span>Prize</span>
                          <span>Won</span>
                        </div>
                        <div className={styles.rulesTableRow}>
                          <span>Ice Cream</span>
                          <span>33%-34%</span>
                        </div>
                        <div className={styles.rulesTableRow}>
                          <span>Coffee</span>
                          <span>33%-34%</span>
                        </div>
                        <div className={styles.rulesTableRow}>
                          <span>Cake</span>
                          <span>33%-34%</span>
                        </div>
                      </div>
                    </>
                  ) : (
                    <div className={styles.rulesRecords}>
                      {topScorers.length === 0 ? (
                        <p className={styles.rulesLine}>
                          No records yet this session.
                        </p>
                      ) : (
                        topScorers.map((p, i) => (
                          <div key={p.userId} className={styles.rulesRecordRow}>
                            <span>{i + 1}.</span>
                            <span className={styles.rulesRecordName}>{p.name}</span>
                            <span>{Math.round(p.win).toLocaleString('en-US')}</span>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
                <div className={styles.rulesVersion}>2.3.7</div>
              </div>
            </div>
          )}

          {rankingOpen && (
            <div
              className={styles.rankingOverlay}
              role="dialog"
              aria-modal="true"
              aria-label="Ranking"
              onClick={() => setRankingOpen(false)}
            >
              <div
                className={styles.rankingPanel}
                onClick={(e) => e.stopPropagation()}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/teen-patti/ranking-popup.webp?v=4"
                  alt=""
                  className={styles.rankingArt}
                  draggable={false}
                />
                <div className={styles.rankingTitle}>Ranking</div>
                <button
                  type="button"
                  className={styles.rankingClose}
                  aria-label="Close ranking"
                  onClick={() => setRankingOpen(false)}
                />
                <div
                  className={styles.rankingList}
                  onWheel={(e) => e.stopPropagation()}
                  onTouchMove={(e) => e.stopPropagation()}
                >
                  {Array.from({
                    length: Math.max(
                      10,
                      rankingBoard.length || 0,
                      topScorers.length || 0,
                    ),
                  }).map((_, i) => {
                    const p = rankingBoard[i] ?? topScorers[i];
                    const amount = Math.round(p?.balance ?? p?.win ?? 0);
                    return (
                      <div
                        key={p?.userId ?? `empty-${i}`}
                        className={styles.rankingRow}
                      >
                        <span className={styles.rankingRank}>{i + 1}</span>
                        {p ? (
                          <>
                            <GamePlayerAvatar
                              src={p.avatar}
                              playerId={p.userId}
                              className={styles.rankingAvatar}
                              alt={p.name}
                            />
                            <span className={styles.rankingName} title={p.name}>
                              {p.name}
                            </span>
                            <span className={styles.rankingBean} aria-hidden />
                            <span className={styles.rankingScore}>
                              {amount.toLocaleString('en-US')}
                            </span>
                          </>
                        ) : (
                          <span className={styles.rankingEmpty}>
                            {rankingLoading ? '…' : '—'}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </StagePortal>
      )}
      </div>
    </>
  );
}
