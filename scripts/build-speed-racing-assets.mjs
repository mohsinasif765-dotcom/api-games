#!/usr/bin/env node
/**
 * Speed Racing art → public/speed-racing (webp), from
 * raw-asstes/Speed_Racing_UI (1)/PNG, and the car badges from its Car_Badges/PNG.
 *
 * - Layout: the pack's Board.json / Empty_Board.json (860 × 1274 logical px).
 *   Most pack PNGs are 3× that; they are saved at 1.5× so they stay sharp on
 *   3× phones. Full-screen panels in the pack are 1× and kept as they are.
 * - Team badges: the pack's empty parts (Emblem_Base, Mine_Blank, Odds labels,
 *   Group_Base) with a car badge from Car_Badges/PNG on top (the user's
 *   choice, 2026-12-24). NOT used: Screens/*, Slices/*, Original/* (sample
 *   players).
 *
 *   node scripts/build-speed-racing-assets.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const SRC = path.resolve('../raw-asstes/Speed_Racing_UI (1)/PNG');
const OUT = path.resolve('public/speed-racing');
fs.mkdirSync(OUT, { recursive: true });
for (const f of fs.readdirSync(OUT)) if (f.endsWith('.webp')) fs.rmSync(path.join(OUT, f));

const sizes = [];
async function done(out) {
  const m = await sharp(out).metadata();
  sizes.push(`${path.basename(out)} ${m.width}x${m.height} ${(fs.statSync(out).size / 1024).toFixed(1)}KB`);
}
async function save(file, name, width, quality = 84) {
  const out = path.join(OUT, name);
  let img = sharp(path.join(SRC, file));
  if (width) img = img.resize({ width, withoutEnlargement: true });
  await img.webp({ quality, alphaQuality: 90, effort: 6 }).toFile(out);
  await done(out);
}

const list = [
  // Screen, brand, splash
  ['Interface/Title.png', 'title.webp', 813],
  ['Scenes/Splash_Clean.png', 'splash.webp', 1024, 78],
  ['Loading/Track.png', 'load-track.webp', 885],
  ['Loading/Fill.png', 'load-fill.webp', 867],
  // Top bar
  ['Interface/Back.png', 'btn-back.webp', 108],
  ['Interface/Ranking.png', 'btn-ranking.webp', 108],
  ['Interface/Record.png', 'btn-record.webp', 108],
  ['Interface/Help.png', 'btn-help.webp', 108],
  ['Interface/Total_Blank.png', 'total.webp', 243],
  ['Interface/Bean.png', 'bean.webp', 66],
  ['Interface/Winner_Notice.png', 'notice.webp', 696],
  ['Interface/History_Base.png', 'history.webp', 1236],
  ['Interface/New_Tag.png', 'new.webp', 81],
  ['Interface/WiFi.png', 'wifi.webp', 60],
  // Board
  ['Board/Track.png', 'track.webp', 1221, 82],
  ['Board/Emblem_Base.png', 'base.webp', 159],
  ['Board/Emblem_Won.png', 'base-won.webp', 159],
  ['Board/Mine_Blank.png', 'mine.webp', 225],
  ['Board/Highlight.png', 'highlight.webp', 306],
  ['Board/Timer_Blank.png', 'timer.webp', 627],
  ['Board/ALL_BIG.png', 'label-big.webp', 285],
  ['Board/ALL_SMALL.png', 'label-small.webp', 285],
  ['Targets/Big.png', 'group-big.webp', 368],
  ['Targets/Big_Won.png', 'group-big-won.webp', 368],
  ['Targets/Small.png', 'group-small.webp', 368],
  ['Targets/Small_Won.png', 'group-small-won.webp', 368],
  // Race
  ['Effects/Speed_Lines.png', 'speed-lines.webp', 860, 80],
  ['Effects/Start_Base.png', 'start-base.webp', 866],
  ['Effects/Start_Text.png', 'start-text.webp', 645],
  ['Cars/Silver_Right.png', 'car-race.webp', 945, 82],
  ['Cars/Red.png', 'car-red.webp', 420, 82],
  // Bet bar
  ['Chips/Selected_Ring.png', 'chip-ring.webp', 204],
  ['Interface/Auto_Repeat.png', 'auto.webp', 225],
  ['Interface/Repeat_Blank.png', 'auto-blank.webp', 225],
  ['Interface/Profile.png', 'profile.webp', 417],
  ['Interface/Profile_Frame.png', 'avatar-frame.webp', 120],
  ['Ranking/Avatar.png', 'avatar.webp', 129],
  // Popups
  ['Interface/Close.png', 'close.webp', 72],
  ['Ranking/Header.png', 'rank-header.webp', 790],
  ['Ranking/Row.png', 'rank-row.webp', 824],
  ['Ranking/Footer.png', 'rank-footer.webp', 860],
  ['Ranking/Round_Base.png', 'round-base.webp', 868, 80],
  ['Ranking/Round_Card.png', 'round-card.webp', 796],
  ['Settings/Settings_Base.png', 'panel.webp', 860, 80],
  ['Settings/Settings_Tabs.png', 'tabs-settings.webp', 860],
  ['Settings/Invest_Tabs.png', 'tabs-invest.webp', 860],
  ['Settings/Rules_Tabs.png', 'tabs-rules.webp', 860],
  ['Settings/Row.png', 'set-row.webp', 824],
  ['Settings/Track.png', 'set-track.webp', 694],
  ['Settings/Fill.png', 'set-fill.webp', 694],
  ['Settings/Handle.png', 'set-handle.webp', 135],
  ['Settings/Volume.png', 'icon-sound.webp', 78],
  ['Settings/Note.png', 'icon-music.webp', 78],
];
for (const m of [5, 10, 15, 25, 45]) {
  list.push([`Board/x${m}.png`, `odds-x${m}.webp`, 153], [`Board/x${m}_Won.png`, `odds-x${m}-won.webp`, 153]);
}
for (const c of ['500', '1K', '10K', '50K', '200K']) list.push([`Chips/${c}.png`, `chip-${c.toLowerCase()}.webp`, 153]);
for (const [file, name, w, q] of list) await save(file, name, w, q);

// Car badges: trimmed, centred on a square; `fill` is the share of the square
// the badge's longer side takes (sizes as in the pack's reference board).
const BADGES = [
  ['Bugatti', 'bugatti', 1.0],
  ['Rolls_Royce', 'rolls-royce', 0.8],
  ['Lamborghini', 'lamborghini', 0.92],
  ['Porsche', 'porsche', 0.92],
  ['Volkswagen', 'volkswagen', 0.9],
  ['Mercedes_Benz', 'mercedes-benz', 0.9],
  ['BMW', 'bmw', 0.9],
  ['Chevrolet', 'chevrolet', 1.0],
];
const BADGE_PX = 192;
for (const [file, name, fill] of BADGES) {
  const src = path.join(SRC, '..', 'Car_Badges', 'PNG', `${file}.png`);
  const trimmed = await sharp(src).trim({ threshold: 1 }).toBuffer();
  const box = Math.round(BADGE_PX * fill);
  const logo = await sharp(trimmed).resize(box, box, { fit: 'inside' }).toBuffer();
  const out = path.join(OUT, `badge-${name}.webp`);
  await sharp({ create: { width: BADGE_PX, height: BADGE_PX, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: logo, gravity: 'center' }])
    .webp({ quality: 88, alphaQuality: 92, effort: 6 })
    .toFile(out);
  await done(out);
}

console.log(sizes.join('\n'));
const files = fs.readdirSync(OUT);
const total = files.reduce((s, f) => s + fs.statSync(path.join(OUT, f)).size, 0);
console.log(`\n${files.length} files, ${(total / 1024).toFixed(0)} KB`);
