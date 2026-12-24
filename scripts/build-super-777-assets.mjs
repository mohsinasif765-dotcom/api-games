#!/usr/bin/env node
/**
 * Super 777 art → public/super-777 (webp), from raw-asstes/Super777_UI (1)/PNG.
 *
 * - The layout is the pack's Unpopulated.json (866 × 1620 logical px); art is
 *   saved at ~1.5× that so it stays sharp on 3× phones.
 * - Reference/*, Slices/* and Scenes/Game (sample rows, other players'
 *   names and photos) are not used; the empty seats are filled live.
 * - The pack's rules rows have the same multipliers as the gateway
 *   (src/lib/line-slot.ts SUPER_777), so they are used as they are.
 *
 *   node scripts/build-super-777-assets.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const SRC = path.resolve('../raw-asstes/Super777_UI (1)/PNG');
const OUT = path.resolve('public/super-777');
fs.mkdirSync(OUT, { recursive: true });
for (const f of fs.readdirSync(OUT)) if (f.endsWith('.webp')) fs.rmSync(path.join(OUT, f));

const sizes = [];
async function save(file, name, width, quality = 84) {
  const out = path.join(OUT, name);
  let img = sharp(path.join(SRC, file));
  if (width) img = img.resize({ width, withoutEnlargement: true });
  await img.webp({ quality, alphaQuality: 90, effort: 6 }).toFile(out);
  const m = await sharp(out).metadata();
  sizes.push(`${name} ${m.width}x${m.height} ${(fs.statSync(out).size / 1024).toFixed(1)}KB`);
}

const list = [
  // Machine and brand
  ['Machine/Backdrop.png', 'backdrop.webp', 1300, 80],
  ['Machine/Curtain.png', 'curtain.webp', 866, 70],
  ['Machine/Reels_Blank.png', 'reels.webp', 1044, 82],
  ['Machine/Left_Five.png', 'line-left.webp', 84],
  ['Machine/Right_Five.png', 'line-right.webp', 84],
  ['Brand/Super777.png', 'logo.webp', 1030],
  ['Brand/Spark.png', 'spark.webp', 160],
  // Splash
  ['Scenes/Casino.png', 'splash-bg.webp', 912, 78],
  ['Brand/Logo_Plate.png', 'logo-plate.webp', 1320],
  ['Loading/Track.png', 'loader-track.webp', 1146],
  ['Loading/Fill.png', 'loader-fill.webp', 1146],
  // Top bar, seats, ranking
  ['Menu/WiFi.png', 'wifi.webp', 81],
  ['Players/Balance.png', 'balance.webp', 455],
  ['Menu/History.png', 'menu-history.webp', 105],
  ['Menu/Sound.png', 'menu-sound.webp', 105],
  ['Menu/Mute.png', 'menu-mute.webp', 105],
  ['Menu/Help.png', 'menu-help.webp', 105],
  ['Menu/Close.png', 'menu-close.webp', 105],
  ['Players/Player_List.png', 'seats.webp', 855],
  ['Players/Avatar_Ring.png', 'avatar-ring.webp', 140],
  ['Players/Avatar_Placeholder.png', 'avatar.webp', 140],
  ['Players/Trophy_Base.png', 'trophy-base.webp', 160],
  ['Symbols/Trophy.png', 'trophy.webp', 135],
  ['Players/Ranking.png', 'ranking.webp', 185],
  ['Symbols/Coin.png', 'coin.webp', 110],
  // Readouts
  ['Readout/Bet.png', 'readout-bet.webp', 255],
  ['Readout/Daily.png', 'readout-daily.webp', 372],
  ['Readout/Win.png', 'readout-win.webp', 372],
  // Buttons (up, down, disabled; Spin_Blank carries STOP during auto)
  ['Buttons/Bet_Minus.png', 'btn-minus.webp', 225],
  ['Buttons/Bet_Minus_Down.png', 'btn-minus-down.webp', 225],
  ['Buttons/Bet_Minus_Disabled.png', 'btn-minus-off.webp', 225],
  ['Buttons/Bet_Plus.png', 'btn-plus.webp', 225],
  ['Buttons/Bet_Plus_Down.png', 'btn-plus-down.webp', 225],
  ['Buttons/Bet_Plus_Disabled.png', 'btn-plus-off.webp', 225],
  ['Buttons/Auto.png', 'btn-auto.webp', 225],
  ['Buttons/Auto_Down.png', 'btn-auto-down.webp', 225],
  ['Buttons/Auto_Disabled.png', 'btn-auto-off.webp', 225],
  ['Buttons/Spin.png', 'btn-spin.webp', 387],
  ['Buttons/Spin_Down.png', 'btn-spin-down.webp', 387],
  ['Buttons/Spin_Disabled.png', 'btn-spin-off.webp', 387],
  ['Buttons/Spin_Blank.png', 'btn-spin-blank.webp', 387],
  // Dialogs
  ['Dialogs/Panel.png', 'panel.webp', 1100, 80],
  ['Dialogs/Header.png', 'panel-header.webp', 760],
  ['Dialogs/Record_Title.png', 'title-record.webp', 760],
  ['Dialogs/Rules_Title.png', 'title-rules.webp', 760],
  // Rules (multipliers match the gateway)
  ['Rules/Five_Lines.png', 'rules-lines.webp', 520],
  ['Rules/Seven.png', 'pay-7.webp', 570],
  ['Rules/Bell.png', 'pay-bell.webp', 570],
  ['Rules/Diamond.png', 'pay-diamond.webp', 570],
  ['Rules/Watermelon.png', 'pay-watermelon.webp', 570],
  ['Rules/Grapes.png', 'pay-grapes.webp', 570],
  ['Rules/Mango.png', 'pay-mango.webp', 570],
  ['Rules/Cherries.png', 'pay-cherries.webp', 570],
  ['Rules/Two_Cherries.png', 'pay-two-cherries.webp', 570],
  // Reel symbols (fit 129 × 131 on the 866 screen)
  ['Symbols/Seven.png', 'sym-7.webp', 220, 86],
  ['Symbols/Bell.png', 'sym-bell.webp', 220, 86],
  ['Symbols/Diamond.png', 'sym-diamond.webp', 220, 86],
  ['Symbols/Watermelon.png', 'sym-watermelon.webp', 220, 86],
  ['Symbols/Grapes.png', 'sym-grapes.webp', 220, 86],
  ['Symbols/Mango.png', 'sym-mango.webp', 220, 86],
  ['Symbols/Cherries.png', 'sym-cherries.webp', 220, 86],
];
for (let d = 0; d <= 9; d++) list.push([`Readout/Digit_${d}.png`, `digit-${d}.webp`, 48, 90]);
for (const [file, name, w, q] of list) await save(file, name, w, q);

console.log(sizes.join('\n'));
const files = fs.readdirSync(OUT);
const total = files.reduce((s, f) => s + fs.statSync(path.join(OUT, f)).size, 0);
console.log(`\n${files.length} files, ${(total / 1024).toFixed(0)} KB`);
