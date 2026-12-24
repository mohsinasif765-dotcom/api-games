#!/usr/bin/env node
/**
 * Super 777: instant classic 3-reel, 3-row, 5-line slot (page app/super-777,
 * slug 'super_777'), drawn and paid by the gateway (src/lib/line-slot.ts
 * SUPER_777, screen-weighted table, RTP 97%, max 103×) and stored by
 * record_slot_spin() (db/slot-spins.sql), like the other instant slots.
 *
 * One transaction, tick lock held:
 *   1. upsert game_configs.super_777 for Play Daira and Local Test, with
 *      meta.kind 'slot' (the tick in db/round-cron.sql skips slots, so no
 *      empty round chain is made for it);
 *   2. check each tenant's exposure cap allows the top bet × 103;
 *   3. self-test in a savepoint that is always rolled back: a tick opens no
 *      slot round, and a losing spin, a two-cherries line (×0.6) and the top
 *      win (7-7-7 on a diagonal, ×100 at the 20 000 bet) record correctly.
 *
 *   node scripts/apply-super-777.mjs            # dry run (rolls back)
 *   node scripts/apply-super-777.mjs --write
 *
 * DATABASE_URL is a Supavisor transaction pooler: no session-level SET here.
 */
import fs from 'node:fs';
import pg from 'pg';

const WRITE = process.argv.includes('--write');
const SLUG = 'super_777';
const NAME = 'Super 777';
const TENANTS = [
  { id: 'c01933f1-d1a9-42a2-8ee5-30707c47e190', label: 'play-daira' },
  { id: 'bfce3fac-f473-433b-bed7-8bc19515e2ce', label: 'local-test' },
];
// Display copy of the gateway's SUPER_777 (the gateway's table decides).
// Each winning line pays the bet × its multiplier; all winning lines add up.
const META = {
  kind: 'slot',
  rtp: 97,
  reels: 3,
  rows: 3,
  lines: 5,
  pays: { seven: 100, bell: 60, diamond: 20, watermelon: 10, grapes: 6, mango: 3, cherries: 1 },
  two_cherries: 0.6,
  max_win_mult: 103,
  bet_steps: [100, 200, 500, 1000, 2000, 5000, 10000, 20000],
};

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
  const tick = await client.query(`SELECT prosrc FROM pg_proc WHERE proname = 'tick_game_rounds' LIMIT 1`);
  if (!tick.rows[0] || !tick.rows[0].prosrc.includes("'slot'")) {
    throw new Error('live tick_game_rounds() does not skip slots: run scripts/apply-ace-cascade.mjs first');
  }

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

  // The tenant's exposure cap (0 or null = none) must allow the top bet × the top multiplier.
  const caps = await client.query(
    `SELECT id, max_option_exposure FROM tenants WHERE id = ANY($1::uuid[])`,
    [TENANTS.map((t) => t.id)],
  );
  for (const c of caps.rows) {
    const label = TENANTS.find((t) => t.id === c.id).label;
    const cap = c.max_option_exposure == null ? null : Number(c.max_option_exposure);
    const top = META.bet_steps.at(-1) * META.max_win_mult;
    check(`[${label}] exposure cap fits ${top.toLocaleString('en-US')}`, cap == null || cap === 0 || cap >= top, `cap ${cap || 'none'}`);
  }

  // ─── self-test (always rolled back) ───
  await client.query('SAVEPOINT selftest');
  try {
    await client.query('SELECT public.tick_game_rounds()');
    const open = await client.query(
      `SELECT count(*)::int AS n FROM game_rounds WHERE game_id = ANY($1::uuid[]) AND status <> 'finished'`,
      [Object.values(ids)],
    );
    check('tick opened no Super 777 round', open.rows[0].n === 0, `open ${open.rows[0].n}`);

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
      // Audit code = the 3×3 window, column-major (as the gateway's playLines returns it).
      for (const [amount, payout, code] of [
        [1000, 0, 'GCMWMCWCG'],
        [100, 60, 'CMDMCDLG7'],
        [20000, 2000000, 'MG7C7G7CM'],
      ]) {
        const r = await client.query(
          `SELECT * FROM public.record_slot_spin($1, $2, $3, $4, $5, $6, NULL)`,
          [ids[t.id], t.id, pl.rows[0].id, amount, payout, code],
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
            x.is_win === payout > 0 && x.merchant_credit_status === want && x.game_id === ids[t.id] &&
            x.winner_result === code,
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
