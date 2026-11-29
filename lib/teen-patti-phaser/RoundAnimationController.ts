import type { PlayingCard } from './cards/deck';
import {
  evaluateHand,
  pickWinningPanelId,
  type HandEval,
} from './cards/handEvaluator';
import type { RoundUiPhase } from './roundUiState';

export type RevealTimingConfig = {
  /** Absolute ms from reveal start for each panel (left→right). */
  panelRevealAtMs: [number, number, number];
  flipMs: number;
  comparingMs: number;
  resultMs: number;
  winnerHighlightMs: number;
};

/**
 * Snappy professional pace: three panels still flip separately (clear
 * left→mid→right beats), but the whole reveal finishes ~1.8s instead of ~3.3s.
 */
export const DEFAULT_REVEAL_TIMING: RevealTimingConfig = {
  panelRevealAtMs: [160, 480, 800],
  flipMs: 260,
  comparingMs: 260,
  resultMs: 360,
  /** Gold frame hold — short enough to feel fast, long enough to read. */
  winnerHighlightMs: 3800,
};

/** ms from spin start until RESULT/WINNER_HIGHLIGHT (settle SFX / credit). */
export function settlementAtMs(
  timing: RevealTimingConfig = DEFAULT_REVEAL_TIMING,
): number {
  const last = timing.panelRevealAtMs[timing.panelRevealAtMs.length - 1];
  return last + timing.flipMs + timing.comparingMs + timing.resultMs;
}

export type RoundAnimSnapshot = {
  roundId: string | null;
  phase: RoundUiPhase;
  phaseStartedAt: number;
  phaseEndsAt: number | null;
  revealedPanels: string[];
  flippedMask: Record<string, number>;
  allCardsRevealed: boolean;
  handResults: Record<string, HandEval> | null;
  handWinnerPanelId: string | null;
  settlementWinnerId: string | null;
  winnerFrameVisible: boolean;
  resultRoundId: string | null;
  showRibbons: boolean;
  celebrationActive: boolean;
};

type Listener = (snap: RoundAnimSnapshot) => void;

type HandsByPanel = Record<string, PlayingCard[]>;

/**
 * Single authoritative timeline for Teen Patti reveal + winner frame.
 * Panels share one clock; no per-widget round timers.
 */
export class RoundAnimationController {
  private timing: RevealTimingConfig;
  private panelIds: string[];
  private listeners = new Set<Listener>();
  private timers: ReturnType<typeof setTimeout>[] = [];
  private hands: HandsByPanel | null = null;

  private roundId: string | null = null;
  private phase: RoundUiPhase = 'WAITING';
  private phaseStartedAt = 0;
  private phaseEndsAt: number | null = null;
  private revealedPanels = new Set<string>();
  private flippedMask: Record<string, number> = {};
  private allCardsRevealed = false;
  private handResults: Record<string, HandEval> | null = null;
  private handWinnerPanelId: string | null = null;
  private settlementWinnerId: string | null = null;
  private winnerFrameVisible = false;
  private resultRoundId: string | null = null;
  private showRibbons = false;
  private celebrationActive = false;
  private revealEpoch = 0;
  private queuedBetting = false;
  private pendingBettingRoundId: string | null = null;
  private pendingSpin: {
    roundId: string;
    settlementWinnerId: string | null;
    hands: HandsByPanel;
    spinningStartedAt?: number;
    spinningEndsAt?: number | null;
  } | null = null;
  /** Gold frame must stay visible at least this long before next betting can cut it. */
  private static readonly MIN_HIGHLIGHT_HOLD_MS = 4500;
  private earlyFinishScheduled = false;

  constructor(
    panelIds: string[],
    timing: Partial<RevealTimingConfig> = {},
  ) {
    this.panelIds = panelIds.slice();
    this.timing = { ...DEFAULT_REVEAL_TIMING, ...timing };
  }

  get flipMs(): number {
    return this.timing.flipMs;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    fn(this.snapshot());
    return () => this.listeners.delete(fn);
  }

  snapshot(): RoundAnimSnapshot {
    return {
      roundId: this.roundId,
      phase: this.phase,
      phaseStartedAt: this.phaseStartedAt,
      phaseEndsAt: this.phaseEndsAt,
      revealedPanels: [...this.revealedPanels],
      flippedMask: { ...this.flippedMask },
      allCardsRevealed: this.allCardsRevealed,
      handResults: this.handResults
        ? { ...this.handResults }
        : null,
      handWinnerPanelId: this.handWinnerPanelId,
      settlementWinnerId: this.settlementWinnerId,
      winnerFrameVisible: this.winnerFrameVisible,
      resultRoundId: this.resultRoundId,
      showRibbons: this.showRibbons,
      celebrationActive: this.celebrationActive,
    };
  }

  private emit() {
    const snap = this.snapshot();
    for (const fn of this.listeners) fn(snap);
  }

  private clearTimers() {
    for (const id of this.timers) clearTimeout(id);
    this.timers = [];
  }

  private schedule(ms: number, fn: () => void) {
    const id = setTimeout(fn, Math.max(0, ms));
    this.timers.push(id);
  }

  private setPhase(phase: RoundUiPhase, now: number, endsAt: number | null = null) {
    this.phase = phase;
    this.phaseStartedAt = now;
    this.phaseEndsAt = endsAt;
  }

  private clearRevealVisuals() {
    this.revealedPanels.clear();
    this.flippedMask = {};
    this.allCardsRevealed = false;
    this.handResults = null;
    this.handWinnerPanelId = null;
    this.winnerFrameVisible = false;
    this.showRibbons = false;
    this.resultRoundId = null;
    this.hands = null;
  }

  /** Cancel callbacks and wipe celebration/reveal state. */
  reset(now = Date.now()) {
    this.revealEpoch += 1;
    this.clearTimers();
    this.celebrationActive = false;
    this.earlyFinishScheduled = false;
    this.queuedBetting = false;
    this.pendingSpin = null;
    this.settlementWinnerId = null;
    this.clearRevealVisuals();
    this.setPhase('RESET', now);
    this.emit();
    this.setPhase(this.roundId ? 'WAITING' : 'WAITING', now);
    this.emit();
  }

  /**
   * Betting phase — SELECTING or LOCKED. If still celebrating previous round,
   * queue clear until highlight finishes.
   */
  onBettingRound(input: {
    roundId: string;
    countdown: number;
    lockSeconds?: number;
    now?: number;
  }) {
    const now = input.now ?? Date.now();
    const lockSeconds = input.lockSeconds ?? 1;

    if (this.celebrationActive) {
      this.queuedBetting = true;
      // Do not overwrite resultRoundId/roundId mid-celebration (breaks gold frame).
      this.pendingBettingRoundId = input.roundId;
      // Never abort mid-reveal/compare/result. Only schedule ONE early
      // finish after min highlight hold — countdown ticks must not
      // clearTimers()+reschedule or the frame sticks forever / dies instantly.
      if (
        this.phase === 'WINNER_HIGHLIGHT' &&
        !this.earlyFinishScheduled
      ) {
        this.earlyFinishScheduled = true;
        const elapsed = Math.max(0, now - this.phaseStartedAt);
        const wait = Math.max(
          600,
          RoundAnimationController.MIN_HIGHLIGHT_HOLD_MS - elapsed,
        );
        const epoch = this.revealEpoch;
        this.schedule(wait, () => {
          if (epoch !== this.revealEpoch) return;
          this.earlyFinishScheduled = false;
          this.finishCelebration(Date.now());
        });
      }
      this.emit();
      return;
    }

    this.clearTimers();
    this.roundId = input.roundId;
    this.pendingBettingRoundId = null;
    this.clearRevealVisuals();
    this.settlementWinnerId = null;
    this.celebrationActive = false;

    const phase: RoundUiPhase =
      input.countdown > 0 && input.countdown <= lockSeconds
        ? 'LOCKED'
        : input.countdown <= 0
          ? 'LOCKED'
          : 'SELECTING';
    this.setPhase(phase, now);
    this.emit();
  }

  /**
   * Start (or seek into) the shared reveal timeline for a spinning round.
   */
  onSpinningRound(input: {
    roundId: string;
    settlementWinnerId: string | null;
    hands: HandsByPanel;
    spinningStartedAt?: number;
    spinningEndsAt?: number | null;
    now?: number;
  }) {
    const now = input.now ?? Date.now();

    // Same round already animating.
    if (
      this.celebrationActive &&
      this.resultRoundId === input.roundId &&
      this.phase !== 'WAITING' &&
      this.phase !== 'SELECTING' &&
      this.phase !== 'LOCKED' &&
      this.phase !== 'RESET'
    ) {
      return;
    }

    // Still celebrating a previous round — queue this spin (do not drop it).
    if (
      this.celebrationActive &&
      this.resultRoundId &&
      input.roundId !== this.resultRoundId
    ) {
      this.pendingSpin = {
        roundId: input.roundId,
        settlementWinnerId: input.settlementWinnerId,
        hands: input.hands,
        spinningStartedAt: input.spinningStartedAt ?? now,
        spinningEndsAt: input.spinningEndsAt ?? null,
      };
      return;
    }

    this.clearTimers();
    this.revealEpoch += 1;
    const epoch = this.revealEpoch;

    this.roundId = input.roundId;
    this.resultRoundId = input.roundId;
    this.settlementWinnerId = input.settlementWinnerId;
    this.hands = input.hands;
    this.celebrationActive = true;
    this.queuedBetting = false;
    this.revealedPanels.clear();
    this.flippedMask = {};
    this.allCardsRevealed = false;
    this.handResults = null;
    this.handWinnerPanelId = null;
    this.winnerFrameVisible = false;
    this.showRibbons = false;

    const startAt = input.spinningStartedAt ?? now;
    const elapsed = Math.max(0, now - startAt);

    this.seekReveal(elapsed, epoch, now, input.spinningEndsAt ?? null);
  }

  /** Recompute phase/masks from elapsed ms since reveal start. */
  seek(elapsedMs: number, now = Date.now()) {
    if (!this.celebrationActive || !this.hands) return;
    this.clearTimers();
    this.revealEpoch += 1;
    const epoch = this.revealEpoch;
    this.seekReveal(elapsedMs, epoch, now, this.phaseEndsAt);
  }

  private seekReveal(
    elapsedMs: number,
    epoch: number,
    now: number,
    spinningEndsAt: number | null,
  ) {
    const { panelRevealAtMs, flipMs, comparingMs, resultMs, winnerHighlightMs } =
      this.timing;
    const lastRevealAt = panelRevealAtMs[panelRevealAtMs.length - 1];
    const allUpAt = lastRevealAt + flipMs;
    const comparingEnd = allUpAt + comparingMs;
    const resultEnd = comparingEnd + resultMs;
    const highlightEnd = resultEnd + winnerHighlightMs;

    // Apply panel reveals that should already be done.
    this.revealedPanels.clear();
    this.flippedMask = {};
    for (let i = 0; i < this.panelIds.length; i++) {
      const at = panelRevealAtMs[i] ?? lastRevealAt;
      if (elapsedMs >= at) {
        const id = this.panelIds[i];
        this.revealedPanels.add(id);
        this.flippedMask[id] = 7;
      }
    }

    this.allCardsRevealed = elapsedMs >= allUpAt;
    if (this.allCardsRevealed) {
      this.computeHands();
      this.showRibbons = true;
    } else {
      this.handResults = null;
      this.handWinnerPanelId = null;
      this.showRibbons = false;
    }

    this.winnerFrameVisible = false;

    if (elapsedMs < allUpAt) {
      this.setPhase('REVEALING', now - elapsedMs, spinningEndsAt);
      this.emit();
      this.scheduleRemaining(elapsedMs, epoch, now - elapsedMs);
      return;
    }

    if (elapsedMs < comparingEnd) {
      this.setPhase('COMPARING', now - (elapsedMs - allUpAt), spinningEndsAt);
      this.winnerFrameVisible = false;
      this.emit();
      const left = comparingEnd - elapsedMs;
      this.schedule(left, () => {
        if (epoch !== this.revealEpoch) return;
        this.enterResult(epoch, Date.now());
      });
      return;
    }

    if (elapsedMs < resultEnd) {
      if (this.settlementWinnerId) {
        this.handWinnerPanelId = this.settlementWinnerId;
      }
      this.setPhase('RESULT', now - (elapsedMs - comparingEnd), spinningEndsAt);
      this.winnerFrameVisible =
        !!this.handWinnerPanelId && this.resultRoundId === this.roundId;
      this.emit();
      const left = resultEnd - elapsedMs;
      this.schedule(left, () => {
        if (epoch !== this.revealEpoch) return;
        this.enterWinnerHighlight(epoch, Date.now());
      });
      return;
    }

    if (elapsedMs < highlightEnd) {
      this.enterWinnerHighlight(epoch, now, highlightEnd - elapsedMs);
      return;
    }

    // Late join after the full window — still flash the winner frame briefly.
    this.enterWinnerHighlight(
      epoch,
      now,
      Math.min(1800, this.timing.winnerHighlightMs),
    );
  }

  private scheduleRemaining(
    elapsedMs: number,
    epoch: number,
    revealStartedAt: number,
  ) {
    const { panelRevealAtMs, flipMs } = this.timing;

    for (let i = 0; i < this.panelIds.length; i++) {
      const at = panelRevealAtMs[i] ?? 0;
      if (elapsedMs >= at) continue;
      const id = this.panelIds[i];
      this.schedule(at - elapsedMs, () => {
        if (epoch !== this.revealEpoch) return;
        this.revealedPanels.add(id);
        this.flippedMask = { ...this.flippedMask, [id]: 7 };
        this.emit();
      });
    }

    const lastRevealAt = panelRevealAtMs[panelRevealAtMs.length - 1];
    const allUpAt = lastRevealAt + flipMs;
    this.schedule(allUpAt - elapsedMs, () => {
      if (epoch !== this.revealEpoch) return;
      this.allCardsRevealed = true;
      this.computeHands();
      this.showRibbons = true;
      this.setPhase('COMPARING', Date.now());
      this.emit();
      this.schedule(this.timing.comparingMs, () => {
        if (epoch !== this.revealEpoch) return;
        this.enterResult(epoch, Date.now());
      });
    });

    void revealStartedAt;
  }

  private computeHands() {
    if (!this.hands) return;
    const results: Record<string, HandEval> = {};
    for (const id of this.panelIds) {
      const cards = this.hands[id];
      if (cards) results[id] = evaluateHand(cards);
    }
    this.handResults = results;
    const ranked = pickWinningPanelId(this.hands, this.panelIds);
    // Prefer server settlement for the gold frame — local deal can disagree
    // with winner_result and would highlight an unpaid panel.
    this.handWinnerPanelId = this.settlementWinnerId || ranked;
  }

  private enterResult(epoch: number, now: number) {
    if (epoch !== this.revealEpoch) return;
    this.allCardsRevealed = true;
    if (!this.handResults) this.computeHands();
    // Settlement wins; otherwise keep ranked hand from computeHands().
    if (this.settlementWinnerId) {
      this.handWinnerPanelId = this.settlementWinnerId;
    }
    this.showRibbons = true;
    this.setPhase('RESULT', now);
    // Frame on as soon as winner is known (all 9 already face-up).
    this.winnerFrameVisible =
      !!this.handWinnerPanelId && this.resultRoundId === this.roundId;
    this.emit();
    this.schedule(this.timing.resultMs, () => {
      if (epoch !== this.revealEpoch) return;
      this.enterWinnerHighlight(epoch, Date.now());
    });
  }

  private enterWinnerHighlight(
    epoch: number,
    now: number,
    remainingMs?: number,
  ) {
    if (epoch !== this.revealEpoch) return;
    this.allCardsRevealed = true;
    if (!this.handResults) this.computeHands();
    // Always align gold frame with paid settlement option.
    if (this.settlementWinnerId) {
      this.handWinnerPanelId = this.settlementWinnerId;
    }
    this.showRibbons = true;
    this.setPhase('WINNER_HIGHLIGHT', now);
    this.winnerFrameVisible =
      !!this.handWinnerPanelId &&
      this.allCardsRevealed &&
      this.resultRoundId === this.roundId;
    this.emit();
    const hold = Math.max(1200, remainingMs ?? this.timing.winnerHighlightMs);
    this.schedule(hold, () => {
      if (epoch !== this.revealEpoch) return;
      this.finishCelebration(Date.now());
    });
  }

  private finishCelebration(now: number) {
    this.clearTimers();
    this.celebrationActive = false;
    this.earlyFinishScheduled = false;
    this.winnerFrameVisible = false;
    this.showRibbons = false;
    this.setPhase('RESET', now);
    this.emit();

    const hadQueued = this.queuedBetting;
    const nextBettingId = this.pendingBettingRoundId;
    this.queuedBetting = false;
    this.pendingBettingRoundId = null;
    this.clearRevealVisuals();
    this.settlementWinnerId = null;

    const pendingSpin = this.pendingSpin;
    this.pendingSpin = null;

    if (pendingSpin) {
      this.emit();
      this.onSpinningRound({
        ...pendingSpin,
        spinningStartedAt: Date.now(),
        now: Date.now(),
      });
      return;
    }

    if (hadQueued && nextBettingId) {
      this.roundId = nextBettingId;
      this.setPhase('SELECTING', now);
    } else {
      this.setPhase('WAITING', now);
    }
    this.emit();
  }

  /** True when golden frame may render for this panel. */
  shouldShowGoldenFrame(panelId: string): boolean {
    return (
      this.phase === 'WINNER_HIGHLIGHT' &&
      this.allCardsRevealed &&
      this.winnerFrameVisible &&
      panelId === this.handWinnerPanelId &&
      this.roundId === this.resultRoundId &&
      !!this.resultRoundId
    );
  }
}
