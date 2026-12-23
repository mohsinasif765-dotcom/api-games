#!/usr/bin/env node
/**
 * Ace Cascade art → public/ace-cascade (webp), from raw-asstes/SuperAce_Assets.
 *
 * - Vector pieces (SVG/…) are rendered at ~3× their CSS size so they stay sharp.
 * - Raster pieces (card faces, icons) are resized from PNG/….
 * - Made here (not in the pack): heart, diamond and club cards, the gold ace
 *   and the game title. The pack's "SuperAce" title and its rules diagram that
 *   shows that name are not used: that name belongs to another company's game.
 * - From SuperAce_Rules/: the wild card and the rules popup diagrams.
 * - From SuperAce_Splash/: the loading screen (art, blurred fill, loader bar).
 * - The background is cut in three: top (curtain), a felt band that stretches
 *   on tall phones, and bottom (rim + damask).
 *
 *   node scripts/build-ace-cascade-assets.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const SRC = path.resolve('../raw-asstes/SuperAce_Assets');
const OUT = path.resolve('public/ace-cascade');
fs.mkdirSync(OUT, { recursive: true });

const src = (p) => path.join(SRC, p);
const out = (name) => path.join(OUT, name);
const sizes = [];

async function save(img, name, quality = 85) {
  await img.webp({ quality, effort: 6, alphaQuality: 90 }).toFile(out(name));
  const m = await sharp(out(name)).metadata();
  sizes.push(`${name} ${m.width}x${m.height} ${(fs.statSync(out(name)).size / 1024).toFixed(1)}KB`);
}

/** Render an SVG (file or string) at a given width. */
function svg(input, width) {
  const buf = Buffer.isBuffer(input) ? input : fs.readFileSync(src(input));
  return sharp(buf, { density: 300 }).resize({ width });
}

// ─── background (1024×1536): top 0–700, felt band 700–900, bottom 900–1536 ──
{
  const bg = src('PNG/Background.png');
  await save(sharp(bg).extract({ left: 0, top: 0, width: 1024, height: 700 }), 'bg-top.webp', 78);
  await save(sharp(bg).extract({ left: 0, top: 700, width: 1024, height: 200 }), 'bg-mid.webp', 78);
  await save(sharp(bg).extract({ left: 0, top: 900, width: 1024, height: 636 }), 'bg-bot.webp', 78);
}

// ─── header, bar, tray, footer, controls ───────────────────────────────────
const vector = [
  ['SVG/Controls/Back_Button.svg', 'btn-back.webp', 132],
  ['SVG/Controls/Settings_Button.svg', 'btn-settings.webp', 132],
  ['SVG/Controls/Records_Button.svg', 'btn-records.webp', 132],
  ['SVG/Controls/Stats_Button.svg', 'btn-stats.webp', 132],
  ['SVG/Controls/Help_Button.svg', 'btn-help.webp', 132],
  ['SVG/Controls/Minus_Button.svg', 'btn-minus.webp', 132],
  ['SVG/Controls/Plus_Button.svg', 'btn-plus.webp', 132],
  ['SVG/Controls/Turbo_Button.svg', 'btn-turbo.webp', 132],
  ['SVG/Controls/Auto_Button.svg', 'btn-auto.webp', 132],
  ['SVG/Header/Wallet_Blank.svg', 'wallet.webp', 480],
  ['SVG/Header/Multiplier_Blank.svg', 'bar.webp', 1100],
  ['SVG/Header/Reel_Tray.svg', 'tray.webp', 1000],
  ['SVG/Settings/Blank.svg', 'panel-settings.webp', 900],
  ['SVG/Settings/Track.svg', 'slider-track.webp', 700],
  ['SVG/Settings/Fill.svg', 'slider-fill.webp', 700],
  ['SVG/Settings/Handle.svg', 'slider-knob.webp', 96],
  ['SVG/Settings/Cross.svg', 'close.webp', 72],
  ['SVG/Leaderboard/Blank.svg', 'panel-board.webp', 900],
  ['SVG/Leaderboard/Tab_Active.svg', 'tab-on.webp', 460],
  ['SVG/Leaderboard/Tab_Inactive.svg', 'tab-off.webp', 460],
  ['SVG/Leaderboard/Row_Frame.svg', 'row.webp', 800],
  ['SVG/Leaderboard/Rank_Plate.svg', 'rank-plate.webp', 150],
  ['SVG/Leaderboard/My_Row_Blank.svg', 'row-mine.webp', 900],
];
for (const [file, name, w] of vector) await save(svg(file, w), name);
for (const n of [1, 2, 3, 5]) {
  await save(svg(`SVG/Header/Multiplier_${n}_On.svg`, 170), `x${n}-on.webp`);
  await save(svg(`SVG/Header/Multiplier_${n}_Off.svg`, 170), `x${n}-off.webp`);
}
const raster = [
  ['PNG/Header/Coin.png', 'coin.webp', 72],
  ['PNG/Header/Balance_Plus.png', 'wallet-plus.webp', 96],
  ['PNG/Header/Wild_Green.png', 'jester-green.webp', 150],
  ['PNG/Header/Wild_Red.png', 'jester-red.webp', 150],
  ['PNG/Footer/Spin.png', 'spin.webp', 260],
  ['PNG/Footer/Turbo_Off.png', 'btn-turbo-off.webp', 132],
  ['PNG/Settings/Music.png', 'icon-music.webp', 96],
  ['PNG/Settings/Sound.png', 'icon-sound.webp', 96],
  ['PNG/Leaderboard/Avatar.png', 'avatar.webp', 120],
  ['PNG/Leaderboard/Coin.png', 'coin-small.webp', 60],
];
for (const [file, name, w] of raster) await save(sharp(src(file)).resize({ width: w }), name);

// ─── cards: 254×332 (2/3 of the pack's 381×498) ────────────────────────────
const CW = 254;
const CH = 332;
const card = (img) => img.resize(CW, CH);
for (const [file, name] of [
  ['Ace', 'ace'],
  ['King', 'king'],
  ['Queen', 'queen'],
  ['Jack', 'jack'],
  ['Spade', 'spade'],
  ['King_Gold', 'king-g'],
  ['Queen_Gold', 'queen-g'],
  ['Jack_Gold', 'jack-g'],
]) {
  await save(card(sharp(src(`PNG/Cards/${file}.png`))), `card-${name}.webp`, 84);
}

const whiteBlank = fs.readFileSync(src('SVG/Cards/White_Blank.svg'), 'utf8');
/** White card with one big suit, centred like the pack's spade (60% wide). */
function suitCard(pathD, stops) {
  const grad = `<linearGradient id="suit" x1="0" y1="0" x2="0.35" y2="1">${stops
    .map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`)
    .join('')}</linearGradient>`;
  // Suit drawn in a 100×100 box, placed at 76 units wide around (63.5, 83).
  const body =
    `<g transform="translate(25.5 45) scale(0.76)">` +
    `<path d="${pathD}" fill="url(#suit)"/>` +
    `<path d="${pathD}" fill="none" stroke="rgba(0,0,0,0.25)" stroke-width="1.2"/>` +
    `<ellipse cx="34" cy="30" rx="13" ry="8" fill="#fff" opacity="0.22" transform="rotate(-30 34 30)"/>` +
    `</g>`;
  return Buffer.from(
    whiteBlank.replace('</defs>', `${grad}</defs>`).replace('</svg>', `${body}</svg>`),
  );
}
const HEART =
  'M50 94 C 26 72, 2 54, 2 30 C 2 13, 14 3, 28 3 C 39 3, 46 10, 50 19 C 54 10, 61 3, 72 3 C 86 3, 98 13, 98 30 C 98 54, 74 72, 50 94 Z';
const DIAMOND = 'M50 0 Q 66 28 88 50 Q 66 72 50 100 Q 34 72 12 50 Q 34 28 50 0 Z';
const CLUB =
  'M50 4 A 21 21 0 0 1 66 39 A 21 21 0 1 1 57 74 Q 59 88 70 98 L 30 98 Q 41 88 43 74 A 21 21 0 1 1 34 39 A 21 21 0 0 1 50 4 Z';
const RED = [
  [0, '#ff5d66'],
  [0.45, '#d8162b'],
  [1, '#86081a'],
];
const NAVY = [
  [0, '#3d5480'],
  [0.45, '#1b2847'],
  [1, '#0a1224'],
];
await save(card(sharp(suitCard(HEART, RED), { density: 300 })), 'card-heart.webp', 84);
await save(card(sharp(suitCard(DIAMOND, RED), { density: 300 })), 'card-diamond.webp', 84);
await save(card(sharp(suitCard(CLUB, NAVY), { density: 300 })), 'card-club.webp', 84);

// Gold ace: the ace face multiplied onto the pack's gold blank.
{
  const gold = await sharp(src('SVG/Cards/Gold_Blank.svg'), { density: 300 })
    .resize(381, 498)
    .png()
    .toBuffer();
  const ace = await sharp(src('PNG/Cards/Ace.png')).resize(381, 498).png().toBuffer();
  const merged = await sharp(gold).composite([{ input: ace, blend: 'multiply' }]).png().toBuffer();
  // Keep the gold blank's own outline (multiply darkens the ace's white edge).
  await save(card(sharp(merged)), 'card-ace-g.webp', 84);
}

// Wild: the rules pack's blue jester card (the joker a golden card flips into).
// It is wider than a card (289×332 after trim): fit to the card's width with a
// slight squeeze, centred, so it never touches its neighbours.
const RULES = path.join(SRC, 'SuperAce_Rules');
const rules = (p) => path.join(RULES, p);
{
  const jester = await sharp(rules('PNG/Special/Wild_Blue.png'))
    .trim({ threshold: 1 })
    .resize(CW, 306, { fit: 'fill' })
    .png()
    .toBuffer();
  const img = sharp({
    create: { width: CW, height: CH, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  }).composite([{ input: jester, left: 0, top: Math.round((CH - 306) / 2) }]);
  await save(sharp(await img.png().toBuffer()), 'card-wild.webp', 86);
}

// ─── rules popup diagrams (the pack's, minus anything about scatter or the
// big joker, which this game does not have) ───────────────────────────────────
for (const [file, name, w] of [
  ['PNG/Diagrams/Flip.png', 'rules-flip.webp', 520],
  ['PNG/Diagrams/Combo.png', 'rules-combo.webp', 520],
  ['PNG/Examples/All_Grids.png', 'rules-ways.webp', 760],
]) {
  await save(sharp(rules(file)).trim({ threshold: 1 }).resize({ width: w }), name);
}

// ─── splash (SuperAce_Splash/, no title in it): the art with soft edges (CSS
// fills the rest of tall or wide screens with its green) and the loader bar.
{
  const SPLASH = path.join(SRC, 'SuperAce_Splash');
  const art = path.join(SPLASH, 'SuperAce_Clean.png');
  const { width: W, height: H } = await sharp(art).metadata();
  // Alpha ramps to 0 over the outer 7% (top/bottom) and 8% (sides; phones
  // crop 10% of each side anyway).
  const fy = Math.round(H * 0.07);
  const fx = Math.round(W * 0.08);
  const alpha = Buffer.alloc(W * H);
  const ease = (t) => (t >= 1 ? 1 : t * t * (3 - 2 * t));
  for (let y = 0; y < H; y++) {
    const ay = ease(Math.min(y, H - 1 - y) / fy);
    for (let x = 0; x < W; x++) {
      alpha[y * W + x] = Math.round(255 * ay * ease(Math.min(x, W - 1 - x) / fx));
    }
  }
  const rgb = await sharp(art).removeAlpha().raw().toBuffer();
  await save(
    sharp(rgb, { raw: { width: W, height: H, channels: 3 } }).joinChannel(alpha, {
      raw: { width: W, height: H, channels: 1 },
    }),
    'splash-art.webp',
    80,
  );
  await save(sharp(path.join(SPLASH, 'Track.png')), 'splash-track.webp', 90);
  await save(sharp(path.join(SPLASH, 'Fill.png')), 'splash-fill.webp', 90);
}

// ─── title: our own word mark ───────────────────────────────────────────────
{
  const t = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1040" height="200" viewBox="0 0 1040 200">
      <defs>
        <linearGradient id="f" x2="0" y2="1">
          <stop offset="0" stop-color="#fffbe0"/><stop offset=".45" stop-color="#ffd35a"/>
          <stop offset=".55" stop-color="#e9a21c"/><stop offset="1" stop-color="#fff1a8"/>
        </linearGradient>
        <filter id="s" x="-10%" y="-30%" width="120%" height="160%">
          <feDropShadow dx="0" dy="6" stdDeviation="5" flood-color="#2a0500" flood-opacity=".85"/>
        </filter>
      </defs>
      <g filter="url(#s)" font-family="Georgia, 'Times New Roman', serif" font-weight="700"
         font-size="112" letter-spacing="4" text-anchor="middle">
        <text x="520" y="142" fill="none" stroke="#5a1a00" stroke-width="16" stroke-linejoin="round">ACE CASCADE</text>
        <text x="520" y="142" fill="url(#f)" stroke="#fff6c8" stroke-width="2">ACE CASCADE</text>
      </g>
    </svg>`,
  );
  await save(sharp(t, { density: 144 }).resize({ width: 900 }), 'title.webp', 88);
}

console.log(sizes.join('\n'));
const total = fs.readdirSync(OUT).reduce((s, f) => s + fs.statSync(out(f)).size, 0);
console.log(`\n${fs.readdirSync(OUT).length} files, ${(total / 1024).toFixed(0)} KB`);
