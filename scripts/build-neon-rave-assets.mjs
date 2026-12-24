#!/usr/bin/env node
/**
 * Neon Rave art → public/neon-rave (webp), from raw-asstes/DJ_Live_UI/PNG.
 *
 * - The layout is the pack's Main.json (868 × 1042 canvas px); most parts are
 *   drawn at 3× and are saved at ~2.5–3× of their canvas size.
 * - Never used: Brand/* (the pack's own logo), Scenes/Splash_Clean and
 *   Splash_Loading (logo baked in), Dialog/Rules (its text names the pack's
 *   game), Banner/Free_Spins (baked wording), Screens/* and Slices/*
 *   (reference shots with other players' photos). Our own title is drawn
 *   here and the rules text is ours.
 * - The stage scene gets a 4 px strip cut out at canvas y 800 (below the
 *   banner, above the control bar): the page stretches it to fill the extra
 *   height of tall phones, so the walls run on unbroken.
 *
 *   node scripts/build-neon-rave-assets.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const SRC = path.resolve('../raw-asstes/DJ_Live_UI/PNG');
const OUT = path.resolve('public/neon-rave');
fs.mkdirSync(OUT, { recursive: true });
for (const f of fs.readdirSync(OUT)) if (f.endsWith('.webp')) fs.rmSync(path.join(OUT, f));

const sizes = [];
async function save(img, name, quality = 84) {
  const out = path.join(OUT, name);
  await img.webp({ quality, alphaQuality: 90, effort: 6 }).toFile(out);
  const m = await sharp(out).metadata();
  sizes.push(`${name} ${m.width}x${m.height} ${(fs.statSync(out).size / 1024).toFixed(1)}KB`);
}
const src = (file) => sharp(path.join(SRC, file));
const fit = (file, width) => src(file).resize({ width, withoutEnlargement: true });

const list = [
  // Stage
  ['Scenes/Stage.png', 'stage.webp', 1145, 76],
  ['Stage/DJ.png', 'dj.webp', 1212, 84],
  ['Stage/Left.png', 'spk-left.webp', 396, 84],
  ['Stage/Right.png', 'spk-right.webp', 396, 84],
  ['Stage/Tower.png', 'tower.webp', 276, 82],
  ['Stage/Light.png', 'light.webp', 240, 70],
  // Reels (cells 116 canvas px)
  ['Reels/Blue.png', 'cell-blue.webp', 240, 80],
  ['Reels/Violet.png', 'cell-violet.webp', 240, 80],
  ['Reels/Winning_Cell.png', 'cell-win.webp', 270, 88],
  ['Symbols/Q.png', 'sym-q.webp', 240, 86],
  ['Symbols/K.png', 'sym-k.webp', 240, 86],
  ['Symbols/A.png', 'sym-a.webp', 240, 86],
  ['Symbols/Glasses.png', 'sym-glasses.webp', 260, 86],
  ['Symbols/Fan.png', 'sym-fan.webp', 260, 86],
  ['Symbols/Headphones.png', 'sym-headphones.webp', 260, 86],
  ['Symbols/Deck.png', 'sym-deck.webp', 260, 86],
  ['Symbols/Wild.png', 'sym-wild.webp', 240, 86],
  ['Symbols/Scatter.png', 'sym-scatter.webp', 280, 86],
  ['Symbols/Music_Coin.png', 'sym-note.webp', 220, 86],
  ['Symbols/Full_Wild.png', 'full-wild.webp', 240, 86],
  ['Symbols/Note.png', 'note.webp', 120, 86],
  ['Banner/Blank.png', 'banner.webp', 846, 88],
  // Controls (Main.json control bar at 37,866)
  ['Controls/Rail.png', 'rail.webp', 788, 86],
  ['Controls/Auto.png', 'btn-auto.webp', 240, 86],
  ['Controls/Auto_Active.png', 'btn-auto-on.webp', 240, 86],
  ['Controls/Minus.png', 'btn-minus.webp', 240, 86],
  ['Controls/Minus_Active.png', 'btn-minus-on.webp', 240, 86],
  ['Controls/Plus.png', 'btn-plus.webp', 240, 86],
  ['Controls/Plus_Active.png', 'btn-plus-on.webp', 240, 86],
  ['Controls/Turbo.png', 'btn-turbo.webp', 240, 86],
  ['Controls/Turbo_Active.png', 'btn-turbo-on.webp', 240, 86],
  ['Controls/Menu.png', 'btn-menu.webp', 240, 86],
  ['Controls/Menu_Active.png', 'btn-menu-on.webp', 240, 86],
  ['Controls/Play_Base.png', 'play-base.webp', 510, 84],
  ['Controls/Play_Icon.png', 'play-icon.webp', 190, 88],
  ['Controls/Stop.png', 'play-stop.webp', 510, 84],
  ['Controls/Vinyl.png', 'vinyl.webp', 400, 84],
  ['Controls/Wallet.png', 'counter-wallet.webp', 600, 86],
  ['Controls/Bet.png', 'counter-bet.webp', 600, 86],
  ['Controls/Win.png', 'counter-win.webp', 600, 86],
  // Menu
  ['Menu/Wifi.png', 'wifi.webp', 156, 88],
  ['Menu/Dropdown_Base.png', 'dropdown.webp', 240, 86],
  ['Menu/Record.png', 'menu-record.webp', 200, 86],
  ['Menu/Help.png', 'menu-help.webp', 200, 86],
  ['Menu/Sound.png', 'menu-sound.webp', 200, 86],
  ['Menu/Muted.png', 'menu-muted.webp', 200, 86],
  ['Menu/Exit.png', 'menu-exit.webp', 200, 86],
  ['Menu/Close.png', 'close.webp', 200, 86],
  // Dialogs (drawn at 1×: kept as they are)
  ['Scenes/Club.png', 'club.webp', 1145, 72],
  ['Dialog/Pay_Blank.png', 'dialog-pay.webp', 594, 88],
  ['Dialog/Rules_Blank.png', 'dialog-rules.webp', 594, 88],
  ['Dialog/Base.png', 'dialog-base.webp', 594, 88],
  ['Dialog/Rules_Title.png', 'title-rules.webp', 820, 88],
  ['Dialog/Record_Title.png', 'title-record.webp', 500, 88],
  ['Dialog/Content_Box.png', 'content-box.webp', 500, 86],
  ['Record/Template.png', 'dialog-record.webp', 594, 88],
  ['Record/No_Record.png', 'no-record.webp', 525, 84],
  ['Record/Equalizer.png', 'equalizer.webp', 960, 76],
  // Splash
  ['Scenes/Splash_Art.png', 'splash-art.webp', 1145, 78],
  ['Loading/Track.png', 'loader-track.webp', 790, 88],
  ['Loading/Fill.png', 'loader-fill.webp', 720, 88],
];
for (const [file, name, w, q] of list) await save(fit(file, w), name, q);

// Strips the page stretches: between the two halves of the stage (canvas
// y 800) and above its top edge.
{
  const m = await src('Scenes/Stage.png').metadata();
  const y = Math.round((800 * m.height) / 1042);
  await save(src('Scenes/Stage.png').extract({ left: 0, top: y, width: m.width, height: 4 }), 'stage-strip.webp', 80);
  await save(src('Scenes/Stage.png').extract({ left: 0, top: 0, width: m.width, height: 4 }), 'stage-top.webp', 80);
}

// Ranking ribbon with see-through ring centres (3× art: rings at x 129,
// y 232 / 440 / 648, inner radius ~76), so the top three's photos sit under
// the rings and medals.
{
  // Each medal (centre 65 px below its ring's) stays: the hole leaves a disc round it.
  const rings = [232, 440, 648];
  const holes = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="258" height="780">
      <mask id="m"><rect width="258" height="780" fill="#fff"/>${rings
        .map((cy) => `<circle cx="129" cy="${cy + 65}" r="39" fill="#000"/>`)
        .join('')}</mask>
      <g mask="url(#m)">${rings.map((cy) => `<circle cx="129" cy="${cy}" r="76" fill="#fff"/>`).join('')}</g>
    </svg>`,
  );

  await save(src('Ranking/Template.png').composite([{ input: holes, blend: 'dest-out' }]), 'ranking.webp', 88);
}

// ─── title: our own word mark ───────────────────────────────────────────────
{
  const W = 1000;
  const H = 420;
  const word = (text, y, size, spacing, glow, core) =>
    // Blurred glow, a coloured tube, then a hot white core: a neon sign.
    `<text x="${W / 2}" y="${y}" font-size="${size}" letter-spacing="${spacing}" fill="none" stroke="${glow}" stroke-width="${size * 0.16}" stroke-linejoin="round" filter="url(#g)">${text}</text>` +
    `<text x="${W / 2}" y="${y}" font-size="${size}" letter-spacing="${spacing}" fill="#1a0533" stroke="${glow}" stroke-width="${size * 0.09}" stroke-linejoin="round">${text}</text>` +
    `<text x="${W / 2}" y="${y}" font-size="${size}" letter-spacing="${spacing}" fill="url(#${core})" stroke="#fff" stroke-width="${size * 0.025}" stroke-linejoin="round">${text}</text>`;
  const svg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
      <defs>
        <filter id="g" x="-20%" y="-40%" width="140%" height="180%"><feGaussianBlur stdDeviation="14"/></filter>
        <linearGradient id="p" x2="0" y2="1">
          <stop offset="0" stop-color="#fff2fd"/><stop offset=".45" stop-color="#ff7ae6"/><stop offset="1" stop-color="#d21fc4"/>
        </linearGradient>
        <linearGradient id="c" x2="0" y2="1">
          <stop offset="0" stop-color="#f0ffff"/><stop offset=".45" stop-color="#6ff3ff"/><stop offset="1" stop-color="#19a8e8"/>
        </linearGradient>
      </defs>
      <g font-family="'Arial Black', 'Arial', sans-serif" font-weight="900" font-style="italic" text-anchor="middle">
        ${word('NEON', 185, 170, 10, '#ff3fd8', 'p')}
        ${word('RAVE', 365, 170, 18, '#2fd9ff', 'c')}
      </g>
    </svg>`,
  );
  await save(sharp(svg, { density: 144 }).resize({ width: 900 }), 'title.webp', 88);
}

console.log(sizes.join('\n'));
const files = fs.readdirSync(OUT);
const total = files.reduce((s, f) => s + fs.statSync(path.join(OUT, f)).size, 0);
console.log(`\n${files.length} files, ${(total / 1024).toFixed(0)} KB`);
