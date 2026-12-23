#!/usr/bin/env node
/**
 * Dragon vs Tiger: weighted-options card game.
 *
 * Insert game_configs.dragon_vs_tiger for Play Daira. The round engine's
 * generic tick_game_rounds() handles the full lifecycle (betting → spinning
 * → finished) because the config has NO `meta.kind` (so it is not treated
 * as a crash game) and HAS `meta.options` with multipliers:
 *   dragon x2, tie x45, tiger x2.
 *
 * pick_weighted_option() in db/round-cron.sql picks the winner weighted by
 * the per-option RTP, capped at per-option 99% so no bet is profitable for
 * the player. tenants.rtp_target (or meta.rtp) biases the pick.
 *
 *   node scripts/apply-dragon-vs-tiger.mjs            # dry run (rolls back)
 *   node scripts/apply-dragon-vs-tiger.mjs --write
 */
import fs from 'node:fs';
import pg from 'pg';

const WRITE = process.argv.includes('--write');
const SLUG = 'dragon_vs_tiger';
const NAME = 'Dragon vs Tiger';
/**
 * Seed one row per tenant. Play Daira is the prod tenant (merchant_callback
 * wallet). local-test is the always-on local-wallet tenant used for gateway
 * smoke bets without a real merchant callback.
 */
const TENANTS = [
  { id: 'c01933f1-d1a9-42a2-8ee5-30707c47e190', label: 'play-daira' },
  { id: 'bfce3fac-f473-433b-bed7-8bc19515e2ce', label: 'local-test' },
];

// Round rhythm matches the frontend: 22 s to place bets (the VS intro hides
// the timer for its first ~2.5 s, so players see it count from 20), then a
// 20 s reveal window. The reveal choreography (deal → flip → mascot → stamp)
// runs ~6 s and the result then stays on screen; under ~8 s cuts the stamp off.
// RTP biases toward the two x2 options; 97 leaves the house ~3% edge.
const META = {
  betting_seconds: 22,
  spinning_seconds: 20,
  rtp: 97,
  options: [
    { id: 'dragon', name: 'Dragon', multiplier: 2 },
    { id: 'tie', name: 'Tie', multiplier: 45 },
    { id: 'tiger', name: 'Tiger', multiplier: 2 },
  ],
};

const url = fs
  .readFileSync('.env.local', 'utf8')
  .match(/DATABASE_URL=(.+)/)[1]
  .trim();
const client = new pg.Client({
  connectionString: url,
  ssl: { rejectUnauthorized: false },
});
await client.connect();

try {
  await client.query('BEGIN');
  await client.query("SET LOCAL lock_timeout = '20s'");
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtext('api_games.dragon_vs_tiger'))",
  );

  // Upsert each tenant row (idempotent).
  for (const t of TENANTS) {
    const existing = await client.query(
      `SELECT id FROM game_configs WHERE slug = $1 AND tenant_id = $2`,
      [SLUG, t.id],
    );
    if (existing.rowCount === 0) {
      const cfg = await client.query(
        `INSERT INTO game_configs (tenant_id, slug, name, status, meta)
         VALUES ($1, $2, $3, 'active', $4::jsonb)
         RETURNING id`,
        [t.id, SLUG, NAME, JSON.stringify(META)],
      );
      console.log(`[${t.label}] inserted:`, cfg.rows[0].id);
    } else {
      const cfg = await client.query(
        `UPDATE game_configs
           SET name = $3, status = 'active', meta = $4::jsonb
         WHERE slug = $1 AND tenant_id = $2
         RETURNING id`,
        [SLUG, t.id, NAME, JSON.stringify(META)],
      );
      console.log(`[${t.label}] updated:`, cfg.rows[0].id);
    }
  }

  // Kick the round engine so the first round opens immediately for every
  // new config instead of waiting on the next tick.
  const ticked = await client.query('SELECT public.tick_game_rounds() AS n');
  console.log('tick:', ticked.rows[0].n);

  const open = await client.query(
    `SELECT gc.tenant_id, gr.id, gr.status, gr.betting_ends_at, gr.winner_result
       FROM game_rounds gr
       JOIN game_configs gc ON gc.id = gr.game_id
      WHERE gc.slug = $1 AND gr.status <> 'finished'
      ORDER BY gr.created_at DESC`,
    [SLUG],
  );
  console.log('open dragon_vs_tiger rounds:', open.rows);

  await client.query(WRITE ? 'COMMIT' : 'ROLLBACK');
  console.log(
    WRITE ? '✔ applied' : '(dry run — rolled back; pass --write to apply)',
  );
} catch (e) {
  await client.query('ROLLBACK').catch(() => {});
  console.error('✖ rolled back:', e.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
