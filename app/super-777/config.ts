/**
 * Super 777 — art, lines and pay table shown to the player. The server draws
 * and pays every spin (api-games-gateway src/lib/line-slot.ts SUPER_777, RTP
 * 97%): keep the symbol codes, lines, multipliers and bet steps in step with it.
 */

export const SLUG = 'super_777';
export const RTP = 97;
export const BET_STEPS = [100, 200, 500, 1000, 2000, 5000, 10000, 20000];
export const DEFAULT_BET = 1000;
export const VERSION = 'version: 26.12.24';

/** Symbol codes: 7 seven, L bell, D diamond, W watermelon, G grapes, M mango, C cherries. */
export const SYMBOL_ART: Record<string, string> = {
  '7': '/super-777/sym-7.webp',
  L: '/super-777/sym-bell.webp',
  D: '/super-777/sym-diamond.webp',
  W: '/super-777/sym-watermelon.webp',
  G: '/super-777/sym-grapes.webp',
  M: '/super-777/sym-mango.webp',
  C: '/super-777/sym-cherries.webp',
};
export const SYMBOL_NAME: Record<string, string> = {
  '7': 'sevens',
  L: 'bells',
  D: 'diamonds',
  W: 'watermelons',
  G: 'grapes',
  M: 'mangoes',
  C: 'cherries',
};
/** Three of a kind on a line pays bet × this; two cherries from the left pay 0.6. */
export const PAYS: Record<string, number> = { '7': 100, L: 60, D: 20, W: 10, G: 6, M: 3, C: 1 };
export const TWO_CHERRIES = 0.6;
/** Spinning filler: how often each symbol passes by (like the strips). */
export const FILLER = ['7', 'L', 'L', 'D', 'D', 'D', 'W', 'W', 'W', 'W', 'G', 'G', 'G', 'G', 'G', 'M', 'M', 'M', 'M', 'M', 'M', 'C', 'C', 'C', 'C', 'C', 'C', 'C'];

/** Rows (0 top … 2 bottom) of each reel for each line — the gateway's order. */
export const LINES: Array<[number, number, number]> = [
  [1, 1, 1],
  [0, 0, 0],
  [2, 2, 2],
  [0, 1, 2],
  [2, 1, 0],
];
/** Each line's colour when it wins. */
export const LINE_COLORS = ['#ffe14d', '#ff6b6b', '#6be3ff', '#9dff6b', '#ff8be8'];

export type LineWin = { line: number; sym: string; count: 2 | 3; mult: number; win: number };
export type SpinResponse = {
  round_id: string;
  bet_id: string;
  amount: number;
  total_win: number;
  balance: number;
  /** 3×3 screen, column-major (reel 1 top, middle, bottom, then reel 2 …). */
  grid: string;
  wins: LineWin[];
  /** Total win as a multiple of the bet. */
  mult: number;
};

/** Cells (column-major index) a winning line lights: all three, or the two cherries. */
export function winCells(w: LineWin): number[] {
  const rows = LINES[w.line];
  return rows.slice(0, w.count).map((r, reel) => reel * 3 + r);
}

/** Art loaded behind the splash. */
export const UI_ART = [
  '/super-777/backdrop.webp',
  '/super-777/curtain.webp',
  '/super-777/logo.webp',
  '/super-777/reels.webp',
  '/super-777/line-left.webp',
  '/super-777/line-right.webp',
  '/super-777/wifi.webp',
  '/super-777/balance.webp',
  '/super-777/menu-history.webp',
  '/super-777/menu-sound.webp',
  '/super-777/menu-mute.webp',
  '/super-777/menu-help.webp',
  '/super-777/menu-close.webp',
  '/super-777/seats.webp',
  '/super-777/avatar-ring.webp',
  '/super-777/avatar.webp',
  '/super-777/trophy-base.webp',
  '/super-777/trophy.webp',
  '/super-777/ranking.webp',
  '/super-777/readout-bet.webp',
  '/super-777/readout-daily.webp',
  '/super-777/readout-win.webp',
  '/super-777/btn-minus.webp',
  '/super-777/btn-minus-down.webp',
  '/super-777/btn-minus-off.webp',
  '/super-777/btn-plus.webp',
  '/super-777/btn-plus-down.webp',
  '/super-777/btn-plus-off.webp',
  '/super-777/btn-auto.webp',
  '/super-777/btn-auto-down.webp',
  '/super-777/btn-auto-off.webp',
  '/super-777/btn-spin.webp',
  '/super-777/btn-spin-down.webp',
  '/super-777/btn-spin-off.webp',
  '/super-777/btn-spin-blank.webp',
  '/super-777/digit-0.webp',
  '/super-777/digit-1.webp',
  '/super-777/digit-2.webp',
  '/super-777/digit-3.webp',
  '/super-777/digit-4.webp',
  '/super-777/digit-5.webp',
  '/super-777/digit-6.webp',
  '/super-777/digit-7.webp',
  '/super-777/digit-8.webp',
  '/super-777/digit-9.webp',
];
/** Popup and effect art, loaded after the game is up. */
export const POPUP_ART = [
  '/super-777/panel.webp',
  '/super-777/panel-header.webp',
  '/super-777/title-record.webp',
  '/super-777/title-rules.webp',
  '/super-777/rules-lines.webp',
  '/super-777/pay-7.webp',
  '/super-777/pay-bell.webp',
  '/super-777/pay-diamond.webp',
  '/super-777/pay-watermelon.webp',
  '/super-777/pay-grapes.webp',
  '/super-777/pay-mango.webp',
  '/super-777/pay-cherries.webp',
  '/super-777/pay-two-cherries.webp',
  '/super-777/spark.webp',
  '/super-777/coin.webp',
];
export const DIGIT_ART = Array.from({ length: 10 }, (_, d) => `/super-777/digit-${d}.webp`);

export const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
export const short = (n: number) => {
  const a = Math.abs(n);
  const s = (v: number, unit: string) => `${Number(v.toFixed(Math.abs(v) < 10 ? 2 : 1))}${unit}`;
  if (a >= 1e9) return s(n / 1e9, 'B');
  if (a >= 1e6) return s(n / 1e6, 'M');
  if (a >= 1e5) return s(n / 1e3, 'K');
  return fmt(n);
};
