import type { PlayingCard, Rank, Suit } from './deck';

/** Teen Patti categories (strongest → weakest). */
export type HandCategory =
  | 'Trail'
  | 'Pure Sequence'
  | 'Sequence'
  | 'Color'
  | 'Pair'
  | 'High Card';

export type HandEval = {
  category: HandCategory;
  /** Higher is better within / across categories (ranks only). */
  score: number;
  label: string;
};

const RANK_VALUE: Record<Rank, number> = {
  A: 14,
  K: 13,
  Q: 12,
  J: 11,
  '10': 10,
  '9': 9,
  '8': 8,
  '7': 7,
  '6': 6,
  '5': 5,
  '4': 4,
  '3': 3,
  '2': 2,
};

/** Spades > Hearts > Clubs > Diamonds */
const SUIT_RANK: Record<Suit, number> = {
  S: 4,
  H: 3,
  C: 2,
  D: 1,
};

const CATEGORY_BASE: Record<HandCategory, number> = {
  Trail: 600_000,
  'Pure Sequence': 500_000,
  Sequence: 400_000,
  Color: 300_000,
  Pair: 200_000,
  'High Card': 100_000,
};

const DISPLAY_LABEL: Record<HandCategory, string> = {
  Trail: 'Three of a Kind',
  'Pure Sequence': 'Flush Straight',
  Sequence: 'Straight',
  Color: 'Flush',
  Pair: 'Pair',
  'High Card': 'High Card',
};

function valuesDesc(cards: PlayingCard[]): number[] {
  return cards
    .map((c) => RANK_VALUE[c.r as Rank] ?? 0)
    .sort((a, b) => b - a);
}

function isFlush(cards: PlayingCard[]): boolean {
  return cards[0].s === cards[1].s && cards[1].s === cards[2].s;
}

/** Straight including A-2-3 as wheel (value treated as 3-high for tie-break). */
function sequenceInfo(vals: number[]): { ok: boolean; high: number } {
  const uniq = [...new Set(vals)].sort((a, b) => b - a);
  if (uniq.length !== 3) return { ok: false, high: 0 };
  if (uniq[0] - uniq[1] === 1 && uniq[1] - uniq[2] === 1) {
    return { ok: true, high: uniq[0] };
  }
  if (uniq[0] === 14 && uniq[1] === 3 && uniq[2] === 2) {
    return { ok: true, high: 3 };
  }
  return { ok: false, high: 0 };
}

function packKickers(vals: number[]): number {
  return vals[0] * 225 + vals[1] * 15 + vals[2];
}

/** Suit vector for cards sorted by rank desc, then suit desc. */
export function suitTieVector(cards: PlayingCard[]): number[] {
  return [...cards]
    .sort((a, b) => {
      const rd = (RANK_VALUE[b.r as Rank] ?? 0) - (RANK_VALUE[a.r as Rank] ?? 0);
      if (rd) return rd;
      return SUIT_RANK[b.s] - SUIT_RANK[a.s];
    })
    .map((c) => SUIT_RANK[c.s] ?? 0);
}

function compareSuitVectors(a: number[], b: number[]): number {
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const d = (a[i] || 0) - (b[i] || 0);
    if (d) return d;
  }
  return 0;
}

export function evaluateHand(cards: PlayingCard[]): HandEval {
  if (!cards || cards.length < 3) {
    return {
      category: 'High Card',
      score: CATEGORY_BASE['High Card'],
      label: DISPLAY_LABEL['High Card'],
    };
  }
  const tri = cards.slice(0, 3);
  const vals = valuesDesc(tri);
  const flush = isFlush(tri);
  const seq = sequenceInfo(vals);

  const counts = new Map<number, number>();
  for (const v of vals) counts.set(v, (counts.get(v) || 0) + 1);
  const byCount = [...counts.entries()].sort((a, b) => {
    if (b[1] !== a[1]) return b[1] - a[1];
    return b[0] - a[0];
  });

  if (byCount[0][1] === 3) {
    const cat: HandCategory = 'Trail';
    return {
      category: cat,
      score: CATEGORY_BASE[cat] + byCount[0][0],
      label: DISPLAY_LABEL[cat],
    };
  }

  if (seq.ok && flush) {
    const cat: HandCategory = 'Pure Sequence';
    return {
      category: cat,
      score: CATEGORY_BASE[cat] + seq.high,
      label: DISPLAY_LABEL[cat],
    };
  }

  if (seq.ok) {
    const cat: HandCategory = 'Sequence';
    return {
      category: cat,
      score: CATEGORY_BASE[cat] + seq.high,
      label: DISPLAY_LABEL[cat],
    };
  }

  if (flush) {
    const cat: HandCategory = 'Color';
    return {
      category: cat,
      score: CATEGORY_BASE[cat] + packKickers(vals),
      label: DISPLAY_LABEL[cat],
    };
  }

  if (byCount[0][1] === 2) {
    const pair = byCount[0][0];
    const kicker = byCount[1][0];
    const cat: HandCategory = 'Pair';
    return {
      category: cat,
      score: CATEGORY_BASE[cat] + pair * 15 + kicker,
      label: DISPLAY_LABEL[cat],
    };
  }

  const cat: HandCategory = 'High Card';
  return {
    category: cat,
    score: CATEGORY_BASE[cat] + packKickers(vals),
    label: DISPLAY_LABEL[cat],
  };
}

/** Compare two hands: positive if a wins, negative if b wins, 0 dead heat. */
export function compareHands(a: PlayingCard[], b: PlayingCard[]): number {
  const sa = evaluateHand(a).score;
  const sb = evaluateHand(b).score;
  if (sa !== sb) return sa - sb;
  return compareSuitVectors(suitTieVector(a), suitTieVector(b));
}

export function handRankLabel(cards: PlayingCard[]): string {
  return evaluateHand(cards).label;
}

/**
 * Strongest panel among `panelIds`. Returns null on dead heat for the top place.
 */
export function pickWinningPanelId(
  hands: Record<string, PlayingCard[]>,
  panelIds: string[],
): string | null {
  if (!panelIds.length) return null;
  let bestId: string | null = null;
  let tied = false;
  for (const id of panelIds) {
    const cards = hands[id];
    if (!cards || cards.length < 3) continue;
    if (!bestId) {
      bestId = id;
      tied = false;
      continue;
    }
    const cmp = compareHands(cards, hands[bestId]);
    if (cmp > 0) {
      bestId = id;
      tied = false;
    } else if (cmp === 0) {
      tied = true;
    }
  }
  return tied ? null : bestId;
}
