/**
 * Jester Cascade — art and rules shown to the player. The server decides every
 * spin (api-games-gateway src/lib/cascade-slot.ts JESTER_CASCADE, RTP 97%);
 * keep the symbol codes, pays, scale, combo levels, free game and bet steps
 * here in step with it.
 */

export const SLUG = 'jester_cascade';
export const COLS = 5;
export const ROWS = 4;

export type SymbolId = 'club' | 'diamond' | 'heart' | 'spade' | 'jack' | 'queen' | 'king' | 'ace';

export const SYMBOLS: Array<{ id: SymbolId; code: string; name: string; pays: [number, number, number] }> = [
  { id: 'ace', code: 'a', name: 'Ace', pays: [8, 16, 40] },
  { id: 'king', code: 'k', name: 'King', pays: [6, 10, 30] },
  { id: 'queen', code: 'q', name: 'Queen', pays: [4, 8, 20] },
  { id: 'jack', code: 'j', name: 'Jack', pays: [2, 6, 12] },
  { id: 'spade', code: 's', name: 'Spade', pays: [1, 4, 6] },
  { id: 'heart', code: 'h', name: 'Heart', pays: [1, 4, 6] },
  { id: 'diamond', code: 'd', name: 'Diamond', pays: [1, 3, 5] },
  { id: 'club', code: 'c', name: 'Club', pays: [1, 3, 5] },
];
/** Coins per way = bet × SCALE × pay (server rounds each win half up). */
export const SCALE = 0.02864;
export const COMBO = [1, 2, 3, 5];
export const FREE_COMBO = [2, 4, 6, 10];
export const FREE = { trigger: 3, spins: 10, retrigger: 3, extra: 5, maxSpins: 50 };
export const BET_STEPS = [100, 200, 500, 1000, 2000, 5000, 10000, 20000];
export const MAX_WIN_MULT = 500;
export const RTP = 97;
export const VERSION = 'version: 26.12.23';

/** Card art per code (full literals so the warm-up list finds them). */
export const CARD_ART: Record<string, string> = {
  a: '/jester-cascade/card-a.webp',
  k: '/jester-cascade/card-k.webp',
  q: '/jester-cascade/card-q.webp',
  j: '/jester-cascade/card-j.webp',
  s: '/jester-cascade/card-s.webp',
  h: '/jester-cascade/card-h.webp',
  d: '/jester-cascade/card-d.webp',
  c: '/jester-cascade/card-c.webp',
  A: '/jester-cascade/card-a-g.webp',
  K: '/jester-cascade/card-k-g.webp',
  Q: '/jester-cascade/card-q-g.webp',
  J: '/jester-cascade/card-j-g.webp',
  S: '/jester-cascade/card-s-g.webp',
  H: '/jester-cascade/card-h-g.webp',
  D: '/jester-cascade/card-d-g.webp',
  C: '/jester-cascade/card-c-g.webp',
  W: '/jester-cascade/card-wild.webp',
  X: '/jester-cascade/card-scatter.webp',
};

/** Everything the main screen shows, loaded behind the splash. */
export const UI_ART = [
  '/jester-cascade/bg-top.webp',
  '/jester-cascade/bg-mid.webp',
  '/jester-cascade/bg-bot.webp',
  '/jester-cascade/bg-damask.webp',
  '/jester-cascade/bg-damask-tile.webp',
  '/jester-cascade/bar.webp',
  '/jester-cascade/x1-on.webp',
  '/jester-cascade/x1-off.webp',
  '/jester-cascade/x2-on.webp',
  '/jester-cascade/x2-off.webp',
  '/jester-cascade/x3-on.webp',
  '/jester-cascade/x3-off.webp',
  '/jester-cascade/x5-on.webp',
  '/jester-cascade/x5-off.webp',
  '/jester-cascade/shutter.webp',
  '/jester-cascade/win-panel.webp',
  '/jester-cascade/win-label.webp',
  '/jester-cascade/signal.webp',
  '/jester-cascade/btn-back.webp',
  '/jester-cascade/btn-sound.webp',
  '/jester-cascade/btn-muted.webp',
  '/jester-cascade/btn-ranking.webp',
  '/jester-cascade/btn-rules.webp',
  '/jester-cascade/btn-record.webp',
  '/jester-cascade/spin-base.webp',
  '/jester-cascade/spin-arrows.webp',
  '/jester-cascade/btn-turbo.webp',
  '/jester-cascade/btn-auto.webp',
  '/jester-cascade/btn-minus.webp',
  '/jester-cascade/btn-plus.webp',
  '/jester-cascade/bet-pill.webp',
  '/jester-cascade/balance-pill.webp',
  '/jester-cascade/coin.webp',
  '/jester-cascade/avatar-ring.webp',
  '/jester-cascade/btn-add.webp',
  '/jester-cascade/avatar.webp',
  '/jester-cascade/glow.webp',
  '/jester-cascade/title.webp',
];

export const isGold = (code: string) => /^[AKQJSHDC]$/.test(code);

export type CascadeWin = { symbol: string; n: number; ways: number; cells: number[]; payout: number };
export type CascadeStep = {
  mult: number;
  win: number;
  wins: CascadeWin[];
  removed: number[];
  wild: number[];
  fill: string[];
  grid: string;
};
export type FreeSpin = {
  grid: string;
  steps: CascadeStep[];
  win: number;
  /** Scatters on the reels when this free spin's cascades ended. */
  scatters: number;
  /** Free spins this one added (retrigger). */
  added: number;
};
export type SpinResponse = {
  round_id: string;
  bet_id: string;
  amount: number;
  grid: string;
  steps: CascadeStep[];
  total_win: number;
  capped: boolean;
  balance: number;
  /** Scatters on the reels when the paid spin's cascades ended (3+ start the free game). */
  scatters?: number;
  free?: { spins: FreeSpin[]; win: number; awarded: number };
};

/** Cell index → column / row (column-major, row 0 at the top). */
export const colOf = (i: number) => Math.floor(i / ROWS);
export const rowOf = (i: number) => i % ROWS;

export const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
/** Short form for the bet pill and the ranking: 500, 1K, 2.5K, 1.2M. */
export const short = (n: number) => {
  const a = Math.abs(n);
  const s = (v: number, unit: string) => `${Number(v.toFixed(Math.abs(v) < 10 ? 2 : 1))}${unit}`;
  if (a >= 1e6) return s(n / 1e6, 'M');
  if (a >= 1e3) return s(n / 1e3, 'K');
  return fmt(n);
};
