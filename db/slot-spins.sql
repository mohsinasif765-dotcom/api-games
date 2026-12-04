-- Instant slot spins (Lord of Olympus) recorded like round bets (2026-12-04).
--
-- The gateway draws the spin (fixed odds, never steered by house control) and
-- calls this inside its own transaction, after the player's row is locked and
-- the stake is debited. Each spin is stored as one finished round with one bet
-- so history, rankings, today stats, merchant win credits (pending → worker)
-- and tenant fees work exactly as for round games.
--
-- Not counted in house_window_* : the slot's RTP is fixed by its paytable, and
-- feeding it into the band would make round games steer against its results.
--
-- Gateway only: browser roles must never be able to record a spin.
--
-- Apply: node scripts/apply-slot-spins.mjs  (applies, then self-tests in a rolled-back transaction)

CREATE OR REPLACE FUNCTION public.record_slot_spin(
  p_game_id uuid,
  p_tenant_id uuid,
  p_player_id uuid,
  p_amount bigint,
  p_payout bigint,
  p_result text,
  p_merchant_req text
)
RETURNS TABLE (round_id uuid, bet_id uuid)
LANGUAGE plpgsql
AS $$
DECLARE
  v_round uuid;
  v_bet uuid;
  v_merchant boolean;
  v_rate numeric(24, 12);
  v_bal numeric(24, 8);
  v_fee numeric(24, 8);
  v_charge numeric(24, 8);
  v_new_bal numeric(24, 8);
  v_fee_mode text;
  v_cpu numeric;
  v_pct numeric;
  v_net bigint;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 OR p_payout IS NULL OR p_payout < 0 THEN
    RAISE EXCEPTION 'record_slot_spin: bad amount/payout';
  END IF;

  SELECT wallet_mode = 'merchant_callback' INTO v_merchant
  FROM tenants WHERE id = p_tenant_id;

  INSERT INTO game_rounds (
    game_id, tenant_id, status, winner_result, pot,
    betting_ends_at, spinning_ends_at, round_ends_at
  )
  VALUES (p_game_id, p_tenant_id, 'finished', p_result, p_amount, now(), now(), now())
  RETURNING id INTO v_round;

  INSERT INTO game_bets (
    tenant_id, round_id, player_id, bet_option, amount,
    payout_amount, is_win, merchant_debit_req, merchant_credit_status
  )
  VALUES (
    p_tenant_id, v_round, p_player_id, 'spin', p_amount,
    p_payout, p_payout > 0, p_merchant_req,
    CASE WHEN p_payout > 0 AND COALESCE(v_merchant, false) THEN 'pending' ELSE 'none' END
  )
  RETURNING id INTO v_bet;

  -- Tenant fees — same rules as tick_game_rounds (db/round-cron.sql).
  IF p_tenant_id IS NOT NULL THEN
    SELECT coin_to_usdt_rate, usdt_balance, fee_mode, coins_per_usd, ggr_fee_pct
      INTO v_rate, v_bal, v_fee_mode, v_cpu, v_pct
    FROM tenants WHERE id = p_tenant_id
    FOR UPDATE;

    IF FOUND THEN
      -- Legacy per-losing-bet fee.
      IF p_payout = 0 AND COALESCE(v_fee_mode, 'loss') = 'loss'
         AND COALESCE(v_rate, 0) > 0 THEN
        v_fee := (p_amount::numeric) * v_rate;
        v_charge := LEAST(v_fee, GREATEST(v_bal, 0));
        v_new_bal := GREATEST(v_bal - v_charge, 0);
        UPDATE tenants
        SET usdt_balance = v_new_bal,
            status = CASE WHEN v_charge < v_fee THEN 'suspended' ELSE status END
        WHERE id = p_tenant_id;
        IF v_charge > 0 THEN
          INSERT INTO tenant_ledger (
            tenant_id, kind, amount_usdt, balance_after, ref_bet_id, ref_round_id, note
          )
          VALUES (p_tenant_id, 'loss_fee', -v_charge, v_new_bal, v_bet, v_round, 'user loss fee');
        END IF;
      END IF;

      -- GGR fee: share of what the tenant earned on this spin.
      IF v_fee_mode = 'ggr' AND COALESCE(v_cpu, 0) > 0 AND COALESCE(v_pct, 0) > 0 THEN
        v_net := p_amount - p_payout;
        IF v_net > 0 THEN
          v_fee := round((v_net::numeric / v_cpu) * (v_pct / 100.0), 8);
          v_charge := LEAST(v_fee, GREATEST(v_bal, 0));
          v_new_bal := GREATEST(v_bal - v_charge, 0);
          UPDATE tenants
          SET usdt_balance = v_new_bal,
              status = CASE WHEN v_charge < v_fee THEN 'suspended' ELSE status END
          WHERE id = p_tenant_id;
          IF v_charge > 0 THEN
            INSERT INTO tenant_ledger (
              tenant_id, kind, amount_usdt, balance_after, ref_bet_id, ref_round_id, note
            )
            VALUES (
              p_tenant_id, 'ggr_fee', -v_charge, v_new_bal, NULL, v_round,
              'slot GGR ' || v_net || ' coins × ' || v_pct || '% @ ' || v_cpu || ' coins/USD'
            );
          END IF;
        END IF;
      END IF;
    END IF;
  END IF;

  round_id := v_round;
  bet_id := v_bet;
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.record_slot_spin(uuid, uuid, uuid, bigint, bigint, text, text)
  FROM PUBLIC, anon, authenticated;
