#!/usr/bin/env node
/**
 * Crash jackpot: db/crash-jackpot.sql (tables, crash_jackpot_settle,
 * pending_jackpot_credits) + the jackpot-aware tick_crash_rounds() from
 * db/crash-game.sql. ONE transaction, tick lock held.
 *
 *   node scripts/apply-crash-jackpot.mjs            # dry run + self-test (rolls back)
 *   node scripts/apply-crash-jackpot.mjs --write
 *
 * Apply BEFORE deploying the gateway that reads crash_jackpot_wins.
 * Configs without meta.jackpot (rocket_rush, aviator) settle exactly as before.
 *
 * The dry run also settles a made-up round inside the transaction (Local Test
 * tenant: test config, players and bets) and checks every number. It is all
 * rolled back. DATABASE_URL is a Supavisor transaction pooler: no session SET.
 */
import fs from 'node:fs';
import pg from 'pg';

const WRITE = process.argv.includes('--write');
const LOCAL_TEST = 'bfce3fac-f473-433b-bed7-8bc19515e2ce';

const url = fs.readFileSync('.env.local', 'utf8').match(/DATABASE_URL=(.+)/)[1].trim();
const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await client.connect();

const cg = fs.readFileSync('db/crash-game.sql', 'utf8');
const start = cg.indexOf('CREATE OR REPLACE FUNCTION public.tick_crash_rounds()');
const end = cg.indexOf('-- Server-only functions');
if (start < 0 || end < 0) throw new Error('tick_crash_rounds not found in crash-game.sql');
const tickSql = cg.slice(start, end);
if (!tickSql.includes('crash_jackpot_settle(')) {
  throw new Error('crash-game.sql tick_crash_rounds has no jackpot hook');
}

const q = (sql, params) => client.query(sql, params);
const one = async (sql, params) => (await q(sql, params)).rows[0];

async function selfTest() {
  const cfg = await one(
    `INSERT INTO game_configs (tenant_id, slug, name, status, meta)
     VALUES ($1, 'crash_selftest', 'Crash self-test', 'inactive', $2::jsonb) RETURNING id`,
    [
      LOCAL_TEST,
      JSON.stringify({
        kind: 'crash',
        growth: 0.08,
        max_multiplier: 100,
        betting_seconds: 10,
        crash_pause_seconds: 4,
        rtp: 97,
        jackpot: { pct: 1, min_mult: 10 },
        options: [{ id: 'crash', name: 'Crash', multiplier: 100 }],
      }),
    ],
  );
  const players = [];
  for (const name of ['jp_a', 'jp_b', 'jp_c']) {
    players.push(
      (
        await one(
          `INSERT INTO players (tenant_id, external_id, username, coins)
           VALUES ($1, $2, $2, 0) RETURNING id`,
          [LOCAL_TEST, `selftest_${name}_${Date.now()}`],
        )
      ).id,
    );
  }
  const [a, b, c] = players;
  const round = await one(
    `INSERT INTO game_rounds (game_id, tenant_id, status, betting_ends_at, pot,
                              winner_result, spinning_ends_at, round_ends_at)
     VALUES ($1, $2, 'spinning', now() - interval '40 seconds', 0,
             '12.50', now() - interval '1 second', now() - interval '1 second')
     RETURNING id`,
    [cfg.id, LOCAL_TEST],
  );
  await q(
    `INSERT INTO crash_rounds (round_id, crash_point, launch_at, crash_at, growth)
     VALUES ($1, 12.50, now() - interval '40 seconds', now() - interval '5 seconds', 0.08)`,
    [round.id],
  );
  await q(`INSERT INTO crash_jackpots (game_id, tenant_id, pool) VALUES ($1, $2, 10000)`, [
    cfg.id,
    LOCAL_TEST,
  ]);
  // a: took 11.00x by hand (qualifies) + an auto 15x that the crash beats (loses)
  // b: auto take 10.00x, paid at settlement (qualifies)
  // c: took 2.00x by hand (does not qualify)
  const bet = (player, amount, extra = {}) =>
    q(
      `INSERT INTO game_bets (tenant_id, round_id, player_id, bet_option, amount,
                              auto_cashout, cashout_mult, cashed_at, is_win, payout_amount)
       VALUES ($1, $2, $3, 'crash', $4, $5, $6, $7, $8, $9)`,
      [
        LOCAL_TEST,
        round.id,
        player,
        amount,
        extra.auto ?? null,
        extra.mult ?? null,
        extra.mult ? new Date() : null,
        !!extra.mult,
        extra.mult ? Math.floor(amount * extra.mult) : 0,
      ],
    );
  await bet(a, 1000, { mult: 11 });
  await bet(a, 500, { auto: 15 });
  await bet(b, 3000, { auto: 10 });
  await bet(c, 2000, { mult: 2 });

  await q('SELECT public.tick_crash_rounds()');

  const checks = [];
  const expect = (label, got, want) => {
    const ok = String(got) === String(want);
    checks.push(`${ok ? '✔' : '✖'} ${label}: ${got}${ok ? '' : ` (want ${want})`}`);
    if (!ok) process.exitCode = 1;
  };
  const r = await one(`SELECT status FROM game_rounds WHERE id = $1`, [round.id]);
  expect('round settled', r.status, 'finished');
  const bets = (
    await q(
      `SELECT p.username, b.amount, b.is_win, b.payout_amount, b.cashout_mult
       FROM game_bets b JOIN players p ON p.id = b.player_id
       WHERE b.round_id = $1 ORDER BY p.username, b.amount`,
      [round.id],
    )
  ).rows.map((x) => `${x.username.split('_')[2]}:${x.amount}:${x.is_win ? 'W' : 'L'}:${x.payout_amount}`);
  expect('bets', bets.join(' '), 'a:500:L:0 a:1000:W:11000 b:3000:W:30000 c:2000:W:4000');
  const jp = await one(
    `SELECT pool, total_in, total_out, last_winners, last_paid FROM crash_jackpots WHERE game_id = $1`,
    [cfg.id],
  );
  // stakes 6500 → +65; pool 10065 shared 1000:3000 → 2516 + 7548 = 10064, 1 left.
  expect('pool after', jp.pool, 1);
  expect('contributed', jp.total_in, 65);
  expect('paid', jp.total_out, 10064);
  expect('winners', jp.last_winners, 2);
  const wins = (
    await q(
      `SELECT p.username, w.stake, w.amount, w.merchant_credit_status
       FROM crash_jackpot_wins w JOIN players p ON p.id = w.player_id
       WHERE w.round_id = $1 ORDER BY p.username`,
      [round.id],
    )
  ).rows.map((x) => `${x.username.split('_')[2]}:${x.stake}:${x.amount}:${x.merchant_credit_status}`);
  expect('jackpot wins', wins.join(' '), 'a:1000:2516:none b:3000:7548:none');
  const coins = (
    await q(`SELECT username, coins FROM players WHERE id = ANY($1::uuid[]) ORDER BY username`, [
      players,
    ])
  ).rows.map((x) => `${x.username.split('_')[2]}:${x.coins}`);
  // a: jackpot only (its 11x cash-out was paid before this test); b: 30000 + 7548.
  expect('player coins', coins.join(' '), 'a:2516 b:37548 c:0');
  const pend = await one(`SELECT public.pending_jackpot_credits($1) AS n`, [b]);
  expect('pending credits (local wallet)', pend.n, 0);
  const next = await one(
    `SELECT count(*)::int AS n FROM game_rounds WHERE game_id = $1 AND status = 'betting'`,
    [cfg.id],
  );
  // Step 4 chains the next round without looking at config status (as before).
  expect('next round opened', next.n, 1);

  // The gateway's Lucky Winner query (api-games-gateway src/lib/crash-jackpot.ts loadWinners).
  const winners = (
    await q(
      `SELECT w.round_id, w.player_id, p.username, p.avatar_url, w.stake, w.amount, w.created_at,
              (SELECT MAX(b.cashout_mult) FROM game_bets b
               WHERE b.round_id = w.round_id AND b.player_id = w.player_id AND b.is_win) AS mult
       FROM crash_jackpot_wins w
       JOIN players p ON p.id = w.player_id
       WHERE w.game_id = $1
       ORDER BY w.created_at DESC, w.amount DESC
       LIMIT 30`,
      [cfg.id],
    )
  ).rows.map((x) => `${x.username.split('_')[2]}:${x.stake}:${x.amount}:${Number(x.mult)}`);
  expect('gateway winners list', winners.join(' '), 'b:3000:7548:10 a:1000:2516:11');

  // Merchant wallets: the share waits as a pending credit (worker pays it out).
  const round2 = await one(
    `INSERT INTO game_rounds (game_id, tenant_id, status, betting_ends_at, pot, winner_result)
     VALUES ($1, $2, 'finished', now() - interval '40 seconds', 0, '20.00') RETURNING id`,
    [cfg.id, LOCAL_TEST],
  );
  await q(
    `INSERT INTO game_bets (tenant_id, round_id, player_id, bet_option, amount,
                            cashout_mult, cashed_at, is_win, payout_amount)
     VALUES ($1, $2, $3, 'crash', 1000, 20, now(), true, 20000)`,
    [LOCAL_TEST, round2.id, c],
  );
  const m = await one(
    `SELECT * FROM public.crash_jackpot_settle($1, $2, $3, 1, 10, true)`,
    [round2.id, cfg.id, LOCAL_TEST],
  );
  // pool 1 + floor(1000 × 1%) = 11, all to c.
  expect('merchant settle (in, paid)', `${m.contributed},${m.paid}`, '10,11');
  const mw = await one(
    `SELECT amount, merchant_credit_status FROM crash_jackpot_wins WHERE round_id = $1`,
    [round2.id],
  );
  expect('merchant win row', `${mw.amount}:${mw.merchant_credit_status}`, '11:pending');
  const mp = await one(`SELECT public.pending_jackpot_credits($1) AS n`, [c]);
  expect('pending credits (merchant)', mp.n, 11);
  console.log(checks.join('\n'));
}

try {
  await q('BEGIN');
  await q("SET LOCAL lock_timeout = '20s'");
  await q("SELECT pg_advisory_xact_lock(hashtext('api_games.tick_game_rounds'))");
  await q(fs.readFileSync('db/crash-jackpot.sql', 'utf8'));
  await q(tickSql);
  await q('REVOKE ALL ON FUNCTION public.tick_crash_rounds() FROM PUBLIC, anon, authenticated');
  console.log('schema + tick_crash_rounds applied in transaction');
  if (!WRITE) await selfTest();
  // A normal tick over live data with the new function (rolled back in dry run).
  const n = await one('SELECT public.tick_crash_rounds() AS n');
  console.log('live crash tick:', n.n);
  await q(WRITE && !process.exitCode ? 'COMMIT' : 'ROLLBACK');
  console.log(
    WRITE && !process.exitCode ? '✔ applied' : '(dry run — rolled back; pass --write to apply)',
  );
} catch (e) {
  await q('ROLLBACK').catch(() => {});
  console.error('✖ rolled back:', e.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
