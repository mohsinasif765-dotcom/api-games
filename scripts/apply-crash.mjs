#!/usr/bin/env node
/**
 * Crash: crash-curve game with a jackpot (page app/crash, slug 'crash').
 *
 * Upserts game_configs.crash for Play Daira and Local Test. Rounds run on the
 * crash engine (db/crash-game.sql, meta.kind = 'crash'); the jackpot needs
 * db/crash-jackpot.sql first (scripts/apply-crash-jackpot.mjs).
 *
 *   node scripts/apply-crash.mjs            # dry run (rolls back)
 *   node scripts/apply-crash.mjs --write
 */
import fs from 'node:fs';
import pg from 'pg';

const WRITE = process.argv.includes('--write');
const SLUG = 'crash';
const NAME = 'Crash';
const TENANTS = [
  { id: 'c01933f1-d1a9-42a2-8ee5-30707c47e190', label: 'play-daira' },
  { id: 'bfce3fac-f473-433b-bed7-8bc19515e2ce', label: 'local-test' },
];

// rtp 97 from the crash curve + 1% of stakes into the jackpot = 98% overall
// (Play Daira's target). growth 0.08: 2x at ~8.7 s, 10x at ~29 s.
// Must match the page (app/crash/page.tsx reads growth from /config).
const META = {
  kind: 'crash',
  betting_seconds: 10,
  crash_pause_seconds: 4,
  max_multiplier: 100,
  growth: 0.08,
  rtp: 97,
  jackpot: { pct: 1, min_mult: 10 },
  options: [{ id: 'crash', name: 'Crash', multiplier: 100 }],
};

const url = fs.readFileSync('.env.local', 'utf8').match(/DATABASE_URL=(.+)/)[1].trim();
const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await client.connect();

try {
  await client.query('BEGIN');
  await client.query("SET LOCAL lock_timeout = '20s'");
  await client.query("SELECT pg_advisory_xact_lock(hashtext('api_games.tick_game_rounds'))");
  const hasJackpot = await client.query(`SELECT to_regclass('public.crash_jackpots') AS t`);
  if (!hasJackpot.rows[0].t) {
    throw new Error('crash_jackpots missing: run scripts/apply-crash-jackpot.mjs --write first');
  }
  for (const t of TENANTS) {
    const up = await client.query(
      `UPDATE game_configs SET name = $3, status = 'active', meta = $4::jsonb
       WHERE slug = $1 AND tenant_id = $2 RETURNING id`,
      [SLUG, t.id, NAME, JSON.stringify(META)],
    );
    if (up.rowCount) {
      console.log(`[${t.label}] updated:`, up.rows[0].id);
      continue;
    }
    const ins = await client.query(
      `INSERT INTO game_configs (tenant_id, slug, name, status, meta)
       VALUES ($1, $2, $3, 'active', $4::jsonb) RETURNING id`,
      [t.id, SLUG, NAME, JSON.stringify(META)],
    );
    console.log(`[${t.label}] inserted:`, ins.rows[0].id);
  }
  const n = await client.query('SELECT public.tick_crash_rounds() AS n');
  console.log('crash tick:', n.rows[0].n);
  const open = await client.query(
    `SELECT gc.tenant_id, gr.status, gr.betting_ends_at FROM game_rounds gr
     JOIN game_configs gc ON gc.id = gr.game_id
     WHERE gc.slug = $1 AND gr.status <> 'finished'`,
    [SLUG],
  );
  console.log('open crash rounds:', open.rows);
  await client.query(WRITE ? 'COMMIT' : 'ROLLBACK');
  console.log(WRITE ? '✔ applied' : '(dry run — rolled back; pass --write to apply)');
} catch (e) {
  await client.query('ROLLBACK').catch(() => {});
  console.error('✖ rolled back:', e.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
