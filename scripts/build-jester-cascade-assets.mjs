#!/usr/bin/env node
/**
 * Jester Cascade art → public/jester-cascade (webp), from raw-asstes/PokerAce_UI.
 *
 * - The pack's name is another company's game: its Logo, Wordmark and the
 *   "PokerAce" lettering in Splash/Clean are not used. The splash background
 *   is Clean with the logo painted over by matching rays; the jester hat, wild
 *   fan and our own title are laid on top in the page.
 * - Popups use the blank frames (the pack's sample rows and previews show
 *   real players' names and photos).
 * - The board background is cut in four: wood top, a felt band that stretches
 *   on tall phones, wood bottom, damask.
 *
 *   node scripts/build-jester-cascade-assets.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const SRC = path.resolve('../raw-asstes/PokerAce_UI/PNG');
const OUT = path.resolve('public/jester-cascade');
fs.mkdirSync(OUT, { recursive: true });

const src = (p) => path.join(SRC, p);
const sizes = [];
async function save(img, name, quality = 84) {
  const file = path.join(OUT, name);
  await img.webp({ quality, alphaQuality: 90, effort: 6 }).toFile(file);
  const m = await sharp(file).metadata();
  sizes.push(`${name} ${m.width}x${m.height} ${(fs.statSync(file).size / 1024).toFixed(1)}KB`);
}
const resized = (file, width) => sharp(src(file)).resize({ width, withoutEnlargement: true });

// ─── board background (1145×1374 = the 868×1040 design × 1.319) ─────────────
{
  const bg = src('Board/Background.png');
  // Design rows: 0–300 top, 300–400 felt band, 400–818 wood bottom, 818–1040 damask.
  const cut = (top, bottom) => sharp(bg).extract({ left: 0, top, width: 1145, height: bottom - top });
  await save(cut(0, 396), 'bg-top.webp', 82);
  await save(cut(396, 528), 'bg-mid.webp', 82);
  await save(cut(528, 1079), 'bg-bot.webp', 82);
  await save(cut(1079, 1374), 'bg-damask.webp', 80);
  // Below it on tall phones: rows 1105–1374 (no wood edge or shadow) mirrored
  // then straight, so it repeats without a seam and starts where the slice ends.
  const plain = await cut(1105, 1374).png().toBuffer();
  const flipped = await sharp(plain).flip().png().toBuffer();
  await save(
    sharp({ create: { width: 1145, height: 538, channels: 3, background: '#000' } }).composite([
      { input: flipped, top: 0, left: 0 },
      { input: plain, top: 269, left: 0 },
    ]),
    'bg-damask-tile.webp',
    78,
  );
}

// ─── board pieces, buttons, popup frames ─────────────────────────────────────
for (const [file, name, w] of [
  ['Board/Multiplier_Blank.png', 'bar.webp', 660],
  ['Board/X1.png', 'x1-off.webp', 120],
  ['Board/X2.png', 'x2-off.webp', 120],
  ['Board/X3.png', 'x3-off.webp', 120],
  ['Board/X5.png', 'x5-off.webp', 120],
  ['Board/X1_On.png', 'x1-on.webp', 120],
  ['Board/X2_On.png', 'x2-on.webp', 120],
  ['Board/X3_On.png', 'x3-on.webp', 120],
  ['Board/X5_On.png', 'x5-on.webp', 120],
  ['Board/Shutter.png', 'shutter.webp', 200],
  ['Board/Win_Blank.png', 'win-panel.webp', 663],
  ['Board/Win_Label.png', 'win-label.webp', 160],
  ['Board/Signal.png', 'signal.webp', 64],
  ['Buttons/Back.png', 'btn-back.webp', 140],
  ['Buttons/Sound.png', 'btn-sound.webp', 140],
  ['Buttons/Muted.png', 'btn-muted.webp', 140],
  ['Buttons/Ranking.png', 'btn-ranking.webp', 140],
  ['Buttons/Rules.png', 'btn-rules.webp', 140],
  ['Buttons/Record.png', 'btn-record.webp', 140],
  ['Buttons/Spin_Blank.png', 'spin-base.webp', 300],
  ['Buttons/Spin_Arrows.png', 'spin-arrows.webp', 200],
  ['Buttons/Turbo.png', 'btn-turbo.webp', 280],
  ['Buttons/Auto.png', 'btn-auto.webp', 280],
  ['Buttons/Minus.png', 'btn-minus.webp', 120],
  ['Buttons/Plus.png', 'btn-plus.webp', 120],
  ['Buttons/Bet_Blank.png', 'bet-pill.webp', 400],
  ['Buttons/Balance_Blank.png', 'balance-pill.webp', 460],
  ['Buttons/Coin.png', 'coin.webp', 100],
  ['Buttons/Avatar_Frame.png', 'avatar-ring.webp', 220],
  ['Buttons/Add.png', 'btn-add.webp', 100],
  ['Frames/RANKING_Blank.png', 'frame-ranking.webp', 780],
  ['Frames/RECORD_Blank.png', 'frame-record.webp', 780],
  ['Frames/RULES_Blank.png', 'frame-rules.webp', 780],
  ['Ranking/Close.png', 'close.webp', 120],
  ['Ranking/Row_Blank.png', 'row.webp', 724],
  ['Ranking/My_Row_Blank.png', 'row-mine.webp', 808],
  ['Ranking/Crown_1.png', 'rank-1.webp', 120],
  ['Ranking/Crown_2.png', 'rank-2.webp', 120],
  ['Ranking/Crown_3.png', 'rank-3.webp', 120],
  ['Ranking/Rank_4.png', 'rank-4.webp', 100],
  ['Ranking/Rank_5.png', 'rank-5.webp', 100],
  ['Ranking/Rank_6.png', 'rank-6.webp', 100],
  ['Ranking/Rank_7.png', 'rank-7.webp', 100],
  ['Ranking/Rank_8.png', 'rank-8.webp', 100],
  ['Ranking/Rank_Disc.png', 'rank-disc.webp', 100],
  ['Ranking/Unranked.png', 'rank-none.webp', 100],
  ['Ranking/DAY_On.png', 'tab-day-on.webp', 450],
  ['Ranking/DAY_Off.png', 'tab-day-off.webp', 450],
  ['Ranking/WEEK_On.png', 'tab-week-on.webp', 450],
  ['Ranking/WEEK_Off.png', 'tab-week-off.webp', 450],
  ['Ranking/Tab_On.png', 'tab-on.webp', 300],
  ['Record/Today_No_Value.png', 'box-today.webp', 480],
  ['Record/Monthly_No_Value.png', 'box-month.webp', 480],
  ['Record/No_Data_Icon.png', 'no-data.webp', 200],
  ['Rules/Content_Blank.png', 'rules-content.webp', 732],
  ['Rules/Pay_Table_Label.png', 'label-paytable.webp', 720],
  ['Rules/Golden_Card_Label.png', 'label-golden.webp', 720],
  ['Rules/Combo_Multiplier_Label.png', 'label-combo.webp', 720],
  ['Rules/FREE_GAME_Label.png', 'label-free.webp', 720],
  ['Rules/Game_Rules_Label.png', 'label-rules.webp', 720],
  ['Rules/Arrow_Left.png', 'arrow-left.webp', 110],
  ['Rules/Arrow_Right.png', 'arrow-right.webp', 110],
  ['Rules/Arrow_Left_Disabled.png', 'arrow-left-off.webp', 110],
  ['Rules/Arrow_Right_Disabled.png', 'arrow-right-off.webp', 110],
  ['Rules/Dot_On.png', 'dot-on.webp', 40],
  ['Rules/Dot_Off.png', 'dot-off.webp', 40],
  ['Rules/Winning_Ways.png', 'rules-ways.webp', 680],
  ['Diagrams/Golden_Card.png', 'rules-golden.webp', 560],
  ['Diagrams/Combo.png', 'rules-combo.webp', 520],
  ['Diagrams/Free_Game.png', 'rules-free.webp', 560],
  ['Paytable/Ace_Empty.png', 'pay-a.webp', 500],
  ['Paytable/King_Empty.png', 'pay-k.webp', 500],
  ['Paytable/Queen_Empty.png', 'pay-q.webp', 500],
  ['Paytable/Jack_Empty.png', 'pay-j.webp', 500],
  ['Paytable/Spade_Empty.png', 'pay-s.webp', 500],
  ['Paytable/Heart_Empty.png', 'pay-h.webp', 500],
  ['Paytable/Diamond_Empty.png', 'pay-d.webp', 500],
  ['Paytable/Club_Empty.png', 'pay-c.webp', 500],
  ['Effects/Glow.png', 'glow.webp', 300],
  ['Splash/Jester_Hat.png', 'splash-hat.webp', 640],
  ['Splash/Wild_Fan.png', 'splash-fan.webp', 460],
  ['Splash/Loader_Track.png', 'loader-track.webp', 650],
  ['Splash/Loader_Fill.png', 'loader-fill.webp', 638],
]) {
  await save(resized(file, w), name);
}

// ─── cards: 236×308 (the pack's faces are 200–312 wide) ─────────────────────
const CW = 236;
const CH = 308;
const card = (file) => sharp(src(file)).resize(CW, CH, { fit: 'fill' });
for (const [file, code] of [
  ['Ace', 'a'],
  ['King', 'k'],
  ['Queen', 'q'],
  ['Jack', 'j'],
  ['Spade', 's'],
  ['Heart', 'h'],
  ['Diamond', 'd'],
  ['Club', 'c'],
]) {
  await save(card(`Cards/${file}.png`), `card-${code}.webp`);
  await save(card(`Cards/${file}_Gold.png`), `card-${code}-g.webp`);
}
/** A piece that is not card-shaped, centred on a transparent card. */
async function onCard(file, w, h, name) {
  const piece = await sharp(src(file)).trim({ threshold: 1 }).resize(w, h, { fit: 'fill' }).png().toBuffer();
  const img = sharp({ create: { width: CW, height: CH, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: piece, left: Math.round((CW - w) / 2), top: Math.round((CH - h) / 2) }]);
  await save(sharp(await img.png().toBuffer()), name, 86);
}
// The jester card is wider than a card: fit to the width, slight squeeze.
await onCard('Cards/Wild_Red.png', CW, 290, 'card-wild.webp');
await onCard('Cards/Scatter.png', CW, 232, 'card-scatter.webp');

// ─── avatar placeholder (the pack's avatars are real people's photos) ───────
await save(
  sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 100 100">
        <defs><linearGradient id="b" x2="0" y2="1"><stop offset="0" stop-color="#5a7fb8"/><stop offset="1" stop-color="#22355e"/></linearGradient></defs>
        <circle cx="50" cy="50" r="50" fill="url(#b)"/>
        <circle cx="50" cy="40" r="17" fill="#e8eef8"/>
        <path d="M18 88 Q 22 62 50 62 Q 78 62 82 88 Z" fill="#e8eef8"/>
      </svg>`,
    ),
  ),
  'avatar.webp',
);

// ─── splash: Clean with its logo painted over by matching rays ──────────────
{
  const W = 1145;
  const H = 1374;
  // Rays and glow like the pack's, converging behind the logo.
  const cx = 572;
  const cy = 560;
  const rays = [];
  for (let i = 0; i < 36; i++) {
    const a0 = (i / 36) * Math.PI * 2;
    const a1 = a0 + Math.PI / 60;
    const r = 1400;
    rays.push(
      `<path d="M${cx} ${cy} L${cx + r * Math.cos(a0)} ${cy + r * Math.sin(a0)} L${cx + r * Math.cos(a1)} ${cy + r * Math.sin(a1)} Z"/>`,
    );
  }
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const dots = [];
  for (let i = 0; i < 70; i++) {
    const x = 120 + rnd() * 900;
    const y = 220 + rnd() * 680;
    dots.push(`<circle cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" r="${(1.5 + rnd() * 3).toFixed(1)}" fill="#efffb0" opacity="${(0.35 + rnd() * 0.55).toFixed(2)}"/>`);
  }
  const fill = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
      <defs>
        <radialGradient id="g" cx="${cx}" cy="${cy}" r="700" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color="#f4ff8a"/><stop offset=".18" stop-color="#c8f51a"/>
          <stop offset=".42" stop-color="#7ddc05"/><stop offset=".68" stop-color="#2fae02"/>
          <stop offset="1" stop-color="#0a7d01"/>
        </radialGradient>
        <radialGradient id="f" cx="${cx}" cy="${cy}" r="650" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color="#fffbe0" stop-opacity=".5"/><stop offset="1" stop-color="#fffbe0" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <rect width="${W}" height="${H}" fill="url(#g)"/>
      <g fill="url(#f)">${rays.join('')}</g>
      ${dots.join('')}
    </svg>`,
  );
  // Mask, soft edged: an ellipse over the hat and fan, a band over the
  // lettering and its shadow (x 170–990, y 690–900). The flying cards stay outside it.
  const mask = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
      <defs><filter id="b"><feGaussianBlur stdDeviation="26"/></filter></defs>
      <rect width="${W}" height="${H}" fill="#000"/>
      <g fill="#fff" filter="url(#b)">
        <ellipse cx="585" cy="505" rx="520" ry="335"/>
        <rect x="120" y="620" width="910" height="335" rx="90"/>
      </g>
    </svg>`,
  );
  const fillRgb = await sharp(fill).removeAlpha().raw().toBuffer();
  const alpha = await sharp(mask).extractChannel(0).raw().toBuffer();
  const patch = await sharp(fillRgb, { raw: { width: W, height: H, channels: 3 } })
    .joinChannel(alpha, { raw: { width: W, height: H, channels: 1 } })
    .png()
    .toBuffer();
  // Soft top and side edges (6% / 8%) fade into the page's matching CSS rays
  // on tall or wide screens; the bottom (coin pile) sits on the screen edge.
  const covered = await sharp(src('Splash/Clean.png')).composite([{ input: patch }]).removeAlpha().raw().toBuffer();
  const fy = Math.round(H * 0.06);
  const fx = Math.round(W * 0.08);
  const ease = (t) => (t >= 1 ? 1 : t * t * (3 - 2 * t));
  const edge = Buffer.alloc(W * H);
  for (let y = 0; y < H; y++) {
    const ay = ease(y / fy);
    for (let x = 0; x < W; x++) edge[y * W + x] = Math.round(255 * ay * ease(Math.min(x, W - 1 - x) / fx));
  }
  await save(
    sharp(covered, { raw: { width: W, height: H, channels: 3 } }).joinChannel(edge, {
      raw: { width: W, height: H, channels: 1 },
    }),
    'splash-bg.webp',
    80,
  );
}

// ─── title: our own word mark ───────────────────────────────────────────────
{
  const word = (text, y, size, spacing) =>
    `<text x="500" y="${y}" font-size="${size}" letter-spacing="${spacing}" fill="none" stroke="#3a0d00" stroke-width="${size * 0.16}" stroke-linejoin="round">${text}</text>` +
    `<text x="500" y="${y}" font-size="${size}" letter-spacing="${spacing}" fill="url(#f)" stroke="#fff5c0" stroke-width="2">${text}</text>`;
  const t = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="330" viewBox="0 0 1000 330">
      <defs>
        <linearGradient id="f" x2="0" y2="1">
          <stop offset="0" stop-color="#fffbe0"/><stop offset=".42" stop-color="#ffd84a"/>
          <stop offset=".58" stop-color="#f09a14"/><stop offset="1" stop-color="#ffe680"/>
        </linearGradient>
        <filter id="s" x="-10%" y="-20%" width="120%" height="150%">
          <feDropShadow dx="0" dy="8" stdDeviation="6" flood-color="#2a0500" flood-opacity=".8"/>
        </filter>
      </defs>
      <g filter="url(#s)" font-family="'Arial Black', 'Arial', sans-serif" font-weight="900" text-anchor="middle">
        ${word('JESTER', 160, 150, 6)}
        ${word('CASCADE', 290, 104, 10)}
      </g>
    </svg>`,
  );
  await save(sharp(t, { density: 144 }).resize({ width: 900 }), 'title.webp', 88);
}

console.log(sizes.join('\n'));
const total = fs.readdirSync(OUT).reduce((s, f) => s + fs.statSync(path.join(OUT, f)).size, 0);
console.log(`\n${fs.readdirSync(OUT).length} files, ${(total / 1024).toFixed(0)} KB`);
