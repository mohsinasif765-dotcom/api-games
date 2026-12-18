#!/usr/bin/env node
// Adds per-slot bets (option 'rocket', 'rocket2') to Rocket Rush:
// - new crash_cashout(round, player, option) that filters open bets by option,
// - rocket_rush meta.options = [rocket, rocket2].
// Dry run by default; --write commits.

import { Client } from 'pg';
import { readFileSync } from 'node:fs';

const WRITE = process.argv.includes('--write');
const url = process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL missing'); process.exit(1); }

const SQL = `
CREATE OR REPLACE FUNCTION public.crash_cashout(
  p_round  uuid,
  p_player uuid,
  p_option text DEFAULT NULL  -- NULL = all open bets for the player.
)
RETURNS TABLE (multiplier numeric, payout bigint, bets integer)
LANGUAGE plpgsql
AS $$
DECLARE
  r RECORD; b RECORD;
  v_now timestamptz := clock_timestamp();
  v_m numeric; v_mult numeric; v_pay bigint;
  v_total bigint := 0; v_n integer := 0; v_paid_mult numeric := 0;
  v_merchant boolean;
BEGIN
  SELECT gr.status, gr.winner_result, gr.tenant_id,
         cr.launch_at, cr.crash_at, cr.crash_point, cr.growth
    INTO r
  FROM game_rounds gr
  JOIN crash_rounds cr ON cr.round_id = gr.id
  WHERE gr.id = p_round
  FOR UPDATE OF gr;

  IF NOT FOUND THEN RAISE EXCEPTION 'CRASH_NOT_FLYING'; END IF;
  IF r.status <> 'spinning' OR r.winner_result IS NOT NULL OR v_now >= r.crash_at THEN
    RAISE EXCEPTION 'CRASH_ALREADY';
  END IF;

  v_m := LEAST(public.crash_multiplier_at(r.launch_at, v_now, r.growth), r.crash_point);

  SELECT t.wallet_mode = 'merchant_callback' INTO v_merchant
  FROM tenants t WHERE t.id = r.tenant_id;

  FOR b IN
    SELECT * FROM game_bets
    WHERE round_id = p_round
      AND player_id = p_player
      AND cashout_mult IS NULL
      AND (p_option IS NULL OR bet_option = p_option)
    FOR UPDATE
  LOOP
    v_mult := CASE
      WHEN b.auto_cashout IS NOT NULL AND b.auto_cashout <= v_m THEN b.auto_cashout
      ELSE v_m
    END;
    v_pay := FLOOR(b.amount * v_mult)::bigint;
    UPDATE game_bets
    SET cashout_mult = v_mult,
        cashed_at = v_now,
        is_win = true,
        payout_amount = v_pay,
        merchant_credit_status = CASE WHEN COALESCE(v_merchant, false) THEN 'pending' ELSE 'none' END
    WHERE id = b.id;
    v_total := v_total + v_pay;
    v_n := v_n + 1;
    v_paid_mult := GREATEST(v_paid_mult, v_mult);
  END LOOP;

  IF v_n = 0 THEN RAISE EXCEPTION 'CRASH_NO_BETS'; END IF;

  UPDATE players SET coins = coins + v_total WHERE id = p_player;

  RETURN QUERY SELECT v_paid_mult, v_total, v_n;
END;
$$;

REVOKE ALL ON FUNCTION public.crash_cashout(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
`;

const UPDATE_META = `
UPDATE public.game_configs
SET meta = jsonb_set(
  meta,
  '{options}',
  '[{"id":"rocket","name":"Rocket","multiplier":100},{"id":"rocket2","name":"Rocket 2","multiplier":100}]'::jsonb,
  true
)
WHERE slug = 'rocket_rush'
RETURNING id, meta->'options' AS options;
`;

const c = new Client({ connectionString: url });
await c.connect();
await c.query('BEGIN');
try {
  await c.query(`SELECT pg_advisory_xact_lock(hashtext('api_games.tick_game_rounds'))`);
  await c.query(SQL);
  const r = await c.query(UPDATE_META);
  console.log('config updated:', r.rows);
  if (WRITE) {
    await c.query('COMMIT');
    console.log('✔ applied');
  } else {
    await c.query('ROLLBACK');
    console.log('— dry run (pass --write to commit)');
  }
} catch (e) {
  await c.query('ROLLBACK');
  console.error('FAILED:', e.message);
  process.exit(1);
} finally {
  await c.end();
}
