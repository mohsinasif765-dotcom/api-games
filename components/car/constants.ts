export type CarBrand = {
  id: string;
  name: string;
  multiplier: number;
  color: string;
  logo: string;
};

export type FlyingCoin = {
  id: number;
  brandId: string;
  value: number;
  x: number;
  y: number;
  tx: number;
  ty: number;
  /** in = chip flies onto a box and stays. out = chips leave on result. */
  phase: 'in' | 'out';
  /** Offset inside the bet box, roughly -1..1 */
  ox: number;
  oy: number;
};

export type PlacedChip = {
  id: number;
  brandId: string;
  value: number;
  ox: number;
  oy: number;
};

export type WinnerInfo = {
  name: string;
  amount: number;
  avatar: string;
  brand: CarBrand;
  isUserWin?: boolean;
  /** Top winners of the round (up to 3) for the result sheet. */
  top?: { name: string; avatar: string; amount: number }[];
  /** All of this player's stakes this round (0 = sat out). */
  myBet?: number;
  /** What this player won this round (stake on the winner × multiplier). */
  myWin?: number;
  roundNo?: string;
};

export type CarRingIcon = {
  id: string;
  brandId: string;
  src: string;
  name: string;
  /** Box width × this on the ring, for wide logos (height stays the same). */
  wide?: number;
};

/** Same multipliers as football board boxes — car brands mapped by X. */
export const CAR_BRANDS: CarBrand[] = [
  { id: 'bugatti', name: 'Bugatti', multiplier: 100, color: '#FF0000', logo: '/bugati.webp' },
  { id: 'bentley', name: 'Bentley', multiplier: 88, color: '#00FF00', logo: '/assets/car/bentley-badge.webp' },
  { id: 'ferrari', name: 'Ferrari', multiplier: 66, color: '#FFFF00', logo: '/assets/car/ferrari-badge.webp' },
  { id: 'lamborghini', name: 'Lamborghini', multiplier: 50, color: '#FFA500', logo: '/lamborgini.webp' },
  { id: 'porsche', name: 'Porsche', multiplier: 30, color: '#0000FF', logo: '/assets/porche.webp' },
  { id: 'landrover', name: 'Land Rover', multiplier: 20, color: '#8B4513', logo: '/landrover.webp' },
  { id: 'jaguar', name: 'Jaguar', multiplier: 18, color: '#808080', logo: '/assets/car/jaguar-badge.webp' },
  { id: 'mercedes', name: 'Mercedes', multiplier: 8, color: '#C0C0C0', logo: '/mercdees.webp' },
  { id: 'vw', name: 'VW', multiplier: 5, color: '#ADD8E6', logo: '/assets/vw.webp' },
  { id: 'bmw', name: 'BMW', multiplier: 2, color: '#FFFFFF', logo: '/bmww.webp' },
];

/**
 * Inner bet grid (left→right, top→bottom) matching football board art:
 * x2 x5 / x8 x18 / x66 x50 / x100 x88 / x30 x20
 */
export const BET_GRID_ORDER: string[] = [
  'bmw', // x2
  'vw', // x5
  'mercedes', // x8
  'jaguar', // x18
  'ferrari', // x66
  'lamborghini', // x50
  'bugatti', // x100
  'bentley', // x88
  'porsche', // x30
  'landrover', // x20
];

/**
 * 16 outer ring logos clockwise from 12 o'clock — same layout as football,
 * car logos only (some brands appear twice like football crests).
 */
export const RING_ICONS: CarRingIcon[] = [
  { id: 'ring_01', brandId: 'bugatti', src: '/bugati.webp', name: 'Bugatti' },
  { id: 'ring_02', brandId: 'bmw', src: '/bmww.webp', name: 'BMW' },
  { id: 'ring_03', brandId: 'mercedes', src: '/mercdees.webp', name: 'Mercedes' },
  { id: 'ring_04', brandId: 'vw', src: '/assets/vw.webp', name: 'VW' },
  { id: 'ring_05', brandId: 'lamborghini', src: '/lamborgini.webp', name: 'Lamborghini' },
  { id: 'ring_06', brandId: 'porsche', src: '/assets/porche.webp', name: 'Porsche' },
  { id: 'ring_07', brandId: 'landrover', src: '/landrover.webp', name: 'Land Rover' },
  { id: 'ring_08', brandId: 'jaguar', src: '/assets/car/jaguar-badge.webp', name: 'Jaguar' },
  { id: 'ring_09', brandId: 'bentley', src: '/assets/car/bentley-badge.webp', name: 'Bentley', wide: 2.4 },
  { id: 'ring_10', brandId: 'bmw', src: '/bmww.webp', name: 'BMW' },
  { id: 'ring_11', brandId: 'porsche', src: '/assets/porche.webp', name: 'Porsche' },
  { id: 'ring_12', brandId: 'jaguar', src: '/assets/car/jaguar-badge.webp', name: 'Jaguar' },
  { id: 'ring_13', brandId: 'ferrari', src: '/assets/car/ferrari-badge.webp', name: 'Ferrari' },
  { id: 'ring_14', brandId: 'landrover', src: '/landrover.webp', name: 'Land Rover' },
  { id: 'ring_15', brandId: 'mercedes', src: '/mercdees.webp', name: 'Mercedes' },
  { id: 'ring_16', brandId: 'vw', src: '/assets/vw.webp', name: 'VW' },
];

export const INNER_BOARD = '/football/inner_boxes/inner_board_all_boxes.webp';
/* Inner pitch + logos on the red band (wheelStage = 100%) */
export const INNER_BOARD_PCT = 74;
export const PITCH_GRID_PCT = 78;
export const RING_LOGO_RADIUS_PCT = 43.4;
export const RING_LOGO_SIZE_PCT = 6.4;

export const CHIP_VALUES = [200, 500, 1000, 5000, 30000] as const;

const COIN_BTN = '/football/football_coin_buttons_transparent_trimmed';

export const CHIPS = [
  {
    amount: 200,
    image: `${COIN_BTN}/coin_button_200.webp`,
    face: '/euro-roulette/chips/chip_200.webp',
    label: '200',
  },
  {
    amount: 500,
    image: `${COIN_BTN}/coin_button_500.webp`,
    face: '/euro-roulette/chips/chip_500.webp',
    label: '500',
  },
  {
    amount: 1000,
    image: `${COIN_BTN}/coin_button_1000.webp`,
    face: '/euro-roulette/chips/chip_1k.webp',
    label: '1K',
  },
  {
    amount: 5000,
    image: `${COIN_BTN}/coin_button_5000.webp`,
    face: '/euro-roulette/chips/chip_5k.webp',
    label: '5K',
  },
  {
    amount: 30000,
    image: `${COIN_BTN}/coin_button_30000.webp`,
    face: '/fruit-party/chips/chip_50k.webp',
    label: '30K',
  },
] as const;

export function brandById(id: string): CarBrand | undefined {
  return CAR_BRANDS.find((b) => b.id === id);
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

export function segmentAngleDeg(index: number, total = RING_ICONS.length): number {
  return (index * 360) / total - 90;
}

export function ringIconForBrand(brandId: string): CarRingIcon | undefined {
  return RING_ICONS.find((icon) => icon.brandId === brandId);
}

export function pickWinRingIndex(brandId: string): number {
  const matches = RING_ICONS.map((icon, i) =>
    icon.brandId === brandId ? i : -1,
  ).filter((i) => i >= 0);
  if (matches.length === 0) return 0;
  return matches[Math.floor(Math.random() * matches.length)];
}

export function chipFaceForAmount(amount: number): string {
  const exact = CHIPS.find((c) => c.amount === amount);
  if (exact) return exact.face;
  let best: (typeof CHIPS)[number] = CHIPS[0];
  for (const c of CHIPS) {
    if (c.amount <= amount) best = c;
  }
  return best.face;
}

/** Solid substitute for glass-* (no backdrop-filter) on mobile WebView. */
export function surfaceClass(lite: boolean, kind: 'card' | 'dark' = 'card'): string {
  if (lite) {
    return kind === 'dark'
      ? 'bg-black/80 border border-white/5'
      : 'bg-black/80 border border-white/10';
  }
  return kind === 'dark' ? 'glass-dark' : 'glass-card';
}
