/**
 * Speed Racing: shared rounds (30 s betting, 12 s race), run by the round
 * engine (db/round-cron.sql). Eight team badges sit around the track: four
 * big (×10 ×15 ×25 ×45) on top, four small (×5) below, plus two group bets.
 * The server draws one team per round with odds ∝ 1/multiplier, so every bet
 * returns about 97%. Ids and multipliers must match
 * scripts/apply-speed-racing.mjs (game_configs.meta.options).
 *
 * The board is laid out on the pack's Board.json canvas (860 × 1274).
 */

export const SLUG = 'speed_racing';
export const RTP = 97;
export const VERSION = 'version: 26.12.24b';

export type TeamId = 'bolt' | 'diamond' | 'flame' | 'crown' | 'flag' | 'wheel' | 'helmet' | 'gauge';
export type GroupId = 'all_big' | 'all_small';
export type OptionId = TeamId | GroupId;

export type Team = {
  id: TeamId;
  name: string;
  mult: number;
  big: boolean;
  /** Badge box (Mine tag + emblem + odds label), design px. */
  x: number;
  y: number;
  /** "All User" counter inside the track, design px (centre). */
  cx: number;
  cy: number;
};

/**
 * Board order: top row left→right, then bottom row left→right. The ids are
 * the option ids stored in the DB (rounds, bets); `name` is what players see.
 */
export const TEAMS: Team[] = [
  { id: 'bolt', name: 'Bugatti', mult: 10, big: true, x: 53, y: 302, cx: 158, cy: 576 },
  { id: 'diamond', name: 'Rolls-Royce', mult: 15, big: true, x: 256, y: 278, cx: 330, cy: 522 },
  { id: 'flame', name: 'Lamborghini', mult: 25, big: true, x: 459, y: 278, cx: 530, cy: 522 },
  { id: 'crown', name: 'Porsche', mult: 45, big: true, x: 662, y: 302, cx: 690, cy: 576 },
  { id: 'flag', name: 'Volkswagen', mult: 5, big: false, x: 53, y: 758, cx: 150, cy: 653 },
  { id: 'wheel', name: 'Mercedes-Benz', mult: 5, big: false, x: 256, y: 782, cx: 330, cy: 711 },
  { id: 'helmet', name: 'BMW', mult: 5, big: false, x: 459, y: 782, cx: 530, cy: 711 },
  { id: 'gauge', name: 'Chevrolet', mult: 5, big: false, x: 662, y: 758, cx: 700, cy: 653 },
];
export const TEAM: Record<TeamId, Team> = Object.fromEntries(TEAMS.map((t) => [t.id, t])) as Record<TeamId, Team>;
export const isTeam = (s: unknown): s is TeamId => typeof s === 'string' && s in TEAM;

/**
 * The winner's cell of the track grid, design px from the track art's corner
 * (the track sits at 23, 370): its dashed lanes (x 204 / 407 / 609, midline
 * y 244) cut it into 4 × 2 cells of 204 × 244, the size of the pack's
 * Highlight art. Top-row teams light the top half. The art is open at one
 * end; `low` cells flip it so its closed edge sits on the midline, as in the
 * reference. The page clips the cell to the track's outline.
 */
const CELL_X = [0, 204, 407, 609];
export function cellOf(id: TeamId): { x: number; y: number; low: boolean } {
  const t = TEAM[id];
  const col = TEAMS.filter((x) => x.big === t.big).indexOf(t);
  return { x: CELL_X[col], y: t.big ? 0 : 244, low: !t.big };
}

export type Group = { id: GroupId; name: string; mult: number; covers: TeamId[]; x: number; y: number };
export const GROUPS: Group[] = [
  { id: 'all_big', name: 'ALL BIG', mult: 4.37, covers: ['bolt', 'diamond', 'flame', 'crown'], x: 326, y: 1068 },
  { id: 'all_small', name: 'ALL SMALL', mult: 1.25, covers: ['flag', 'wheel', 'helmet', 'gauge'], x: 587, y: 1068 },
];
export const GROUP: Record<GroupId, Group> = Object.fromEntries(GROUPS.map((g) => [g.id, g])) as Record<GroupId, Group>;

export const MULT: Record<OptionId, number> = {
  ...(Object.fromEntries(TEAMS.map((t) => [t.id, t.mult])) as Record<TeamId, number>),
  all_big: 4.37,
  all_small: 1.25,
};

/** Does a bet on `opt` win when `winner` is drawn? (db option_wins) */
export function optionWins(opt: OptionId, winner: TeamId): boolean {
  if (opt === winner) return true;
  return opt in GROUP && GROUP[opt as GroupId].covers.includes(winner);
}
export const groupOf = (t: TeamId): GroupId => (TEAM[t].big ? 'all_big' : 'all_small');

/** What a set of stakes pays for a winner (each bet floored, as the server does). */
export function payoutFor(bets: Partial<Record<OptionId, number>>, winner: TeamId): number {
  let sum = 0;
  for (const [opt, amount] of Object.entries(bets) as Array<[OptionId, number]>) {
    if (amount > 0 && optionWins(opt, winner)) sum += Math.floor(amount * MULT[opt]);
  }
  return sum;
}

export const CHIPS = [
  { v: 500, label: '500', img: '/speed-racing/chip-500.webp', x: 25 },
  { v: 1000, label: '1K', img: '/speed-racing/chip-1k.webp', x: 157 },
  { v: 10000, label: '10K', img: '/speed-racing/chip-10k.webp', x: 289 },
  { v: 50000, label: '50K', img: '/speed-racing/chip-50k.webp', x: 421 },
  { v: 200000, label: '200K', img: '/speed-racing/chip-200k.webp', x: 553 },
] as const;
export const CHIP_Y = 956;
export const CHIP_SIZE = 102;

/**
 * Race timeline inside the 12 s spinning phase (ms from its start, which is
 * when betting closes). Timed to Bounty Racing's stop-ready-go.mp3: "stop"
 * at 0.1 s, "ready" at 1.8 s, "go" at 3.8 s.
 */
export const SPIN_MS = 12000;
export const BANNER_MS = 2400; // "START SELECTION" banner (1.4 s, ends on "go")
export const START_MS = 3800; // the car launches on "go"
export const LAND_MS = 9600; // the car has left: the result shows
export const RESULT_HOLD_MS = 3200; // result popup after the round is settled

/** Car badge art per team (public/speed-racing/badge-*.webp). */
const BADGE: Record<TeamId, string> = {
  bolt: '/speed-racing/badge-bugatti.webp',
  diamond: '/speed-racing/badge-rolls-royce.webp',
  flame: '/speed-racing/badge-lamborghini.webp',
  crown: '/speed-racing/badge-porsche.webp',
  flag: '/speed-racing/badge-volkswagen.webp',
  wheel: '/speed-racing/badge-mercedes-benz.webp',
  helmet: '/speed-racing/badge-bmw.webp',
  gauge: '/speed-racing/badge-chevrolet.webp',
};
export const TEAM_ART = (id: TeamId) => BADGE[id];
export const ODDS_ART = (mult: number, won: boolean) => `/speed-racing/odds-x${mult}${won ? '-won' : ''}.webp`;

/** Art needed before the board shows (the splash waits for it). */
export const UI_ART = [
  '/speed-racing/title.webp',
  '/speed-racing/btn-back.webp',
  '/speed-racing/btn-ranking.webp',
  '/speed-racing/btn-record.webp',
  '/speed-racing/btn-help.webp',
  '/speed-racing/total.webp',
  '/speed-racing/bean.webp',
  '/speed-racing/notice.webp',
  '/speed-racing/history.webp',
  '/speed-racing/new.webp',
  '/speed-racing/wifi.webp',
  '/speed-racing/track.webp',
  '/speed-racing/base.webp',
  '/speed-racing/base-won.webp',
  '/speed-racing/mine.webp',
  '/speed-racing/highlight.webp',
  '/speed-racing/timer.webp',
  '/speed-racing/label-big.webp',
  '/speed-racing/label-small.webp',
  '/speed-racing/group-big.webp',
  '/speed-racing/group-small.webp',
  '/speed-racing/group-big-won.webp',
  '/speed-racing/group-small-won.webp',
  '/speed-racing/chip-ring.webp',
  '/speed-racing/auto.webp',
  '/speed-racing/auto-blank.webp',
  '/speed-racing/profile.webp',
  '/speed-racing/avatar-frame.webp',
  '/speed-racing/avatar.webp',
  '/speed-racing/badge-bugatti.webp',
  '/speed-racing/badge-rolls-royce.webp',
  '/speed-racing/badge-lamborghini.webp',
  '/speed-racing/badge-porsche.webp',
  '/speed-racing/badge-volkswagen.webp',
  '/speed-racing/badge-mercedes-benz.webp',
  '/speed-racing/badge-bmw.webp',
  '/speed-racing/badge-chevrolet.webp',
  '/speed-racing/odds-x5.webp',
  '/speed-racing/odds-x10.webp',
  '/speed-racing/odds-x15.webp',
  '/speed-racing/odds-x25.webp',
  '/speed-racing/odds-x45.webp',
  '/speed-racing/chip-500.webp',
  '/speed-racing/chip-1k.webp',
  '/speed-racing/chip-10k.webp',
  '/speed-racing/chip-50k.webp',
  '/speed-racing/chip-200k.webp',
];
/** Race, settlement and popup art: loaded after the board shows. */
export const LATE_ART = [
  '/speed-racing/speed-lines.webp',
  '/speed-racing/start-base.webp',
  '/speed-racing/start-text.webp',
  '/speed-racing/car-race.webp',
  '/speed-racing/car-red.webp',
  '/speed-racing/odds-x5-won.webp',
  '/speed-racing/odds-x10-won.webp',
  '/speed-racing/odds-x15-won.webp',
  '/speed-racing/odds-x25-won.webp',
  '/speed-racing/odds-x45-won.webp',
  '/speed-racing/close.webp',
  '/speed-racing/rank-header.webp',
  '/speed-racing/rank-row.webp',
  '/speed-racing/rank-footer.webp',
  '/speed-racing/round-base.webp',
  '/speed-racing/round-card.webp',
  '/speed-racing/panel.webp',
  '/speed-racing/tabs-settings.webp',
  '/speed-racing/tabs-invest.webp',
  '/speed-racing/tabs-rules.webp',
  '/speed-racing/set-row.webp',
  '/speed-racing/set-track.webp',
  '/speed-racing/set-fill.webp',
  '/speed-racing/set-handle.webp',
  '/speed-racing/icon-sound.webp',
  '/speed-racing/icon-music.webp',
];

export function fmt(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}
/** 1.2K / 3.4M style for tight labels. */
export function short(n: number): string {
  const a = Math.abs(n);
  const trim = (v: number) => (v >= 100 ? v.toFixed(0) : v.toFixed(1).replace(/\.0$/, ''));
  if (a >= 1e9) return `${trim(n / 1e9)}B`;
  if (a >= 1e6) return `${trim(n / 1e6)}M`;
  if (a >= 1e4) return `${trim(n / 1e3)}K`;
  return fmt(n);
}
