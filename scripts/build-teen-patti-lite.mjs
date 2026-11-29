#!/usr/bin/env node
/**
 * Right-size Teen Patti images and music for low-end phones.
 *
 * The HUD is a 390-css-px stage scaled up to 448 px (×1.15), so an image needs
 * at most  (largest rendered css px) × 1.15 × DPR 3. Rendered sizes were
 * measured in a real render at 390×844 @3x (idle, reveal, popups), plus the
 * CSS of popups that need a win to appear (win popup 17.5rem, gold frame 33.5%
 * of the 384-px board, rank ribbon ≈128% of a cell). Every target below is ≥
 * that need. Layout is unchanged: all of these are sized by CSS.
 *
 *   node scripts/build-teen-patti-lite.mjs
 *
 * Re-runnable: outputs already at/below target are skipped. Originals: git.
 * PNG sources get a WebP sibling (code must reference the .webp).
 */
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import sharp from 'sharp';

const D = 'public/teen-patti';
const JOBS = [
  // [source, width, output?]  — rendered css px → need (×1.15×3) in comments
  ...['1k', '5k', '10k', '50k'].map((c) => [`${D}/${c}.webp`, 192]), // 42 → 145
  [`${D}/back-butten.webp`, 192], // 44 → 152
  [`${D}/chocolate_ice_cream.webp`, 256], // win popup 58 → 199
  [`${D}/coffee_cup.webp`, 256],
  [`${D}/strawberry_cake.webp`, 256],
  [`${D}/thermoce.webp`, 192], // 50 → 172
  [`${D}/cone-stack.webp`, 384], // 102 → 352
  [`${D}/guldast.webp`, 384], // 97 → 335
  [`${D}/logo.webp`, 640], // 184 → 635
  [`${D}/rank_banner.webp`, 352], // 98 → 338
  [`${D}/gold-frame.webp`, 480], // 129 → 445
  [`${D}/win_ribbon.webp`, 512], // ≈128 → 442
  [`${D}/win_popup.webp`, 960], // 280 → 966
  // PNG → WebP siblings
  [`${D}/backgroung-emage.png`, 1122, `${D}/backgroung-emage.webp`], // full screen (native)
  [`${D}/ranking-popup.png`, 1027, `${D}/ranking-popup.webp`], // 344 → 1187 (native)
  [`${D}/rezalt.png`, 256, `${D}/rezalt.webp`], // 66 → 228
  [`${D}/top-cseorer.png`, 640, `${D}/top-cseorer.webp`], // 173 → 597
  [`${D}/people_button.png`, 160, `${D}/people_button.webp`], // 43 → 148
  [`${D}/sound_button.png`, 160, `${D}/sound_button.webp`],
  [`${D}/help_button.png`, 160, `${D}/help_button.webp`],
];

let before = 0, after = 0, ramBefore = 0, ramAfter = 0;
for (const [src, width, outPath] of JOBS) {
  const out = outPath ?? src;
  const input = fs.readFileSync(src);
  const meta = await sharp(input).metadata();
  if (fs.existsSync(out) && out !== src) {
    const cur = await sharp(fs.readFileSync(out)).metadata();
    if (cur.width <= width && fs.statSync(out).mtimeMs > fs.statSync(src).mtimeMs) {
      console.log(`· ${out.padEnd(44)} ${cur.width}px already built`);
      continue;
    }
  } else if (!outPath && meta.width <= width) {
    console.log(`· ${src.padEnd(44)} ${meta.width}px already sized`);
    continue;
  }
  const opaque = !meta.hasAlpha;
  const { data, info } = await sharp(input)
    .resize({ width: Math.min(width, meta.width), kernel: 'lanczos3' })
    .webp({ quality: opaque ? 82 : 88, alphaQuality: 100, effort: 6, smartSubsample: true })
    .toBuffer({ resolveWithObject: true });
  fs.writeFileSync(out, data);
  before += input.length; after += data.length;
  ramBefore += meta.width * meta.height * 4; ramAfter += info.width * info.height * 4;
  console.log(`✔ ${out.padEnd(44)} ${meta.width}x${meta.height} → ${info.width}x${info.height}  ${Math.round(input.length / 1024)}K → ${Math.round(data.length / 1024)}K`);
}
console.log(`\nimages ${(before / 1048576).toFixed(2)} MB → ${(after / 1048576).toFixed(2)} MB · decoded RAM ${(ramBefore / 1048576).toFixed(0)} MB → ${(ramAfter / 1048576).toFixed(0)} MB`);

// Background music: 160 kbps stereo → 64 kbps mono (phone speakers are mono;
// a looped bed doesn't need more). Needs ffmpeg; skipped if already small.
const BGM = `${D}/sounds/bgm.mp3`;
if (fs.statSync(BGM).size > 1.2 * 1048576) {
  const tmp = `${BGM}.tmp.mp3`;
  try {
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', BGM, '-ac', '1', '-ar', '44100', '-b:a', '64k', tmp]);
    const a = fs.statSync(BGM).size, b = fs.statSync(tmp).size;
    fs.renameSync(tmp, BGM);
    console.log(`✔ ${BGM} ${Math.round(a / 1024)}K → ${Math.round(b / 1024)}K (64 kbps mono)`);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    console.log(`· ${BGM} not re-encoded (${e.message.split('\n')[0]})`);
  }
} else {
  console.log(`· ${BGM} already small`);
}
