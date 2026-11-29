#!/usr/bin/env node
/**
 * Apply db/anon-lockdown.sql in one transaction, then prove it via the
 * public REST API with the anon key (what any browser can do).
 *
 *   node scripts/apply-anon-lockdown.mjs            # apply + verify
 *   node scripts/apply-anon-lockdown.mjs --verify   # verify only
 *
 * Takes the tick advisory lock (like apply-settlement-v2) so ENABLE RLS never
 * deadlocks with the 1 s round tick.
 */
import fs from 'node:fs';
import pg from 'pg';

const env = fs.readFileSync('.env.local', 'utf8');
const get = (k) => env.match(new RegExp(`^${k}=(.+)$`, 'm'))?.[1].trim();
const DB = get('DATABASE_URL');
const ANON = get('NEXT_PUBLIC_SUPABASE_ANON_KEY');
const REST = (process.env.REST_URL || 'https://games.baas.zuvodev.com') + '/rest/v1';

if (!process.argv.includes('--verify')) {
  const db = new pg.Client({ connectionString: DB, ssl: { rejectUnauthorized: false } });
  await db.connect();
  try {
    await db.query('BEGIN');
    await db.query("SET LOCAL lock_timeout = '10s'");
    await db.query("SELECT pg_advisory_xact_lock(hashtext('api_games.tick_game_rounds'))");
    await db.query(fs.readFileSync('db/anon-lockdown.sql', 'utf8'));
    await db.query('COMMIT');
    console.log('✔ applied db/anon-lockdown.sql');
  } catch (e) {
    await db.query('ROLLBACK').catch(() => {});
    console.error('✖ rolled back:', e.message);
    process.exit(1);
  } finally {
    await db.end();
  }
}

const NONE = '00000000-0000-0000-0000-000000000000';
const call = async (method, path, body) => {
  const r = await fetch(`${REST}/${path}`, {
    method,
    headers: {
      apikey: ANON, Authorization: `Bearer ${ANON}`,
      'Content-Type': 'application/json', Prefer: 'return=minimal',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return r.status;
};
const ok = (s) => s >= 200 && s < 300;
// [label, method, path, body, mustSucceed]
const CHECKS = [
  ['read rounds', 'GET', 'game_rounds?select=id,status,winner_result&limit=1', null, true],
  ['read configs', 'GET', 'game_configs?select=id,slug,meta&limit=1', null, true],
  ['read bets (game columns)', 'GET', 'game_bets?select=id,round_id,player_id,bet_option,amount,payout_amount,is_win,created_at&limit=1', null, true],
  ['history join', 'GET', 'game_bets?select=amount,game_rounds!inner(game_id)&limit=1', null, true],
  ['read players (public columns)', 'GET', 'players?select=id,username,avatar_url,coins&limit=1', null, true],
  ['read players.sstoken', 'GET', 'players?select=sstoken&limit=1', null, false],
  ['read players.external_id', 'GET', 'players?select=external_id&limit=1', null, false],
  ['read bets merchant columns', 'GET', 'game_bets?select=merchant_debit_req&limit=1', null, false],
  ['read tenants', 'GET', 'tenants?select=id&limit=1', null, false],
  ['read tenant_ledger', 'GET', 'tenant_ledger?select=*&limit=1', null, false],
  ['read player_api_keys', 'GET', 'player_api_keys?select=*&limit=1', null, false],
  ['update players (no-op filter)', 'PATCH', `players?id=eq.${NONE}`, { coins: 0 }, false],
  ['update bets (no-op filter)', 'PATCH', `game_bets?id=eq.${NONE}`, { payout_amount: 0 }, false],
  ['delete rounds (no-op filter)', 'DELETE', `game_rounds?id=eq.${NONE}`, null, false],
  // Pure helper — proves anon can't call DB functions (never call the tick itself).
  ['rpc option_multiplier', 'POST', 'rpc/option_multiplier', { p_options: [], p_id: 'x' }, false],
];
let bad = 0;
for (const [label, method, path, body, must] of CHECKS) {
  const s = await call(method, path, body);
  const pass = must ? ok(s) : !ok(s);
  if (!pass) bad++;
  console.log(`${pass ? '✔' : '✖'} ${label.padEnd(32)} ${String(s).padEnd(4)} ${must ? 'allowed' : 'blocked'} expected`);
}
process.exit(bad ? 1 : 0);
