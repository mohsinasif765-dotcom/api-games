/**
 * Neon Rave — art and rules shown to the player. The server draws and pays
 * every spin (api-games-gateway src/lib/ways-slot.ts NEON_RAVE, exact RTP
 * 97%): keep the symbol codes, pays, scale, free game and bet steps here in
 * step with it.
 */

export const SLUG = 'neon_rave';
export const COLS = 5;
export const ROWS = 3;
export const RTP = 97;
export const BET_STEPS = [100, 200, 500, 1000, 2000, 5000, 10000, 20000];
export const DEFAULT_BET = 1000;
/** Coins per way = bet × SCALE × pay (whole coins at every bet step). */
export const SCALE = 0.04;
export const FREE_SPINS = 8;
/** Reel (0-based) that is one full wild in free spins. */
export const WILD_REEL = 2;
export const MAX_WIN_MULT = 500;
export const VERSION = 'version: 26.12.24';

export type SymbolInfo = { code: string; id: string; name: string; pays: [number, number, number] };
/** Highest first, as the pay table lists them. */
export const SYMBOLS: SymbolInfo[] = [
  { code: 'd', id: 'deck', name: 'Turntable', pays: [20, 50, 100] },
  { code: 'h', id: 'headphones', name: 'Headphones', pays: [15, 30, 80] },
  { code: 'f', id: 'fan', name: 'Rave Fan', pays: [10, 25, 60] },
  { code: 'g', id: 'glasses', name: 'Shades', pays: [10, 20, 50] },
  { code: 'a', id: 'a', name: 'A', pays: [5, 15, 30] },
  { code: 'k', id: 'k', name: 'K', pays: [5, 10, 25] },
  { code: 'q', id: 'q', name: 'Q', pays: [5, 10, 20] },
];
export const SYMBOL_BY_ID: Record<string, SymbolInfo> = Object.fromEntries(SYMBOLS.map((s) => [s.id, s]));

/** Cell art per code (full literals so the warm-up list finds them). */
export const SYMBOL_ART: Record<string, string> = {
  d: '/neon-rave/sym-deck.webp',
  h: '/neon-rave/sym-headphones.webp',
  f: '/neon-rave/sym-fan.webp',
  g: '/neon-rave/sym-glasses.webp',
  a: '/neon-rave/sym-a.webp',
  k: '/neon-rave/sym-k.webp',
  q: '/neon-rave/sym-q.webp',
  W: '/neon-rave/sym-wild.webp',
  X: '/neon-rave/sym-scatter.webp',
  M: '/neon-rave/sym-note.webp',
  F: '/neon-rave/sym-wild.webp',
};
export const FULL_WILD_ART = '/neon-rave/full-wild.webp';

/** Spinning filler, roughly as often as the server draws each symbol (no scatter, no notes). */
export const FILLER = 'qqqqqkkkkkaaaagggfffhhdW'.split('');

/** Everything the main screen shows, loaded behind the splash. */
export const UI_ART = [
  '/neon-rave/stage.webp',
  '/neon-rave/stage-strip.webp',
  '/neon-rave/dj.webp',
  '/neon-rave/spk-left.webp',
  '/neon-rave/spk-right.webp',
  '/neon-rave/tower.webp',
  '/neon-rave/light.webp',
  '/neon-rave/ranking.webp',
  '/neon-rave/cell-blue.webp',
  '/neon-rave/cell-violet.webp',
  '/neon-rave/cell-win.webp',
  '/neon-rave/full-wild.webp',
  '/neon-rave/banner.webp',
  '/neon-rave/rail.webp',
  '/neon-rave/btn-auto.webp',
  '/neon-rave/btn-auto-on.webp',
  '/neon-rave/btn-minus.webp',
  '/neon-rave/btn-minus-on.webp',
  '/neon-rave/btn-plus.webp',
  '/neon-rave/btn-plus-on.webp',
  '/neon-rave/btn-turbo.webp',
  '/neon-rave/btn-turbo-on.webp',
  '/neon-rave/btn-menu.webp',
  '/neon-rave/btn-menu-on.webp',
  '/neon-rave/play-base.webp',
  '/neon-rave/play-icon.webp',
  '/neon-rave/play-stop.webp',
  '/neon-rave/vinyl.webp',
  '/neon-rave/counter-wallet.webp',
  '/neon-rave/counter-bet.webp',
  '/neon-rave/counter-win.webp',
  '/neon-rave/wifi.webp',
  '/neon-rave/equalizer.webp',
];
/** Menu and dialogs: loaded after the game is up. */
export const POPUP_ART = [
  '/neon-rave/dropdown.webp',
  '/neon-rave/menu-record.webp',
  '/neon-rave/menu-help.webp',
  '/neon-rave/menu-sound.webp',
  '/neon-rave/menu-muted.webp',
  '/neon-rave/menu-exit.webp',
  '/neon-rave/close.webp',
  '/neon-rave/club.webp',
  '/neon-rave/dialog-pay.webp',
  '/neon-rave/dialog-rules.webp',
  '/neon-rave/dialog-record.webp',
  '/neon-rave/dialog-base.webp',
  '/neon-rave/title-rules.webp',
  '/neon-rave/title-record.webp',
  '/neon-rave/content-box.webp',
  '/neon-rave/no-record.webp',
  '/neon-rave/note.webp',
];

export type WaysWin = { symbol: string; n: number; ways: number; cells: number[]; payout: number };
export type Screen = {
  /** 15 cells, column-major (reel 1 top → bottom, then reel 2 …); notes as 'M'. */
  grid: string;
  /** Symbol code every note turned into; null when none landed. */
  reveal: string | null;
  wins: WaysWin[];
  win: number;
};
export type SpinResponse = Screen & {
  round_id: string;
  bet_id: string;
  amount: number;
  total_win: number;
  balance: number;
  scatters: number;
  capped: boolean;
  free?: { spins: Screen[]; win: number; awarded: number };
};

export const colOf = (i: number) => Math.floor(i / ROWS);
export const rowOf = (i: number) => i % ROWS;
export const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
/** Short form for the counters and the ranking: 500, 1K, 2.5K, 1.2M. */
export const short = (n: number) => {
  const a = Math.abs(n);
  const s = (v: number, unit: string) => `${Number(v.toFixed(Math.abs(v) < 10 ? 2 : 1))}${unit}`;
  if (a >= 1e6) return s(n / 1e6, 'M');
  if (a >= 1e4) return s(n / 1e3, 'K');
  return fmt(n);
};
/** One way's pay at this bet, in coins. */
export const perWay = (bet: number, pay: number) => Math.round(bet * SCALE * pay);
