#!/usr/bin/env node
/**
 * Neon Rave: instant 5-reel, 3-row, 243-ways slot (page app/neon-rave, slug
 * 'neon_rave'), drawn and paid by the gateway (src/lib/ways-slot.ts
 * NEON_RAVE: mystery notes reveal one symbol, 3 scatters give 8 free spins
 * with reel 3 full wild; exact RTP 97%, cap 500×) and stored by
 * record_slot_spin() (db/slot-spins.sql), like the other instant slots.
 *
 * One transaction, tick lock held:
 *   1. upsert game_configs.neon_rave for Play Daira and Local Test, with
 *      meta.kind 'slot' (the tick in db/round-cron.sql skips slots, so no
 *      empty round chain is made for it);
 *   2. check each tenant's exposure cap allows the top bet × 500;
 *   3. self-test in a savepoint that is always rolled back: a tick opens no
 *      slot round, and a losing spin, a small win with a mystery reveal and a
 *      capped free game (×500 at the 20 000 bet, long audit code) record
 *      correctly.
 *
 *   node scripts/apply-neon-rave.mjs            # dry run (rolls back)
 *   node scripts/apply-neon-rave.mjs --write
 *
 * DATABASE_URL is a Supavisor transaction pooler: no session-level SET here.
 */
import fs from 'node:fs';
import pg from 'pg';

const WRITE = process.argv.includes('--write');
const SLUG = 'neon_rave';
const NAME = 'Neon Rave';
const TENANTS = [
  { id: 'c01933f1-d1a9-42a2-8ee5-30707c47e190', label: 'play-daira' },
  { id: 'bfce3fac-f473-433b-bed7-8bc19515e2ce', label: 'local-test' },
];
// Display copy of the gateway's NEON_RAVE (the gateway decides every spin).
// Pays are the bet × this, per way, for 3 / 4 / 5 reels.
const META = {
  kind: 'slot',
  rtp: 97,
  reels: 5,
  rows: 3,
  ways: 243,
  pays: {
    deck: [0.8, 2, 4],
    headphones: [0.6, 1.2, 3.2],
    fan: [0.4, 1, 2.4],
    glasses: [0.4, 0.8, 2],
    a: [0.2, 0.6, 1.2],
    k: [0.2, 0.4, 1],
    q: [0.2, 0.4, 0.8],
  },
  wild_reels: [2, 3, 4, 5],
  mystery_reels: [1, 2, 4, 5],
  scatter_reels: [1, 3, 5],
  free_spins: 8,
  free_full_wild_reel: 3,
  max_win_mult: 500,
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
  // The tick settles live rounds (player and tenant rows); its own savepoint
  // is rolled back first so those locks are gone before the test spins lock
  // the tenant row (both at once deadlocked against live traffic).
  await client.query('SAVEPOINT ticktest');
  try {
    await client.query('SELECT public.tick_game_rounds()');
    const open = await client.query(
      `SELECT count(*)::int AS n FROM game_rounds WHERE game_id = ANY($1::uuid[]) AND status <> 'finished'`,
      [Object.values(ids)],
    );
    check('tick opened no Neon Rave round', open.rows[0].n === 0, `open ${open.rows[0].n}`);
  } finally {
    await client.query('ROLLBACK TO SAVEPOINT ticktest');
  }

  await client.query('SAVEPOINT selftest');
  try {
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
      // Audit code = the 15-cell screen, column-major ('>' + reveal when notes
      // landed; '#' + each free spin), as the gateway's playWays returns it.
      // Paid screen: scatters on reels 1, 3 and 5; then 8 deck-heavy free
      // spins with reel 3 full wild, capped at 500×.
      const freeGame = `XqkgadqXahWfkqX${'#ddhdadFFFddWdhd'.repeat(8)}`;
      for (const [amount, payout, code] of [
        [1000, 0, 'qkagfhqkagfhqka'],
        [100, 40, 'qMkqgaqahkfkfdg>q'], // notes → q: q×2·q·q on reels 1–3, 2 ways × 5 × 0.04 × 100
        [20000, 10000000, freeGame],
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
  console.error('✖ rolled back:', e.message, e.detail ? `\n  ${e.detail}` : '', e.where ? `\n  ${e.where}` : '');
  process.exitCode = 1;
} finally {
  await client.end();
}
