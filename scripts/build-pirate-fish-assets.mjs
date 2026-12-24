#!/usr/bin/env node
/**
 * Pirate Fish art → public/pirate-fish (webp), from raw-asstes/Pirate_Fish_UI (1)/PNG.
 *
 * - PNG/Screens/* are screenshots of a reference game (a real player's name
 *   and photo in them) and PNG/Slices/* are blurry crops of those: neither is
 *   used. The splash is the pack's own Scenes/Splash_Clean (PIRATE FISH logo).
 * - Single player with Lock and Auto shoot only: no hook, laser, explosive
 *   barrel or seat art is copied.
 * - Fish are sized for their largest on-screen size at 3× pixels.
 *
 *   node scripts/build-pirate-fish-assets.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const SRC = path.resolve('../raw-asstes/Pirate_Fish_UI (1)/PNG');
const OUT = path.resolve('public/pirate-fish');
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

// Scenes
await save('Scenes/Reef.png', 'sea.webp', 992, 80);
await save('Scenes/Splash_Clean.png', 'splash.webp', 992, 80);
await save('Splash/Track.png', 'loader-track.webp', 900);
await save('Splash/Fill.png', 'loader-fill.webp', 900);

// Fish (side view) and bosses (front view)
for (const [file, code, w] of [
  ['Fish/Clownfish.png', 'clown', 170],
  ['Fish/Blue_Puffer.png', 'puffer', 160],
  ['Fish/Green_Fish.png', 'green', 180],
  ['Fish/Angelfish.png', 'angel', 170],
  ['Fish/Swordfish.png', 'sword', 260],
  ['Fish/Dolphin.png', 'dolphin', 280],
  ['Fish/Octopus.png', 'octopus', 290],
  ['Fish/Shark.png', 'shark', 340],
  ['Fish/Ray.png', 'ray', 324],
  ['Boss/Treasure_Turtle.png', 'turtle', 335],
  ['Boss/Pirate_Monkey.png', 'monkey', 330],
  ['Boss/Crab_88.png', 'crab88', 332],
  ['Boss/Crab_500.png', 'crab500', 343],
  ['Boss/Crab_1000.png', 'crab1000', 341],
  ['Boss/Ghost_Ship.png', 'ghost', 322],
  ['Boss/Space_Cat.png', 'cat', 330],
  ['Boss/Skeleton_Pirate.png', 'skeleton', 365],
]) {
  await save(file, `fish-${code}.webp`, w, 86);
}
// Auto Shoot tiles (framed fish)
for (const [file, code] of [
  ['Tiles/Octopus.png', 'octopus'],
  ['Tiles/Shark.png', 'shark'],
  ['Tiles/Ray.png', 'ray'],
  ['Tiles/Treasure_Turtle.png', 'turtle'],
  ['Tiles/Pirate_Monkey.png', 'monkey'],
  ['Tiles/Crab_88.png', 'crab88'],
  ['Tiles/Crab_500.png', 'crab500'],
  ['Tiles/Crab_1000.png', 'crab1000'],
  ['Tiles/Ghost_Ship.png', 'ghost'],
  ['Tiles/Skeleton_Pirate.png', 'skeleton'],
  ['Tiles/Space_Cat.png', 'cat'],
]) {
  await save(file, `tile-${code}.webp`, 180, 82);
}

// HUD
for (const [file, name, w] of [
  ['HUD/Cannon.png', 'cannon.webp', 260],
  ['HUD/Coin.png', 'coin.webp', 96],
  ['HUD/Cost_Base.png', 'cost-base.webp', 560],
  ['HUD/Nameplate.png', 'nameplate.webp', 520],
  ['HUD/Profile.png', 'profile.webp', 150],
  ['HUD/WiFi.png', 'wifi.webp', 90],
  ['HUD/Timer.png', 'timer.webp', 320],
  ['Controls/Bet_Down.png', 'cost-down.webp', 130],
  ['Controls/Bet_Up.png', 'cost-up.webp', 130],
  // Toolbar (tile + icon in one; the caption is text)
  ['Toolbar/exit.png', 'tool-exit.webp', 150],
  ['Toolbar/settings.png', 'tool-settings.webp', 150],
  ['Toolbar/lock.png', 'tool-lock.webp', 150],
  ['Toolbar/lock_active.png', 'tool-lock-on.webp', 150],
  ['Toolbar/auto.png', 'tool-auto.webp', 150],
  ['Toolbar/auto_active.png', 'tool-auto-on.webp', 150],
  ['Toolbar/Tile.png', 'tool-tile.webp', 150],
  // Panels and their controls
  ['Panels/Help_Blank.png', 'panel-help.webp', 800],
  ['Panels/Auto_Blank.png', 'panel-auto.webp', 760],
  ['Panels/Settings_Blank.png', 'panel-settings.webp', 640],
  ['Panels/Help_Title.png', 'title-help.webp', 520],
  ['Panels/Auto_Title.png', 'title-auto.webp', 520],
  ['Panels/Title_Blank.png', 'title-blank.webp', 520],
  ['Panels/Target_Frame.png', 'tile-frame.webp', 180],
  ['Controls/Close.png', 'close.webp', 130],
  ['Controls/Checked.png', 'check-on.webp', 90],
  ['Controls/Empty.png', 'check-off.webp', 90],
  ['Controls/Select.png', 'btn-select.webp', 340],
  ['Controls/Deselect.png', 'btn-deselect.webp', 340],
  ['Controls/Start.png', 'btn-start.webp', 480],
  ['Controls/Field.png', 'field.webp', 280],
  ['Controls/Minus.png', 'step-minus.webp', 100],
  ['Controls/Plus.png', 'step-plus.webp', 100],
  ['Controls/Track.png', 'slider-track.webp', 420],
  ['Controls/Knob.png', 'slider-knob.webp', 80],
]) {
  await save(file, name, w);
}

console.log(sizes.join('\n'));
const files = fs.readdirSync(OUT);
const total = files.reduce((s, f) => s + fs.statSync(path.join(OUT, f)).size, 0);
console.log(`\n${files.length} files, ${(total / 1024).toFixed(0)} KB`);
