#!/usr/bin/env node
/**
 * Seed a tenant's house-control window from its recent real results and set
 * the stake threshold after which control engages.
 *
 *   node scripts/seed-house-window.mjs play-daira --hours=24 --min-usd=10
 *
 * Window = SUM(stake), SUM(payout) of the tenant's settled bets in the last
 * N hours (replaces the current window). Threshold = min-usd × coins_per_usd.
 * Takes the tick advisory lock so a concurrent settlement can't lose an update.
 */
import fs from 'node:fs';
import pg from 'pg';

const slug = process.argv[2];
const arg = (k, d) => Number(process.argv.find((a) => a.startsWith(`--${k}=`))?.split('=')[1] ?? d);
const hours = arg('hours', 24);
const minUsd = arg('min-usd', 10);
if (!slug) {
  console.error('usage: seed-house-window.mjs <tenant-slug> [--hours=24] [--min-usd=10]');
  process.exit(1);
}

const url = fs.readFileSync('.env.local', 'utf8').match(/DATABASE_URL=(.+)/)[1].trim();
const db = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await db.connect();
try {
  await db.query('BEGIN');
  await db.query("SET LOCAL lock_timeout = '20s'");
  await db.query("SELECT pg_advisory_xact_lock(hashtext('api_games.tick_game_rounds'))");
  const t = (await db.query(
    `SELECT id, coins_per_usd, house_control FROM tenants WHERE slug = $1 FOR UPDATE`, [slug],
  )).rows[0];
  if (!t) throw new Error(`tenant ${slug} not found`);
  if (!(Number(t.coins_per_usd) > 0)) throw new Error('coins_per_usd not set for tenant');
  const w = (await db.query(
    `SELECT COALESCE(SUM(b.amount), 0) AS stake, COALESCE(SUM(b.payout_amount), 0) AS payout
     FROM game_bets b JOIN game_rounds r ON r.id = b.round_id
     WHERE b.tenant_id = $1 AND r.status = 'finished'
       AND b.created_at > now() - make_interval(hours => $2)`,
    [t.id, hours],
  )).rows[0];
  const minStake = Math.round(minUsd * Number(t.coins_per_usd));
  await db.query(
    `UPDATE tenants
     SET house_window_stake = $2, house_window_payout = $3, house_min_window_stake = $4
     WHERE id = $1`,
    [t.id, w.stake, w.payout, minStake],
  );
  await db.query('COMMIT');
  const rtp = Number(w.stake) > 0 ? (Number(w.payout) / Number(w.stake)) * 100 : 0;
  console.log(`✔ ${slug}: window = last ${hours}h → stake ${w.stake}, payout ${w.payout} (RTP ${rtp.toFixed(1)}%)`);
  console.log(`  control engages after ${minStake.toLocaleString('en-US')} coins ($${minUsd}); house_control=${t.house_control}`);
  console.log(`  state now: ${Number(w.stake) >= minStake ? (rtp > 95 ? 'ACTIVE — protecting platform (RTP above cap)' : rtp < 90 ? 'ACTIVE — paying players back (RTP below floor)' : 'inside band — normal odds') : 'below threshold — normal odds'}`);
} catch (e) {
  await db.query('ROLLBACK').catch(() => {});
  console.error('✖', e.message);
  process.exitCode = 1;
} finally {
  await db.end();
}
