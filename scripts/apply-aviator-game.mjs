#!/usr/bin/env node
/**
 * Seed Aviator crash config (does not touch rocket_rush).
 *
 *   node scripts/apply-aviator-game.mjs
 *   node scripts/apply-aviator-game.mjs --write
 */
import fs from 'node:fs';
import pg from 'pg';

const WRITE = process.argv.includes('--write');
const PLAY_DAIRA = 'c01933f1-d1a9-42a2-8ee5-30707c47e190';
const META = {
  kind: 'crash',
  betting_seconds: 8,
  crash_pause_seconds: 4,
  max_multiplier: 100,
  growth: 0.08,
  options: [
    { id: 'aviator', name: 'Bet 1', multiplier: 100 },
    { id: 'aviator2', name: 'Bet 2', multiplier: 100 },
  ],
};

const url = fs.readFileSync('.env.local', 'utf8').match(/DATABASE_URL=(.+)/)[1].trim();
const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await client.connect();

try {
  await client.query('BEGIN');
  const cfg = await client.query(
    `INSERT INTO game_configs (tenant_id, slug, name, status, meta)
     SELECT $1, 'aviator', 'Aviator', 'active', $2::jsonb
     WHERE NOT EXISTS (
       SELECT 1 FROM game_configs WHERE slug = 'aviator' AND tenant_id = $1
     )
     RETURNING id`,
    [PLAY_DAIRA, JSON.stringify(META)],
  );
  if (!cfg.rowCount) {
    await client.query(
      `UPDATE game_configs
       SET name = 'Aviator', status = 'active', meta = $2::jsonb
       WHERE slug = 'aviator' AND tenant_id = $1`,
      [PLAY_DAIRA, JSON.stringify(META)],
    );
  }
  const n = await client.query('SELECT public.tick_crash_rounds() AS n');
  console.log('aviator config:', cfg.rowCount ? 'inserted' : 'updated', '| tick:', n.rows[0].n);
  await client.query(WRITE ? 'COMMIT' : 'ROLLBACK');
  console.log(WRITE ? 'applied' : 'dry run (pass --write)');
} catch (e) {
  await client.query('ROLLBACK').catch(() => {});
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
