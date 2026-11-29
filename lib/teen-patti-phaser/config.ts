import {
  dealHandsForPanels,
  type PlayingCard,
} from './cards/deck';
import { handRankLabel as evalHandRankLabel } from './cards/handEvaluator';

export type { PlayingCard } from './cards/deck';
export {
  CARD_BACK_SRC,
  assertUniqueCards,
  buildDeck,
  cardAssetPath,
  cardKey,
  dealHandsForPanels,
} from './cards/deck';
export {
  compareHands,
  evaluateHand,
  pickWinningPanelId,
  suitTieVector,
  type HandCategory,
  type HandEval,
} from './cards/handEvaluator';
export {
  canPlaceBets,
  deriveRoundUiPhase,
  type RoundUiPhase,
} from './roundUiState';
export {
  DEFAULT_REVEAL_TIMING,
  RoundAnimationController,
  settlementAtMs,
  type RevealTimingConfig,
  type RoundAnimSnapshot,
} from './RoundAnimationController';

export type PartyOption = {
  id: string;
  name: string;
  /** Video panel title (ICE_CREAM / COFFEE / CAKE). */
  panelTitle: string;
  dessertImage: string;
  multiplier: number;
  image: string;
  textureKey: string;
};

/**
 * Three betting parties — IDs must match server game_configs.meta.options
 * (andar / bahar / tie). Desserts keep the video reference look.
 */
export const BET_OPTIONS: PartyOption[] = [
  {
    id: 'andar',
    name: 'Andar',
    panelTitle: 'ICE CREAM',
    dessertImage: '/teen-patti/chocolate_ice_cream.webp?v=2',
    multiplier: 3,
    image: '/teen-patti/flag-wolf.webp',
    textureKey: 'flag_andar',
  },
  {
    id: 'bahar',
    name: 'Bahar',
    panelTitle: 'COFFEE',
    dessertImage: '/teen-patti/coffee_cup.webp?v=2',
    multiplier: 3,
    image: '/teen-patti/flag-lions.webp',
    textureKey: 'flag_bahar',
  },
  {
    id: 'tie',
    name: 'Tie',
    panelTitle: 'CAKE',
    dessertImage: '/teen-patti/strawberry_cake.webp?v=2',
    multiplier: 3,
    image: '/teen-patti/flag-fish.webp',
    textureKey: 'flag_tie',
  },
];

export const CHIPS = [
  { amount: 1000, image: '/teen-patti/1k.webp?v=1', label: '1K' },
  { amount: 5000, image: '/teen-patti/5k.webp?v=1', label: '5K' },
  { amount: 10000, image: '/teen-patti/10k.webp?v=1', label: '10K' },
  { amount: 50000, image: '/teen-patti/50k.webp?v=1', label: '50K' },
] as const;

export type ChipItem = (typeof CHIPS)[number];

/** Closest chip art for a bet amount (exact match preferred). */
export function chipSrcForAmount(amount: number): string {
  const exact = CHIPS.find((c) => c.amount === amount);
  if (exact) return exact.image;
  let best = CHIPS[0];
  for (const c of CHIPS) {
    if (Math.abs(c.amount - amount) < Math.abs(best.amount - amount)) {
      best = c;
    }
  }
  return best.image;
}

/**
 * Split a stake into denomination chips (50K→1K) so table piles stay
 * readable as separate coins instead of one wrong-sized blob.
 */
export function expandAmountToChipDenoms(
  amount: number,
  maxPieces = 24,
): number[] {
  let left = Math.max(0, Math.floor(amount));
  if (left <= 0) return [];
  const dens = [...CHIPS.map((c) => c.amount)].sort((a, b) => b - a);
  const out: number[] = [];
  for (const d of dens) {
    while (left >= d && out.length < maxPieces) {
      out.push(d);
      left -= d;
    }
  }
  // Remainder that does not fit a denom — show as closest chip once.
  if (left > 0 && out.length < maxPieces) out.push(left);
  return out;
}

export const GAME_SLUG = 'teen_patti';
export const GAME_NAME = 'Teen Patti';

export const GAME_WIDTH = 360;
export const GAME_HEIGHT = 200;

export function optionById(id: string): PartyOption | undefined {
  return BET_OPTIONS.find((t) => t.id === id);
}

/** Normalize server winner_result (id / title / alias) → BET_OPTIONS id. */
export function resolveWinnerOptionId(
  raw: string | null | undefined,
): string | null {
  if (!raw) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  if (optionById(trimmed)) return trimmed;

  const lower = trimmed.toLowerCase();
  const byTitle = BET_OPTIONS.find(
    (o) => o.panelTitle.toLowerCase() === lower,
  );
  if (byTitle) return byTitle.id;

  const aliases: Record<string, string> = {
    // server ids
    andar: 'andar',
    bahar: 'bahar',
    tie: 'tie',
    // legacy client ids
    wolf: 'andar',
    lion: 'bahar',
    fish: 'tie',
    // titles / dessert aliases
    ice: 'andar',
    'ice cream': 'andar',
    icecream: 'andar',
    chocolate: 'andar',
    coffee: 'bahar',
    cake: 'tie',
    strawberry: 'tie',
    // numeric indices from some payloads
    '0': 'andar',
    '1': 'bahar',
    '2': 'tie',
  };
  return aliases[lower] ?? null;
}

export function formatChip(amount: number): string {
  if (amount >= 1_000_000) {
    const m = amount / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  if (amount >= 1000) {
    const k = amount / 1000;
    return `${Number.isInteger(k) ? k : k.toFixed(1)}K`;
  }
  return String(amount);
}

export function handRankLabel(cards: PlayingCard[]): string {
  return evalHandRankLabel(cards);
}

/**
 * Deterministic face cards for UI reveal (same round → same cards).
 * Nine unique cards; no winner force-pair or client outcome bias.
 */
export function dealPartyHands(
  roundId: string,
  _winnerId?: string,
): Record<string, PlayingCard[]> {
  return dealHandsForPanels(
    BET_OPTIONS.map((o) => o.id),
    roundId,
  );
}
