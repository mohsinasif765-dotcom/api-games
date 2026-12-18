#!/usr/bin/env node
/**
 * Crash games (Rocket Rush): db/crash-game.sql + the crash-aware
 * tick_game_rounds() / tick_game_rounds_locked() from db/round-cron.sql,
 * and the Play Daira rocket_rush config — ONE transaction, tick lock held.
 *
 *   node scripts/apply-crash-game.mjs            # dry run (rolls back)
 *   node scripts/apply-crash-game.mjs --write
 *
 * Apply BEFORE deploying the gateway: its engine reads crash_rounds.
 * DATABASE_URL is a Supavisor transaction pooler: no session-level SET here.
 */
import fs from 'node:fs';
import pg from 'pg';

const WRITE = process.argv.includes('--write');
const PLAY_DAIRA = 'c01933f1-d1a9-42a2-8ee5-30707c47e190';
const META = {
  kind: 'crash',
  betting_seconds: 15,
  crash_pause_seconds: 4,
  max_multiplier: 100,
  growth: 0.12,
  options: [{ id: 'rocket', name: 'Rocket', multiplier: 100 }],
};

const url = fs.readFileSync('.env.local', 'utf8').match(/DATABASE_URL=(.+)/)[1].trim();
const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await client.connect();

// Only the two tick functions from round-cron.sql (the rest is unchanged).
const rc = fs.readFileSync('db/round-cron.sql', 'utf8');
const start = rc.indexOf('CREATE OR REPLACE FUNCTION public.tick_game_rounds()');
const end = rc.indexOf("SELECT cron.schedule('tick-game-rounds'");
if (start < 0 || end < 0) throw new Error('tick functions not found in round-cron.sql');
const tickSql = rc.slice(start, end);
if (!tickSql.includes("<> 'crash'") || !tickSql.includes('tick_crash_rounds()')) {
  throw new Error('round-cron.sql is not the crash-aware version');
}

try {
  await client.query('BEGIN');
  await client.query("SET LOCAL lock_timeout = '20s'");
  await client.query("SELECT pg_advisory_xact_lock(hashtext('api_games.tick_game_rounds'))");
  await client.query(fs.readFileSync('db/crash-game.sql', 'utf8'));
  await client.query(tickSql);
  const cfg = await client.query(
    `INSERT INTO game_configs (tenant_id, slug, name, status, meta)
     SELECT $1, 'rocket_rush', 'Rocket Rush', 'active', $2::jsonb
     WHERE NOT EXISTS (
       SELECT 1 FROM game_configs WHERE slug = 'rocket_rush' AND tenant_id = $1
     )
     RETURNING id`,
    [PLAY_DAIRA, JSON.stringify(META)],
  );
  const n = await client.query('SELECT public.tick_crash_rounds() AS n');
  console.log('config inserted:', cfg.rowCount, '| crash tick:', n.rows[0].n);
  const open = await client.query(
    `SELECT gr.status, gr.betting_ends_at FROM game_rounds gr
     JOIN game_configs gc ON gc.id = gr.game_id
     WHERE gc.slug = 'rocket_rush' AND gr.status <> 'finished'`,
  );
  console.log('open rocket_rush rounds:', open.rows);
  await client.query(WRITE ? 'COMMIT' : 'ROLLBACK');
  console.log(WRITE ? '✔ applied' : '(dry run — rolled back; pass --write to apply)');
} catch (e) {
  await client.query('ROLLBACK').catch(() => {});
  console.error('✖ rolled back:', e.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
