#!/usr/bin/env node
/**
 * Slot 777 art → public/slot-777 (webp), from raw-asstes/Slot777_UI (1).
 *
 * - The pack is a re-skin of another company's game: its "SLOTS / Bonus Pile
 *   Up!" logo (Machine/Title, HD/Slots, Machine/Bonus), app icon and Daily
 *   Rewards pot are not used. The title is our own word mark (SLOT + three
 *   of the pack's sevens).
 * - The machine is Machine/Background cut in four rows so tall phones can
 *   stretch it: sky 0–322 (more sky above it), cabinet top 322–702, cabinet
 *   middle 702–1002 (inside the reel window's straight sides: stretched to
 *   make the window taller), cabinet bottom + dashboard 1002–1402. The reel
 *   window itself (rim, reels, dividers) is drawn in CSS over it.
 * - The footer is cut in three so its middle band can stretch (score dish
 *   under the cabinet, controls at the bottom).
 * - The rules panel is Rules/Complete_HD with its version number painted out.
 *
 *   node scripts/build-slot-777-assets.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const SRC = path.resolve('../raw-asstes/Slot777_UI (1)/PNG');
const OUT = path.resolve('public/slot-777');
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

// ─── machine: skyline + cabinet (Background rows 0–1097), header, footer ────
for (const [top, h, name] of [
  [0, 322, 'bg-sky.webp'],
  [322, 380, 'bg-cab-top.webp'],
  [702, 300, 'bg-cab-mid.webp'],
  [1002, 400, 'bg-cab-bot.webp'],
]) {
  await save(sharp(src('Machine/Background.png')).extract({ left: 0, top, width: 1122, height: h }), name, 82);
}
{
  // Sky colour at the top edge, for the CSS that extends it on tall phones.
  const { data } = await sharp(src('Machine/Background.png'))
    .extract({ left: 0, top: 0, width: 1122, height: 6 })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const avg = [0, 1, 2].map((c) => {
    let s = 0;
    for (let i = c; i < data.length; i += 3) s += data[i];
    return Math.round(s / (data.length / 3));
  });
  console.log('sky top colour', `#${avg.map((v) => v.toString(16).padStart(2, '0')).join('')}`);
}
await save(resized('Machine/Header_Blank.png', 868), 'header.webp');
{
  // Footer_Blank 1736×474: dish 0–200, band 200–208 (stretches), controls 208–474.
  const foot = src('Machine/Footer_Blank.png');
  const cut = (top, h) => sharp(foot).extract({ left: 0, top, width: 1736, height: h }).resize({ width: 868 });
  await save(cut(0, 200), 'footer-top.webp');
  await save(cut(200, 8), 'footer-mid.webp');
  await save(cut(208, 266), 'footer-bot.webp');
}
for (const [file, name, w] of [
  ['Machine/Ping_Blank.png', 'ping.webp', 192],
  ['Machine/Wifi.png', 'wifi.webp', 60],
  ['Mini_Table/Complete_HD.png', 'mini-table.webp', 960],
  ['Buttons/Back_HD.png', 'btn-back.webp', 150],
  ['Buttons/Menu_HD.png', 'btn-menu.webp', 150],
  ['Buttons/Minus_HD.png', 'btn-minus.webp', 150],
  ['Buttons/Plus_HD.png', 'btn-plus.webp', 150],
  ['Buttons/Fast_HD.png', 'btn-fast.webp', 170],
  ['Buttons/Spin_HD.png', 'spin.webp', 340],
  ['Buttons/Spin_Blank.png', 'spin-blank.webp', 340],
  ['Buttons/Bean_Badge.png', 'bean.webp', 220],
  ['Buttons/Balance_Blank.png', 'balance.webp', 320],
  ['Buttons/Bet_Blank.png', 'bet.webp', 560],
  ['Menu/Blank.png', 'menu.webp', 520],
  ['Menu/On.png', 'toggle-on.webp', 120],
  ['Menu/Off.png', 'toggle-off.webp', 120],
  ['Record/No_Rows.png', 'record.webp', 760],
  ['Record/Empty_Illustration.png', 'record-empty.webp', 380],
  ['Splash/Track.png', 'loader-track.webp', 700],
  ['Splash/Fill.png', 'loader-fill.webp', 690],
]) {
  await save(resized(file, w), name);
}

// ─── symbols (HD) ───────────────────────────────────────────────────────────
for (const [file, code] of [
  ['Seven', '7'],
  ['Bar_Triple', 'T'],
  ['Bar_Double', 'D'],
  ['Bar_Single', 'B'],
  ['Bell', 'L'],
  ['Grapes', 'G'],
  ['Orange', 'O'],
  ['Cherries', 'C'],
]) {
  await save(resized(`HD/${file}.png`, 260), `sym-${code}.webp`, 86);
}

// ─── rules panel without the pack's version number ──────────────────────────
{
  const patch = await sharp(src('Rules/Empty_Rows.png'))
    .extract({ left: 1340, top: 1296, width: 142, height: 80 })
    .png()
    .toBuffer();
  const panel = await sharp(src('Rules/Complete_HD.png'))
    .composite([{ input: patch, left: 1340, top: 1296 }])
    .png()
    .toBuffer();
  await save(sharp(panel).resize({ width: 900 }), 'rules.webp', 86);
}

// ─── splash background (no icon) ───────────────────────────────────────────
await save(resized('Splash/Background.png', 868), 'splash-bg.webp', 78);

// ─── title: our own word mark, SLOT + three of the pack's sevens ────────────
{
  const H = 300;
  const word = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="560" height="${H}" viewBox="0 0 560 ${H}">
      <defs>
        <linearGradient id="f" x2="0" y2="1">
          <stop offset="0" stop-color="#fffbe0"/><stop offset=".4" stop-color="#ffe066"/>
          <stop offset=".62" stop-color="#f5a512"/><stop offset="1" stop-color="#ffd84a"/>
        </linearGradient>
        <filter id="s" x="-10%" y="-20%" width="120%" height="150%">
          <feDropShadow dx="0" dy="8" stdDeviation="5" flood-color="#2a0050" flood-opacity=".85"/>
        </filter>
      </defs>
      <g filter="url(#s)" font-family="'Arial Black', 'Arial', sans-serif" font-weight="900" font-size="176" text-anchor="middle">
        <text x="280" y="214" fill="none" stroke="#5a0a20" stroke-width="30" stroke-linejoin="round" letter-spacing="4">SLOT</text>
        <text x="280" y="214" fill="url(#f)" stroke="#fff4c0" stroke-width="3" letter-spacing="4">SLOT</text>
      </g>
    </svg>`,
  );
  const seven = await sharp(src('HD/Seven.png')).resize({ height: 230 }).png().toBuffer();
  const sw = (await sharp(seven).metadata()).width;
  const gap = -18;
  const W = 560 + 3 * sw + 2 * gap + 20;
  await save(
    sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([
      { input: await sharp(word).png().toBuffer(), left: 0, top: 0 },
      ...[0, 1, 2].map((i) => ({ input: seven, left: 560 + i * (sw + gap), top: 34 })),
    ]),
    'title.webp',
    88,
  );
}

console.log(sizes.join('\n'));
const total = fs.readdirSync(OUT).reduce((s, f) => s + fs.statSync(path.join(OUT, f)).size, 0);
console.log(`\n${fs.readdirSync(OUT).length} files, ${(total / 1024).toFixed(0)} KB`);
