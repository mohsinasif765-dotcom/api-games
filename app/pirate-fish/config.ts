/**
 * Pirate Fish — fish, odds and art shown to the player. The server decides
 * every catch (api-games-gateway src/lib/fish-game.ts PIRATE_FISH, RTP 97%):
 * keep the fish codes, multipliers and cost steps here in step with it.
 *
 * Sizes and speeds are in design units (the pack's 860-wide screen).
 */

export const SLUG = 'pirate_fish';
export const RTP = 97;
export const COST_STEPS = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
export const DEFAULT_COST = 100;
export const VERSION = 'version: 26.12.23';

export type FishClass = 'small' | 'mid' | 'big' | 'special' | 'boss';
export type FishDef = {
  code: string;
  name: string;
  art: string;
  /** Multipliers a catch can pay (low–high; equal for fixed fish). */
  min: number;
  max: number;
  /** Average multiplier (sets the catch chance on the server). */
  mean: number;
  cls: FishClass;
  /** Width on the 860-wide screen. */
  size: number;
  /** Design units per second. */
  speed: number;
  /** Side-view fish turn along their path; front-view ones only bob. */
  turn: boolean;
  /** The sprite faces left (mirrored to face right before turning). */
  left?: boolean;
  /** Angle of the nose in the right-facing sprite (radians, + = down). */
  tilt?: number;
  /** Auto Shoot tile art (fish of x20 and up). */
  tile?: string;
};

export const FISH: FishDef[] = [
  { code: 'clown', name: 'Clownfish', art: '/pirate-fish/fish-clown.webp', min: 2, max: 2, mean: 2, cls: 'small', size: 64, speed: 95, turn: true },
  { code: 'puffer', name: 'Blue Puffer', art: '/pirate-fish/fish-puffer.webp', min: 3, max: 3, mean: 3, cls: 'small', size: 60, speed: 80, turn: true },
  { code: 'green', name: 'Green Fish', art: '/pirate-fish/fish-green.webp', min: 5, max: 5, mean: 5, cls: 'small', size: 74, speed: 90, turn: true, left: true, tilt: 0.42 },
  { code: 'angel', name: 'Angelfish', art: '/pirate-fish/fish-angel.webp', min: 7, max: 7, mean: 7, cls: 'small', size: 72, speed: 85, turn: true, left: true },
  { code: 'sword', name: 'Swordfish', art: '/pirate-fish/fish-sword.webp', min: 10, max: 10, mean: 10, cls: 'mid', size: 128, speed: 110, turn: true, tilt: -0.5 },
  { code: 'dolphin', name: 'Dolphin', art: '/pirate-fish/fish-dolphin.webp', min: 15, max: 15, mean: 15, cls: 'mid', size: 130, speed: 95, turn: true, tilt: -0.28 },
  { code: 'octopus', name: 'Octopus', art: '/pirate-fish/fish-octopus.webp', min: 40, max: 40, mean: 40, cls: 'big', size: 150, speed: 55, turn: false, tile: '/pirate-fish/tile-octopus.webp' },
  { code: 'shark', name: 'Shark', art: '/pirate-fish/fish-shark.webp', min: 50, max: 50, mean: 50, cls: 'big', size: 190, speed: 70, turn: true, left: true, tile: '/pirate-fish/tile-shark.webp' },
  { code: 'ray', name: 'Golden Ray', art: '/pirate-fish/fish-ray.webp', min: 60, max: 60, mean: 60, cls: 'big', size: 190, speed: 65, turn: true, left: true, tilt: 0.12, tile: '/pirate-fish/tile-ray.webp' },
  { code: 'turtle', name: 'Treasure Turtle', art: '/pirate-fish/fish-turtle.webp', min: 20, max: 125, mean: 41.25, cls: 'special', size: 180, speed: 48, turn: false, tile: '/pirate-fish/tile-turtle.webp' },
  { code: 'monkey', name: 'Pirate Monkey', art: '/pirate-fish/fish-monkey.webp', min: 25, max: 150, mean: 51.3, cls: 'special', size: 170, speed: 50, turn: false, tile: '/pirate-fish/tile-monkey.webp' },
  { code: 'crab88', name: 'Lucky Crab 88', art: '/pirate-fish/fish-crab88.webp', min: 8, max: 88, mean: 27, cls: 'special', size: 180, speed: 46, turn: false, tile: '/pirate-fish/tile-crab88.webp' },
  { code: 'crab500', name: 'Lucky Crab 500', art: '/pirate-fish/fish-crab500.webp', min: 50, max: 500, mean: 134, cls: 'boss', size: 205, speed: 40, turn: false, tile: '/pirate-fish/tile-crab500.webp' },
  { code: 'crab1000', name: 'Lucky Crab 1000', art: '/pirate-fish/fish-crab1000.webp', min: 100, max: 1000, mean: 287, cls: 'boss', size: 215, speed: 38, turn: false, tile: '/pirate-fish/tile-crab1000.webp' },
  { code: 'ghost', name: 'Ghost Ship', art: '/pirate-fish/fish-ghost.webp', min: 100, max: 300, mean: 154.5, cls: 'boss', size: 230, speed: 40, turn: false, tile: '/pirate-fish/tile-ghost.webp' },
  { code: 'cat', name: 'Space Cat', art: '/pirate-fish/fish-cat.webp', min: 200, max: 1000, mean: 395, cls: 'boss', size: 200, speed: 42, turn: false, tile: '/pirate-fish/tile-cat.webp' },
  { code: 'skeleton', name: 'Skeleton Pirate', art: '/pirate-fish/fish-skeleton.webp', min: 300, max: 1200, mean: 555, cls: 'boss', size: 235, speed: 36, turn: false, tile: '/pirate-fish/tile-skeleton.webp' },
];
export const FISH_BY_CODE: Record<string, FishDef> = Object.fromEntries(FISH.map((f) => [f.code, f]));
export const MAX_MULT = 1200;
/** Auto Shoot's "under 20" box covers these. */
export const isUnder20 = (f: FishDef) => f.max < 20;
export const oddsText = (f: FishDef) => (f.min === f.max ? `x${f.min}` : `${f.min} - ${f.max}`);

/** Everything the sea and HUD show, loaded behind the splash. */
export const UI_ART = [
  '/pirate-fish/sea.webp',
  '/pirate-fish/cannon.webp',
  '/pirate-fish/coin.webp',
  '/pirate-fish/cost-base.webp',
  '/pirate-fish/cost-down.webp',
  '/pirate-fish/cost-up.webp',
  '/pirate-fish/nameplate.webp',
  '/pirate-fish/profile.webp',
  '/pirate-fish/wifi.webp',
  '/pirate-fish/timer.webp',
  '/pirate-fish/tool-exit.webp',
  '/pirate-fish/tool-settings.webp',
  '/pirate-fish/tool-lock.webp',
  '/pirate-fish/tool-lock-on.webp',
  '/pirate-fish/tool-auto.webp',
  '/pirate-fish/tool-auto-on.webp',
  '/pirate-fish/tool-tile.webp',
];
/** Panel art, loaded after the game is up. */
export const PANEL_ART = [
  '/pirate-fish/panel-help.webp',
  '/pirate-fish/panel-auto.webp',
  '/pirate-fish/panel-settings.webp',
  '/pirate-fish/title-help.webp',
  '/pirate-fish/title-auto.webp',
  '/pirate-fish/title-blank.webp',
  '/pirate-fish/tile-frame.webp',
  '/pirate-fish/close.webp',
  '/pirate-fish/check-on.webp',
  '/pirate-fish/check-off.webp',
  '/pirate-fish/btn-select.webp',
  '/pirate-fish/btn-deselect.webp',
  '/pirate-fish/btn-start.webp',
  '/pirate-fish/field.webp',
  '/pirate-fish/step-minus.webp',
  '/pirate-fish/step-plus.webp',
  '/pirate-fish/slider-track.webp',
  '/pirate-fish/slider-knob.webp',
  '/pirate-fish/tile-octopus.webp',
  '/pirate-fish/tile-shark.webp',
  '/pirate-fish/tile-ray.webp',
  '/pirate-fish/tile-turtle.webp',
  '/pirate-fish/tile-monkey.webp',
  '/pirate-fish/tile-crab88.webp',
  '/pirate-fish/tile-crab500.webp',
  '/pirate-fish/tile-crab1000.webp',
  '/pirate-fish/tile-ghost.webp',
  '/pirate-fish/tile-skeleton.webp',
  '/pirate-fish/tile-cat.webp',
];

export type HitResult = { id: number; kill: boolean; mult?: number; win?: number; void?: true };
export type FireResponse = {
  round_id: string;
  bet_id: string;
  /** Coins charged for this batch. */
  amount: number;
  cost: number;
  total_win: number;
  balance: number;
  hits: HitResult[];
};

export const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
export const short = (n: number) => {
  const a = Math.abs(n);
  const s = (v: number, unit: string) => `${Number(v.toFixed(Math.abs(v) < 10 ? 2 : 1))}${unit}`;
  if (a >= 1e9) return s(n / 1e9, 'B');
  if (a >= 1e6) return s(n / 1e6, 'M');
  if (a >= 1e4) return s(n / 1e3, 'K');
  return fmt(n);
};
