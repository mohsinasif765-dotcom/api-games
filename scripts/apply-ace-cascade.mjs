#!/usr/bin/env node
/**
 * Ace Cascade: instant card-cascade slot (page app/ace-cascade, slug
 * 'ace_cascade'), drawn and paid by the gateway (src/lib/cascade-slot.ts,
 * RTP 97%) and stored by record_slot_spin() (db/slot-spins.sql).
 *
 * One transaction, tick lock held:
 *   1. tick_game_rounds() / tick_game_rounds_locked() from db/round-cron.sql,
 *      which now skip kind 'slot' (no empty round chain for instant slots);
 *   2. upsert game_configs.ace_cascade for Play Daira and Local Test;
 *   3. mark Lord of Olympus (also an instant slot) kind 'slot' too, and close
 *      the empty rounds its tick chain still has open (the tick would never
 *      close them now). Rounds with bets are never touched: the run stops;
 *   4. self-test in a savepoint that is always rolled back: the tick opens no
 *      slot round, and a losing and a winning spin record correctly.
 *
 *   node scripts/apply-ace-cascade.mjs            # dry run (rolls back)
 *   node scripts/apply-ace-cascade.mjs --write
 *
 * DATABASE_URL is a Supavisor transaction pooler: no session-level SET here.
 */
import fs from 'node:fs';
import pg from 'pg';

const WRITE = process.argv.includes('--write');
const SLUG = 'ace_cascade';
// Other instant slots (gateway SLOT_GAMES) that still lack kind 'slot'.
const OTHER_SLOTS = ['lord_of_olympus'];
const NAME = 'Ace Cascade';
const TENANTS = [
  { id: 'c01933f1-d1a9-42a2-8ee5-30707c47e190', label: 'play-daira' },
  { id: 'bfce3fac-f473-433b-bed7-8bc19515e2ce', label: 'local-test' },
];
// Display copy of the gateway's ACE_CASCADE (the gateway's table decides).
const META = {
  kind: 'slot',
  rtp: 97,
  cols: 5,
  rows: 4,
  combo: [1, 2, 3, 5],
  max_win_mult: 500,
  bet_steps: [100, 200, 500, 1000, 2000, 5000, 10000, 20000],
};

const rc = fs.readFileSync('db/round-cron.sql', 'utf8');
const start = rc.indexOf('CREATE OR REPLACE FUNCTION public.tick_game_rounds()');
const end = rc.indexOf("SELECT cron.schedule('tick-game-rounds'");
if (start < 0 || end < 0) throw new Error('tick functions not found in round-cron.sql');
const tickSql = rc.slice(start, end);
if ((tickSql.match(/NOT IN \('crash', 'slot'\)/g) || []).length !== 3) {
  throw new Error('round-cron.sql does not skip slots in all three tick loops');
}

const url = fs.readFileSync('.env.local', 'utf8').match(/DATABASE_URL=(.+)/)[1].trim();
const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await client.connect();

let ok = true;
const check = (label, cond, extra = '') => {
  console.log(`${cond ? '✔' : '✖'} ${label}${extra ? ` — ${extra}` : ''}`);
  if (!cond) ok = false;
};

try {
  await client.query('BEGIN');
  await client.query("SET LOCAL lock_timeout = '20s'");
  await client.query("SELECT pg_advisory_xact_lock(hashtext('api_games.tick_game_rounds'))");
  const fn = await client.query(`SELECT to_regprocedure('public.record_slot_spin(uuid, uuid, uuid, bigint, bigint, text, text)') AS f`);
  if (!fn.rows[0].f) throw new Error('record_slot_spin missing: run scripts/apply-slot-spins.mjs first');

  await client.query(tickSql);
  console.log('tick_game_rounds(): slots skipped');

  const ids = {};
  for (const t of TENANTS) {
    const up = await client.query(
      `UPDATE game_configs SET name = $3, status = 'active', meta = $4::jsonb
       WHERE slug = $1 AND tenant_id = $2 RETURNING id`,
      [SLUG, t.id, NAME, JSON.stringify(META)],
    );
    if (up.rowCount) {
      ids[t.id] = up.rows[0].id;
      console.log(`[${t.label}] updated:`, up.rows[0].id);
      continue;
    }
    const ins = await client.query(
      `INSERT INTO game_configs (tenant_id, slug, name, status, meta)
       VALUES ($1, $2, $3, 'active', $4::jsonb) RETURNING id`,
      [t.id, SLUG, NAME, JSON.stringify(META)],
    );
    ids[t.id] = ins.rows[0].id;
    console.log(`[${t.label}] inserted:`, ins.rows[0].id);
  }

  const marked = await client.query(
    `UPDATE game_configs SET meta = COALESCE(meta, '{}'::jsonb) || '{"kind":"slot"}'::jsonb
     WHERE slug = ANY($1) AND COALESCE(meta->>'kind', '') <> 'slot'
     RETURNING slug, tenant_id`,
    [OTHER_SLOTS],
  );
  console.log('kind slot set on:', marked.rows.map((r) => `${r.slug}/${r.tenant_id ?? 'global'}`).join(', ') || '(none)');

  const busy = await client.query(
    `SELECT count(*)::int AS n FROM game_rounds gr JOIN game_configs gc ON gc.id = gr.game_id
     WHERE gc.meta->>'kind' = 'slot' AND gr.status <> 'finished'
       AND EXISTS (SELECT 1 FROM game_bets b WHERE b.round_id = gr.id)`,
  );
  if (busy.rows[0].n) throw new Error(`${busy.rows[0].n} open slot round(s) have bets: settle them first`);
  const closed = await client.query(
    `UPDATE game_rounds gr SET status = 'finished', round_ends_at = COALESCE(gr.round_ends_at, now())
     FROM game_configs gc
     WHERE gc.id = gr.game_id AND gc.meta->>'kind' = 'slot' AND gr.status <> 'finished'
     RETURNING gr.id`,
  );
  console.log('empty slot rounds closed:', closed.rowCount);

  // ─── self-test (always rolled back) ───
  await client.query('SAVEPOINT selftest');
  try {
    await client.query('SELECT public.tick_game_rounds()');
    const open = await client.query(
      `SELECT count(*)::int AS n FROM game_rounds gr JOIN game_configs gc ON gc.id = gr.game_id
       WHERE gc.meta->>'kind' = 'slot' AND gr.status <> 'finished'`,
    );
    check('no slot game has an open round after a tick', open.rows[0].n === 0, `open ${open.rows[0].n}`);
    // Rows made in this transaction carry its now(); other sessions' do not.
    const made = await client.query(
      `SELECT COALESCE(gc.meta->>'kind', '') AS kind, count(*)::int AS n
       FROM game_rounds gr JOIN game_configs gc ON gc.id = gr.game_id
       WHERE gr.created_at = now() GROUP BY 1`,
    );
    const by = Object.fromEntries(made.rows.map((r) => [r.kind || 'round', r.n]));
    check('tick opened no crash or slot round', !by.crash && !by.slot, JSON.stringify(by));

    for (const t of TENANTS) {
      const pl = await client.query(
        `SELECT p.id, t.wallet_mode FROM players p JOIN tenants t ON t.id = p.tenant_id
         WHERE p.tenant_id = $1 ORDER BY p.created_at LIMIT 1`,
        [t.id],
      );
      if (!pl.rows[0]) {
        console.log(`[${t.label}] no player to test with`);
        continue;
      }
      for (const [amount, payout] of [
        [1000, 0],
        [1000, 5471],
      ]) {
        const r = await client.query(
          `SELECT * FROM public.record_slot_spin($1, $2, $3, $4, $5, $6, NULL)`,
          [ids[t.id], t.id, pl.rows[0].id, amount, payout, 'ahkqkQjsqdKajJchsakd|cdh'],
        );
        const row = await client.query(
          `SELECT g.status, g.winner_result, b.bet_option, b.payout_amount, b.is_win,
                  b.merchant_credit_status, g.game_id
           FROM game_bets b JOIN game_rounds g ON g.id = b.round_id WHERE b.id = $1`,
          [r.rows[0].bet_id],
        );
        const x = row.rows[0];
        const want = payout > 0 && pl.rows[0].wallet_mode === 'merchant_callback' ? 'pending' : 'none';
        check(
          `[${t.label}] spin ${amount} → ${payout}`,
          x.status === 'finished' && x.bet_option === 'spin' && Number(x.payout_amount) === payout &&
            x.is_win === payout > 0 && x.merchant_credit_status === want && x.game_id === ids[t.id],
          `${x.status} ${x.merchant_credit_status}`,
        );
      }
    }
  } finally {
    await client.query('ROLLBACK TO SAVEPOINT selftest');
  }

  if (!ok) throw new Error('self-test failed');
  await client.query(WRITE ? 'COMMIT' : 'ROLLBACK');
  console.log(WRITE ? '✔ applied' : '(dry run — rolled back; pass --write to apply)');
} catch (e) {
  await client.query('ROLLBACK').catch(() => {});
  console.error('✖ rolled back:', e.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
