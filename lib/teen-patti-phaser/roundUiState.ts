export type RoundUiPhase =
  | 'WAITING'
  | 'SELECTING'
  | 'LOCKED'
  | 'REVEALING'
  | 'COMPARING'
  | 'RESULT'
  | 'WINNER_HIGHLIGHT'
  | 'RESET';

/** @deprecated Use SELECTING — kept for transitional call sites. */
export type LegacyGuessingAlias = 'GUESSING';

export type ServerRoundLike = {
  status?: string | null;
  winner_result?: string | null;
  betting_ends_at?: string | null;
};

/**
 * Map server round + local reveal progress → UI phase.
 * Prefer RoundAnimationController.snapshot.phase when available.
 *
 * Flags:
 * - `revealDone` — all panels face-up
 * - `comparingDone` — brief compare hold finished
 * - `winnerShown` — golden frame phase started
 * - `celebrationActive` — keep reveal/winner UI over next betting round
 */
export function deriveRoundUiPhase(input: {
  round: ServerRoundLike | null;
  countdown: number;
  spinning: boolean;
  revealDone: boolean;
  winnerShown: boolean;
  comparingDone?: boolean;
  lockSeconds?: number;
  celebrationActive?: boolean;
  /** When set (from RoundAnimationController), wins over derived flags. */
  animPhase?: RoundUiPhase | null;
}): RoundUiPhase {
  if (input.animPhase) return input.animPhase;

  const { round, countdown, spinning, revealDone, winnerShown } = input;
  const comparingDone = input.comparingDone ?? revealDone;
  const lockSeconds = input.lockSeconds ?? 1;
  const celebrationActive = !!input.celebrationActive;

  if (!round && !celebrationActive) return 'WAITING';

  if (celebrationActive) {
    if (!revealDone) return 'REVEALING';
    if (!comparingDone) return 'COMPARING';
    if (!winnerShown) return 'RESULT';
    return 'WINNER_HIGHLIGHT';
  }

  if (!round) return 'WAITING';

  const status = (round.status || '').toLowerCase();

  if (status === 'betting') {
    if (countdown > 0 && countdown <= lockSeconds) return 'LOCKED';
    if (countdown <= 0) return 'LOCKED';
    return 'SELECTING';
  }

  if (status === 'spinning' || spinning) {
    if (!round.winner_result && !spinning) return 'LOCKED';
    if (!revealDone) return 'REVEALING';
    if (!comparingDone) return 'COMPARING';
    if (!winnerShown) return 'RESULT';
    return 'WINNER_HIGHLIGHT';
  }

  if (status === 'finished') {
    if (winnerShown || revealDone) return 'WINNER_HIGHLIGHT';
    return 'WAITING';
  }

  return 'WAITING';
}

export function canPlaceBets(phase: RoundUiPhase): boolean {
  return phase === 'SELECTING';
}
