#!/usr/bin/env node
/**
 * Pirate Fish: instant single-player fish shooter (page app/pirate-fish,
 * slug 'pirate_fish'). The page sends the hits of about one second at a time;
 * the gateway rolls each hit (src/lib/fish-game.ts PIRATE_FISH: catch chance
 * 0.97 ÷ the fish's mean multiplier, so every charged bullet returns 97%),
 * debits only the charged hits and stores the batch with record_slot_spin()
 * (db/slot-spins.sql) as one finished round with one bet, like the slots.
 *
 * One transaction, tick lock held:
 *   1. upsert game_configs.pirate_fish for Play Daira and Local Test, with
 *      meta.kind 'slot' (the tick in db/round-cron.sql skips slots, so no
 *      empty round chain is made for it);
 *   2. self-test in a savepoint that is always rolled back: a tick opens no
 *      Pirate Fish round, and a batch with no catch, a small catch with a
 *      void hit, a boss catch at the top cost and a full 60-hit batch (long
 *      audit code) record correctly.
 *
 *   node scripts/apply-pirate-fish.mjs            # dry run (rolls back)
 *   node scripts/apply-pirate-fish.mjs --write
 *
 * DATABASE_URL is a Supavisor transaction pooler: no session-level SET here.
 */
import fs from 'node:fs';
import pg from 'pg';

const WRITE = process.argv.includes('--write');
const SLUG = 'pirate_fish';
const NAME = 'Pirate Fish';
const TENANTS = [
  { id: 'c01933f1-d1a9-42a2-8ee5-30707c47e190', label: 'play-daira' },
  { id: 'bfce3fac-f473-433b-bed7-8bc19515e2ce', label: 'local-test' },
];
// Display copy of the gateway's PIRATE_FISH (the gateway's table decides).
const META = {
  kind: 'slot',
  rtp: 97,
  shooter: true,
  odds: {
    clown: [2, 2], puffer: [3, 3], green: [5, 5], angel: [7, 7], sword: [10, 10], dolphin: [15, 15],
    octopus: [40, 40], shark: [50, 50], ray: [60, 60],
    turtle: [20, 125], monkey: [25, 150], crab88: [8, 88],
    crab500: [50, 500], crab1000: [100, 1000], ghost: [100, 300], cat: [200, 1000], skeleton: [300, 1200],
  },
  max_win_mult: 1200,
  max_hits: 60,
  batch_ms: 1000,
  bet_steps: [10, 20, 50, 100, 200, 500, 1000, 2000, 5000],
};

const url = fs.readFileSync('.env.local', 'utf8').match(/DATABASE_URL=(.+)/)[1].trim();
const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await client.connect();

let ok = true;
const check = (label, cond, extra = '') => {
  console.log(`${cond ? '✔' : '✖'} ${label}${extra ? ` — ${extra}` : ''}`);
  if (!cond) ok = false;
};

// Audit code: "<cost>:" + one entry per hit (code, code*mult when caught, code~ when void).
const LONG = `10:${Array.from({ length: 60 }, (_, i) => (i === 41 ? 'skeleton*1200' : i > 41 && i < 45 ? 'skeleton~' : i % 3 ? 'puffer' : 'crab1000')).join(',')}`;
// 60 hits, 3 void → 57 charged at 10; the skeleton pays 10 × 1200.
const BATCHES = [
  [300, 0, '100:clown,clown,green'],
  [200, 400, '100:clown*2,clown~,green'],
  [10000, 6000000, '5000:shark,skeleton*1200'],
  [570, 12000, LONG],
];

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

  // The tenant's exposure cap must allow the top cost × the top multiplier.
  const caps = await client.query(
    `SELECT id, max_option_exposure FROM tenants WHERE id = ANY($1::uuid[])`,
    [TENANTS.map((t) => t.id)],
  );
  for (const c of caps.rows) {
    const label = TENANTS.find((t) => t.id === c.id).label;
    const cap = c.max_option_exposure == null ? null : Number(c.max_option_exposure);
    const top = META.bet_steps.at(-1) * META.max_win_mult;
    check(`[${label}] exposure cap fits ${top.toLocaleString('en-US')}`, cap == null || cap === 0 || cap >= top, `cap ${cap || "none"}`);
  }

  // ─── self-test (always rolled back) ───
  await client.query('SAVEPOINT selftest');
  try {
    await client.query('SELECT public.tick_game_rounds()');
    const open = await client.query(
      `SELECT count(*)::int AS n FROM game_rounds WHERE game_id = ANY($1::uuid[]) AND status <> 'finished'`,
      [Object.values(ids)],
    );
    check('tick opened no Pirate Fish round', open.rows[0].n === 0, `open ${open.rows[0].n}`);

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
      for (const [amount, payout, code] of BATCHES) {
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
          `[${t.label}] batch ${amount} → ${payout} (${code.length} chars)`,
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
