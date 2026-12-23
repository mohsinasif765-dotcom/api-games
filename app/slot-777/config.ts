/**
 * Slot 777 — art and rules shown to the player. The server decides every spin
 * (api-games-gateway src/lib/reel-slot.ts SLOT_777, RTP 97%); keep the symbol
 * codes, the 12 pays and the bet steps here in step with it.
 *
 * Classic 3 reels, one payline (the middle row); a spin pays its single best
 * combination. Symbol codes: 7 seven, T triple BAR, D double BAR, B single
 * BAR, L bell, G grapes, O orange, C cherries.
 */

export const SLUG = 'slot_777';
export const REELS = 3;

export type ComboId = '777' | 'TTT' | 'DDD' | 'BBB' | 'LLL' | 'GGG' | 'OOO' | 'CCC' | 'BARS' | '77' | 'TT' | 'DD';

export const COMBOS: Array<{ id: ComboId; mult: number; text: string }> = [
  { id: '777', mult: 70, text: 'Three 7s' },
  { id: 'TTT', mult: 20, text: 'Three triple BARs' },
  { id: 'DDD', mult: 15, text: 'Three double BARs' },
  { id: 'BBB', mult: 12, text: 'Three single BARs' },
  { id: 'LLL', mult: 10, text: 'Three bells' },
  { id: 'GGG', mult: 7, text: 'Three grapes' },
  { id: 'OOO', mult: 6, text: 'Three oranges' },
  { id: 'CCC', mult: 5, text: 'Three cherries' },
  { id: 'BARS', mult: 4.5, text: 'Any three BARs' },
  { id: '77', mult: 4, text: 'Two 7s' },
  { id: 'TT', mult: 3.5, text: 'Two triple BARs' },
  { id: 'DD', mult: 3, text: 'Two double BARs' },
];
/** Cell of each three-of-a-kind on the pay table above the reels (row, column). */
export const TABLE_CELL: Partial<Record<ComboId, [number, number]>> = {
  '777': [0, 0],
  TTT: [0, 1],
  DDD: [0, 2],
  BBB: [1, 0],
  LLL: [1, 1],
  GGG: [1, 2],
  OOO: [2, 0],
  CCC: [2, 1],
  BARS: [2, 2],
};
export const BET_STEPS = [100, 200, 500, 1000, 2000, 5000, 10000, 20000];
export const MAX_WIN_MULT = 70;
export const RTP = 97;
export const VERSION = 'version: 26.12.23';

/** Weights for the cards spinning past (cosmetic; the server picks results). */
export const FILLER = '7TTDDDBBBLLLLGGGGGOOOOOCCCCCC';

/** Symbol art per code (full literals so the warm-up list finds them). */
export const SYMBOL_ART: Record<string, string> = {
  '7': '/slot-777/sym-7.webp',
  T: '/slot-777/sym-T.webp',
  D: '/slot-777/sym-D.webp',
  B: '/slot-777/sym-B.webp',
  L: '/slot-777/sym-L.webp',
  G: '/slot-777/sym-G.webp',
  O: '/slot-777/sym-O.webp',
  C: '/slot-777/sym-C.webp',
};

/** Everything the main screen shows, loaded behind the splash. */
export const UI_ART = [
  '/slot-777/bg-sky.webp',
  '/slot-777/bg-cab-top.webp',
  '/slot-777/bg-cab-mid.webp',
  '/slot-777/bg-cab-bot.webp',
  '/slot-777/header.webp',
  '/slot-777/footer-top.webp',
  '/slot-777/footer-mid.webp',
  '/slot-777/footer-bot.webp',
  '/slot-777/ping.webp',
  '/slot-777/wifi.webp',
  '/slot-777/mini-table.webp',
  '/slot-777/btn-back.webp',
  '/slot-777/btn-menu.webp',
  '/slot-777/btn-minus.webp',
  '/slot-777/btn-plus.webp',
  '/slot-777/btn-fast.webp',
  '/slot-777/spin.webp',
  '/slot-777/spin-blank.webp',
  '/slot-777/bean.webp',
  '/slot-777/balance.webp',
  '/slot-777/bet.webp',
  '/slot-777/title.webp',
];
/** Popup art, loaded after the game is up. */
export const POPUP_ART = [
  '/slot-777/menu.webp',
  '/slot-777/toggle-on.webp',
  '/slot-777/toggle-off.webp',
  '/slot-777/record.webp',
  '/slot-777/record-empty.webp',
  '/slot-777/rules.webp',
];

export type SpinResponse = {
  round_id: string;
  bet_id: string;
  amount: number;
  /** 3×3 window, column-major: reel 1 top, middle, bottom, then reel 2 … */
  grid: string;
  /** Middle row (the payline). */
  line: string;
  combo: ComboId | null;
  mult: number;
  total_win: number;
  balance: number;
};

/** Which payline cards make the win (pairs light only the matching two). */
export function winningCells(line: string, combo: ComboId | null): boolean[] {
  if (!combo) return [false, false, false];
  if (combo.length === 2) return line.split('').map((c) => c === combo[0]);
  return [true, true, true];
}

export const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
/** Short form for wide numbers: 950,000 stays, 1.25M. */
export const short = (n: number) => {
  const a = Math.abs(n);
  const s = (v: number, unit: string) => `${Number(v.toFixed(Math.abs(v) < 10 ? 2 : 1))}${unit}`;
  if (a >= 1e9) return s(n / 1e9, 'B');
  if (a >= 1e6) return s(n / 1e6, 'M');
  return fmt(n);
};
export const multText = (m: number) => `x${m}`;
