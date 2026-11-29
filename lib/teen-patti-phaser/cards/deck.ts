export type Suit = 'H' | 'D' | 'C' | 'S';
export type Rank =
  | 'A'
  | 'K'
  | 'Q'
  | 'J'
  | '10'
  | '9'
  | '8'
  | '7'
  | '6'
  | '5'
  | '4'
  | '3'
  | '2';

export type PlayingCard = { s: Suit; r: Rank };

export const SUITS: readonly Suit[] = ['H', 'D', 'C', 'S'] as const;
export const RANKS: readonly Rank[] = [
  'A',
  'K',
  'Q',
  'J',
  '10',
  '9',
  '8',
  '7',
  '6',
  '5',
  '4',
  '3',
  '2',
] as const;

const SUIT_FILE: Record<Suit, string> = {
  H: 'hearts',
  D: 'diamonds',
  C: 'clubs',
  S: 'spades',
};

const RANK_FILE: Record<Rank, string> = {
  A: 'a',
  K: 'k',
  Q: 'q',
  J: 'j',
  '10': '10',
  '9': '9',
  '8': '8',
  '7': '7',
  '6': '6',
  '5': '5',
  '4': '4',
  '3': '3',
  '2': '2',
};

export const CARD_BACK_SRC = '/teen-patti/webp/card_back.webp';

export function cardAssetPath(card: PlayingCard): string {
  return `/teen-patti/webp/${RANK_FILE[card.r]}_${SUIT_FILE[card.s]}.webp`;
}

export function cardKey(card: PlayingCard): string {
  return `${card.r}${card.s}`;
}

export function buildDeck(): PlayingCard[] {
  const deck: PlayingCard[] = [];
  for (const s of SUITS) {
    for (const r of RANKS) deck.push({ s, r });
  }
  return deck;
}

export function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher–Yates with provided RNG (unbiased for a given seed). */
export function shuffleDeck(
  deck: PlayingCard[],
  rng: () => number,
): PlayingCard[] {
  const out = deck.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Deal 9 unique cards — three per panel id, in order.
 * Deterministic for the same seedKey; never mutates outcomes from bets.
 */
export function dealHandsForPanels(
  panelIds: string[],
  seedKey: string,
): Record<string, PlayingCard[]> {
  const rng = mulberry32(hashSeed(seedKey));
  const shuffled = shuffleDeck(buildDeck(), rng);
  const hands: Record<string, PlayingCard[]> = {};
  let idx = 0;
  for (const id of panelIds) {
    hands[id] = [shuffled[idx++], shuffled[idx++], shuffled[idx++]];
  }
  return hands;
}

export function assertUniqueCards(hands: Record<string, PlayingCard[]>): boolean {
  const seen = new Set<string>();
  for (const cards of Object.values(hands)) {
    for (const c of cards) {
      const k = cardKey(c);
      if (seen.has(k)) return false;
      seen.add(k);
    }
  }
  return true;
}
