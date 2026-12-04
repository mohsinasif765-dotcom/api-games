#!/usr/bin/env node
/**
 * Apply db/slot-spins.sql (record_slot_spin), then self-test it inside a
 * transaction that is always rolled back (nothing is left behind):
 *   - browser roles (anon, authenticated) cannot execute it;
 *   - a losing and a winning spin create one finished round + one bet each,
 *     with the right win flag / merchant credit status.
 *
 *   node scripts/apply-slot-spins.mjs
 *
 * DATABASE_URL is a Supavisor transaction pooler: no session-level SET here.
 */
import fs from 'node:fs';
import pg from 'pg';

const url = fs.readFileSync('.env.local', 'utf8').match(/DATABASE_URL=(.+)/)[1].trim();
const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await client.connect();
const SIG = 'public.record_slot_spin(uuid, uuid, uuid, bigint, bigint, text, text)';

try {
  await client.query('BEGIN');
  await client.query("SET LOCAL lock_timeout = '20s'");
  await client.query(fs.readFileSync('db/slot-spins.sql', 'utf8'));
  await client.query('COMMIT');
  console.log('applied db/slot-spins.sql');
} catch (e) {
  await client.query('ROLLBACK').catch(() => {});
  console.error('apply failed:', e.message);
  await client.end();
  process.exit(1);
}

let ok = true;
const check = (label, cond, extra = '') => {
  console.log(`${cond ? '✔' : '✖'} ${label}${extra ? ` — ${extra}` : ''}`);
  if (!cond) ok = false;
};

try {
  await client.query('BEGIN');
  await client.query("SET LOCAL statement_timeout = '20s'");
  for (const role of ['anon', 'authenticated']) {
    const { rows } = await client.query(
      `SELECT has_function_privilege($1, '${SIG}', 'EXECUTE') AS can`,
      [role],
    );
    check(`${role} cannot execute`, rows[0].can === false);
  }

  const { rows: [g] } = await client.query(
    `SELECT id FROM game_configs WHERE slug = 'lord_of_olympus' AND tenant_id IS NULL`,
  );
  const { rows: [p] } = await client.query(
    `SELECT p.id, p.tenant_id, t.wallet_mode FROM players p JOIN tenants t ON t.id = p.tenant_id
     ORDER BY (t.wallet_mode = 'merchant_callback') DESC, p.created_at LIMIT 1`,
  );
  for (const [amount, payout] of [[1000, 0], [1000, 1400]]) {
    const { rows: [r] } = await client.query(
      `SELECT * FROM public.record_slot_spin($1, $2, $3, $4, $5, $6, NULL)`,
      [g.id, p.tenant_id, p.id, amount, payout, '0'.repeat(30)],
    );
    const { rows: [row] } = await client.query(
      `SELECT g.status, g.winner_result, g.pot, b.bet_option, b.amount, b.payout_amount,
              b.is_win, b.merchant_credit_status, b.tenant_id = g.tenant_id AS same_tenant
       FROM game_bets b JOIN game_rounds g ON g.id = b.round_id WHERE b.id = $1`,
      [r.bet_id],
    );
    const wantCredit = payout > 0 && p.wallet_mode === 'merchant_callback' ? 'pending' : 'none';
    check(
      `spin ${amount} → ${payout}`,
      row.status === 'finished' && Number(row.pot) === amount && row.bet_option === 'spin' &&
        Number(row.payout_amount) === payout && row.is_win === payout > 0 &&
        row.merchant_credit_status === wantCredit && row.same_tenant,
      JSON.stringify(row),
    );
  }
} catch (e) {
  check('self-test ran', false, e.message);
} finally {
  await client.query('ROLLBACK').catch(() => {});
  await client.end();
}
process.exit(ok ? 0 : 1);
