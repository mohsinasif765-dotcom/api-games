#!/usr/bin/env node
/**
 * Update rocket_rush betting countdown to 15 seconds.
 * Advisory-locked to avoid racing the tick cron; dry-run by default.
 */
import fs from 'node:fs';
import pg from 'pg';

const WRITE = process.argv.includes('--write');
const url = fs.readFileSync('.env.local', 'utf8').match(/DATABASE_URL=(.+)/)[1].trim();
const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await client.connect();

try {
  await client.query('BEGIN');
  await client.query("SET LOCAL lock_timeout = '20s'");
  await client.query("SELECT pg_advisory_xact_lock(hashtext('api_games.tick_game_rounds'))");

  const before = await client.query(
    `SELECT tenant_id, meta->>'betting_seconds' AS betting_seconds
       FROM game_configs WHERE slug = 'rocket_rush'`,
  );
  console.log('before:', before.rows);

  await client.query(
    `UPDATE game_configs
       SET meta = jsonb_set(meta, '{betting_seconds}', to_jsonb(15))
     WHERE slug = 'rocket_rush'`,
  );

  const after = await client.query(
    `SELECT tenant_id, meta->>'betting_seconds' AS betting_seconds
       FROM game_configs WHERE slug = 'rocket_rush'`,
  );
  console.log('after:', after.rows);

  await client.query(WRITE ? 'COMMIT' : 'ROLLBACK');
  console.log(WRITE ? '✔ applied' : '(dry run — rolled back; pass --write to apply)');
} catch (e) {
  await client.query('ROLLBACK');
  throw e;
} finally {
  await client.end();
}
