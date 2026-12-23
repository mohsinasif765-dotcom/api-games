/**
 * Ace Cascade — art and rules shown to the player. The server decides every
 * spin (api-games-gateway src/lib/cascade-slot.ts, RTP 97%); keep the symbol
 * codes, pays, scale, combo and bet steps here in step with it.
 */

export const SLUG = 'ace_cascade';
export const COLS = 5;
export const ROWS = 4;

export type SymbolId =
  | 'club'
  | 'diamond'
  | 'heart'
  | 'spade'
  | 'jack'
  | 'queen'
  | 'king'
  | 'ace';

export const SYMBOLS: Array<{ id: SymbolId; code: string; name: string; pays: [number, number, number] }> = [
  { id: 'ace', code: 'a', name: 'Ace', pays: [5, 10, 25] },
  { id: 'king', code: 'k', name: 'King', pays: [3, 8, 15] },
  { id: 'queen', code: 'q', name: 'Queen', pays: [2.5, 6, 12] },
  { id: 'jack', code: 'j', name: 'Jack', pays: [2, 5, 10] },
  { id: 'spade', code: 's', name: 'Spade', pays: [1.5, 3, 7.5] },
  { id: 'heart', code: 'h', name: 'Heart', pays: [1.5, 3, 7.5] },
  { id: 'diamond', code: 'd', name: 'Diamond', pays: [1, 2, 5] },
  { id: 'club', code: 'c', name: 'Club', pays: [1, 2, 5] },
];
/** Coins per way = bet × SCALE × pay (server rounds each win half up). */
export const SCALE = 0.0547;
export const COMBO = [1, 2, 3, 5];
export const BET_STEPS = [100, 200, 500, 1000, 2000, 5000, 10000, 20000];
export const MAX_WIN_MULT = 500;
export const RTP = 97;

/** Card art per code (full literals so the warm-up list finds them). */
export const CARD_ART: Record<string, string> = {
  a: '/ace-cascade/card-ace.webp',
  k: '/ace-cascade/card-king.webp',
  q: '/ace-cascade/card-queen.webp',
  j: '/ace-cascade/card-jack.webp',
  s: '/ace-cascade/card-spade.webp',
  h: '/ace-cascade/card-heart.webp',
  d: '/ace-cascade/card-diamond.webp',
  c: '/ace-cascade/card-club.webp',
  A: '/ace-cascade/card-ace-g.webp',
  K: '/ace-cascade/card-king-g.webp',
  Q: '/ace-cascade/card-queen-g.webp',
  J: '/ace-cascade/card-jack-g.webp',
  W: '/ace-cascade/card-wild.webp',
};

export const UI_ART = [
  '/ace-cascade/bg-top.webp',
  '/ace-cascade/bg-mid.webp',
  '/ace-cascade/bg-bot.webp',
  '/ace-cascade/title.webp',
  '/ace-cascade/bar.webp',
  '/ace-cascade/tray.webp',
  '/ace-cascade/spin.webp',
  '/ace-cascade/wallet.webp',
  '/ace-cascade/coin.webp',
  '/ace-cascade/wallet-plus.webp',
  '/ace-cascade/jester-green.webp',
  '/ace-cascade/jester-red.webp',
  '/ace-cascade/btn-back.webp',
  '/ace-cascade/btn-settings.webp',
  '/ace-cascade/btn-records.webp',
  '/ace-cascade/btn-stats.webp',
  '/ace-cascade/btn-help.webp',
  '/ace-cascade/btn-minus.webp',
  '/ace-cascade/btn-plus.webp',
  '/ace-cascade/btn-turbo.webp',
  '/ace-cascade/btn-turbo-off.webp',
  '/ace-cascade/btn-auto.webp',
  '/ace-cascade/x1-on.webp',
  '/ace-cascade/x1-off.webp',
  '/ace-cascade/x2-on.webp',
  '/ace-cascade/x2-off.webp',
  '/ace-cascade/x3-on.webp',
  '/ace-cascade/x3-off.webp',
  '/ace-cascade/x5-on.webp',
  '/ace-cascade/x5-off.webp',
];

export const isGold = (code: string) => code !== 'W' && code !== code.toLowerCase();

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
export type SpinResponse = {
  round_id: string;
  bet_id: string;
  amount: number;
  grid: string;
  steps: CascadeStep[];
  total_win: number;
  capped: boolean;
  balance: number;
};

/** Cell index → column / row (column-major, row 0 at the top). */
export const colOf = (i: number) => Math.floor(i / ROWS);
export const rowOf = (i: number) => i % ROWS;

export const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
