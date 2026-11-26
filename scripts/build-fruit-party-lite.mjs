#!/usr/bin/env node
/**
 * Right-size Fruit Party textures for low-end phones.
 *
 * The game renders into a 390×651 Phaser canvas (Scale.FIT, resolution 1), so
 * any texture beyond ~2× its on-canvas size only costs decode RAM. Every
 * target below is ≥ 2× its largest on-canvas size. The scene sizes fruits,
 * chips, spark and popup with setDisplaySize, and bg/frame with a scale
 * computed from the texture's own size — so layout is unchanged.
 *
 *   node scripts/build-fruit-party-lite.mjs
 *
 * Re-runnable: images already at/below target are skipped (no re-encode).
 * Originals are in git: `git checkout -- public/fruit-party`.
 */
import fs from 'node:fs';
import sharp from 'sharp';

const D = 'public/fruit-party';
const JOBS = [
  // Board fruits: ~54 px in cells, ~125 px in the result popup.
  ...['strawbery', 'banana', 'watermelon', 'mango', 'lemon', 'avocado', 'oragnge', 'apple']
    .map((f) => ({ src: `${D}/${f}.webp`, width: 256 })),
  { src: `${D}/win-spark.webp`, width: 400 }, // ~193 px behind the result fruit
  { src: `${D}/bg-mage.webp`, width: 780 }, // cover of the 390-wide canvas
  { src: `${D}/partymain-frame.webp`, width: 780 }, // fills the 390-wide canvas
  { src: `${D}/result-popup.webp`, width: 600 },
  // Chips (also luck77 HUD at 34 css px → 102 px needed).
  ...['chip_1k', 'chip_5k', 'chip_10k', 'chip_50k'].map((c) => ({ src: `${D}/chips/${c}.webp`, width: 160 })),
  // Bet coin: own small copy (coin_gold.webp is shared by 5 other games).
  { src: `${D}/chips/coin_gold.webp`, out: `${D}/chips/coin-small.webp`, width: 96 },
];

let before = 0, after = 0, ramBefore = 0, ramAfter = 0;
for (const job of JOBS) {
  const out = job.out ?? job.src;
  const input = fs.readFileSync(job.src);
  const meta = await sharp(input).metadata();
  if (!job.out && meta.width <= job.width) {
    console.log(`· ${job.src.padEnd(40)} ${meta.width}x${meta.height} already sized`);
    continue;
  }
  const { data, info } = await sharp(input)
    .resize({ width: Math.min(job.width, meta.width), kernel: 'lanczos3' })
    .webp({ quality: 90, alphaQuality: 100, effort: 6, smartSubsample: true })
    .toBuffer({ resolveWithObject: true });
  fs.writeFileSync(out, data);
  before += input.length; after += data.length;
  ramBefore += meta.width * meta.height * 4; ramAfter += info.width * info.height * 4;
  console.log(`✔ ${out.padEnd(40)} ${meta.width}x${meta.height} → ${info.width}x${info.height}  ${Math.round(input.length / 1024)}K → ${Math.round(data.length / 1024)}K`);
}
console.log(`\nfiles ${(before / 1048576).toFixed(2)} MB → ${(after / 1048576).toFixed(2)} MB · decoded RAM ${(ramBefore / 1048576).toFixed(0)} MB → ${(ramAfter / 1048576).toFixed(0)} MB`);
