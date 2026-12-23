-- Crash games (meta.kind = 'crash', e.g. rocket_rush) — 2026-12-18.
-- Apply with: node scripts/apply-crash-game.mjs (one transaction, tick lock held).
--
-- Round flow (one chain per tenant config, rows in game_rounds):
--   betting   betting_ends_at = launch time. Bets as usual (option 'rocket').
--   spinning  flying. winner_result NULL, spinning_ends_at NULL: nothing in
--             game_rounds reveals the crash point (browsers can read that table).
--             multiplier(t) = floor(exp(growth × seconds since launch) × 100) / 100
--   spinning  crashed. winner_result = crash point ('2.35'),
--             spinning_ends_at = crash time + pause.
--   finished  settled; next round opened.
--
-- The crash point is drawn at launch from a fixed distribution,
-- P(crash ≥ m) = rtp / m, independent of the round's bets. Every cash-out
-- target therefore returns `rtp` percent on average. House control does NOT
-- steer crash games.
--
-- Cash-out: crash_cashout() pays a player's open bets at the DB clock's
-- current multiplier while it is below the crash point (paid immediately).
-- Auto cash-out targets (game_bets.auto_cashout) at or below the crash point
-- are paid at settlement, or earlier when the client calls cash-out.
--
-- Jackpot (meta.jackpot, e.g. the 'crash' game): settlement calls
-- crash_jackpot_settle() from db/crash-jackpot.sql after the bets are settled.
-- The pool contribution counts as paid out for the RTP window and the GGR fee.

ALTER TABLE public.game_bets
  ADD COLUMN IF NOT EXISTS auto_cashout numeric(10, 2),
  ADD COLUMN IF NOT EXISTS cashout_mult numeric(10, 2),
  ADD COLUMN IF NOT EXISTS cashed_at timestamptz;

-- Secret per-round outcome. Never exposed to browser roles.
CREATE TABLE IF NOT EXISTS public.crash_rounds (
  round_id uuid PRIMARY KEY REFERENCES public.game_rounds (id) ON DELETE CASCADE,
  crash_point numeric(10, 2) NOT NULL CHECK (crash_point >= 1),
  launch_at timestamptz NOT NULL,
  crash_at timestamptz NOT NULL,
  growth numeric NOT NULL CHECK (growth > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.crash_rounds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crash_rounds FROM PUBLIC, anon, authenticated;

-- Uniform u in [0, 1) from the CSPRNG → crash point with P(c ≥ m) = rtp/m.
CREATE OR REPLACE FUNCTION public.crash_draw_point(p_rtp numeric, p_max numeric)
RETURNS numeric
LANGUAGE plpgsql
VOLATILE
AS $$
DECLARE
  u numeric;
  v numeric;
BEGIN
  u := (('x' || encode(extensions.gen_random_bytes(7), 'hex'))::bit(56)::bigint)::numeric
       / 72057594037927936::numeric; -- 2^56
  v := floor((LEAST(GREATEST(p_rtp, 1), 99) / 100.0) / (1 - u) * 100) / 100;
  RETURN LEAST(GREATEST(v, 1.00), GREATEST(p_max, 1.01));
END;
$$;

CREATE OR REPLACE FUNCTION public.crash_multiplier_at(
  p_launch timestamptz,
  p_at timestamptz,
  p_growth numeric
)
RETURNS numeric
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT GREATEST(
    1.00,
    floor(exp(p_growth * GREATEST(EXTRACT(EPOCH FROM (p_at - p_launch)), 0)) * 100) / 100
  );
$$;

-- Cash out every open bet of one player in a flying round. Returns the
-- multiplier paid (the bet's auto target if that was already passed).
CREATE OR REPLACE FUNCTION public.crash_cashout(p_round uuid, p_player uuid)
RETURNS TABLE (multiplier numeric, payout bigint, bets integer)
LANGUAGE plpgsql
AS $$
DECLARE
  r RECORD;
  b RECORD;
  v_now timestamptz := clock_timestamp();
  v_m numeric;
  v_mult numeric;
  v_pay bigint;
  v_total bigint := 0;
  v_n integer := 0;
  v_paid_mult numeric := 0;
  v_merchant boolean;
BEGIN
  SELECT gr.status, gr.winner_result, gr.tenant_id,
         cr.launch_at, cr.crash_at, cr.crash_point, cr.growth
    INTO r
  FROM game_rounds gr
  JOIN crash_rounds cr ON cr.round_id = gr.id
  WHERE gr.id = p_round
  FOR UPDATE OF gr;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CRASH_NOT_FLYING';
  END IF;
  IF r.status <> 'spinning' OR r.winner_result IS NOT NULL OR v_now >= r.crash_at THEN
    RAISE EXCEPTION 'CRASH_ALREADY';
  END IF;

  v_m := LEAST(public.crash_multiplier_at(r.launch_at, v_now, r.growth), r.crash_point);

  SELECT t.wallet_mode = 'merchant_callback' INTO v_merchant
  FROM tenants t WHERE t.id = r.tenant_id;

  FOR b IN
    SELECT * FROM game_bets
    WHERE round_id = p_round AND player_id = p_player AND cashout_mult IS NULL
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

  IF v_n = 0 THEN
    RAISE EXCEPTION 'CRASH_NO_BETS';
  END IF;

  UPDATE players SET coins = coins + v_total WHERE id = p_player;

  RETURN QUERY SELECT v_paid_mult, v_total, v_n;
END;
$$;

CREATE OR REPLACE FUNCTION public.tick_crash_rounds()
RETURNS integer
LANGUAGE plpgsql
AS $$
DECLARE
  cfg RECORD;
  rnd RECORD;
  bet RECORD;
  advanced int := 0;
  bet_secs int;
  v_pause numeric;
  v_rtp numeric;
  v_max numeric;
  v_growth numeric;
  v_point numeric;
  v_merchant boolean;
  payout bigint;
  v_fee_tenant uuid;
  v_rate numeric(24, 12);
  v_bal numeric(24, 8);
  v_fee numeric(24, 8);
  v_charge numeric(24, 8);
  v_new_bal numeric(24, 8);
  v_fee_mode text;
  v_cpu numeric;
  v_pct numeric;
  v_net bigint;
  v_rstake numeric;
  v_rpay numeric;
  v_jp_in bigint;
BEGIN
  -- 1) Open a betting round for each active crash config that has none.
  FOR cfg IN
    SELECT gc.id AS game_id, gc.tenant_id, gc.meta
    FROM game_configs gc
    WHERE gc.status = 'active'
      AND gc.meta->>'kind' = 'crash'
      AND gc.tenant_id IS NOT NULL
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM game_rounds gr
      WHERE gr.game_id = cfg.game_id AND gr.status <> 'finished'
    ) THEN
      bet_secs := COALESCE((cfg.meta->>'betting_seconds')::int, 8);
      INSERT INTO game_rounds (game_id, tenant_id, status, betting_ends_at, pot)
      VALUES (cfg.game_id, cfg.tenant_id, 'betting', now() + make_interval(secs => bet_secs), 0);
      advanced := advanced + 1;
    END IF;
  END LOOP;

  -- 2) Launch: betting closed → draw the crash point (secret), start flying.
  FOR rnd IN
    SELECT gr.id, gr.betting_ends_at, gc.meta,
           COALESCE(NULLIF((gc.meta->>'rtp')::numeric, 0), t.rtp_target, 96::numeric) AS rtp
    FROM game_rounds gr
    JOIN game_configs gc ON gc.id = gr.game_id
    LEFT JOIN tenants t ON t.id = COALESCE(gc.tenant_id, gr.tenant_id)
    WHERE gr.status = 'betting'
      AND gc.meta->>'kind' = 'crash'
      AND gr.betting_ends_at IS NOT NULL
      AND gr.betting_ends_at <= now()
    FOR UPDATE OF gr SKIP LOCKED
  LOOP
    v_max := COALESCE(NULLIF((rnd.meta->>'max_multiplier')::numeric, 0), 100);
    v_growth := COALESCE(NULLIF((rnd.meta->>'growth')::numeric, 0), 0.12);
    v_point := public.crash_draw_point(rnd.rtp, v_max);

    INSERT INTO crash_rounds (round_id, crash_point, launch_at, crash_at, growth)
    VALUES (
      rnd.id,
      v_point,
      rnd.betting_ends_at,
      rnd.betting_ends_at + make_interval(secs => ln(v_point) / v_growth),
      v_growth
    )
    ON CONFLICT (round_id) DO NOTHING;

    UPDATE game_rounds
    SET status = 'spinning',
        winner_result = NULL,
        spinning_ends_at = NULL,
        round_ends_at = NULL
    WHERE id = rnd.id;
    advanced := advanced + 1;
  END LOOP;

  -- 3) Crash: reveal the point, hold the result on screen for the pause.
  FOR rnd IN
    SELECT gr.id, cr.crash_point, cr.crash_at, gc.meta
    FROM game_rounds gr
    JOIN crash_rounds cr ON cr.round_id = gr.id
    JOIN game_configs gc ON gc.id = gr.game_id
    WHERE gr.status = 'spinning'
      AND gr.winner_result IS NULL
      AND cr.crash_at <= now()
    FOR UPDATE OF gr SKIP LOCKED
  LOOP
    v_pause := COALESCE((rnd.meta->>'crash_pause_seconds')::numeric, 4);
    UPDATE game_rounds
    SET winner_result = to_char(rnd.crash_point, 'FM99990.00'),
        spinning_ends_at = GREATEST(rnd.crash_at, now()) + make_interval(secs => v_pause),
        round_ends_at = GREATEST(rnd.crash_at, now()) + make_interval(secs => v_pause)
    WHERE id = rnd.id;
    advanced := advanced + 1;
  END LOOP;

  -- 4) Settle after the pause: auto targets ≤ crash point win, the rest lose.
  FOR rnd IN
    SELECT gr.*, cr.crash_point, gc.meta, gc.tenant_id AS cfg_tenant
    FROM game_rounds gr
    JOIN crash_rounds cr ON cr.round_id = gr.id
    JOIN game_configs gc ON gc.id = gr.game_id
    WHERE gr.status = 'spinning'
      AND gr.winner_result IS NOT NULL
      AND gr.spinning_ends_at IS NOT NULL
      AND gr.spinning_ends_at <= now()
    FOR UPDATE OF gr SKIP LOCKED
  LOOP
    v_fee_tenant := COALESCE(rnd.tenant_id, rnd.cfg_tenant);
    SELECT t.wallet_mode = 'merchant_callback' INTO v_merchant
    FROM tenants t WHERE t.id = v_fee_tenant;

    FOR bet IN
      SELECT * FROM game_bets
      WHERE round_id = rnd.id AND cashout_mult IS NULL
      FOR UPDATE
    LOOP
      IF bet.auto_cashout IS NOT NULL AND bet.auto_cashout <= rnd.crash_point THEN
        payout := FLOOR(bet.amount * bet.auto_cashout)::bigint;
        UPDATE game_bets
        SET is_win = true,
            cashout_mult = bet.auto_cashout,
            cashed_at = now(),
            payout_amount = payout,
            merchant_credit_status = CASE WHEN COALESCE(v_merchant, false) THEN 'pending' ELSE 'none' END
        WHERE id = bet.id;
        UPDATE players SET coins = coins + payout WHERE id = bet.player_id;
      ELSE
        UPDATE game_bets SET is_win = false, payout_amount = 0 WHERE id = bet.id;

        -- Legacy per-losing-bet fee ('ggr' tenants are billed per round below).
        IF bet.tenant_id IS NOT NULL
           AND NOT EXISTS (
             SELECT 1 FROM tenant_ledger tl
             WHERE tl.kind = 'loss_fee' AND tl.ref_bet_id = bet.id
           )
        THEN
          SELECT coin_to_usdt_rate, usdt_balance, fee_mode
            INTO v_rate, v_bal, v_fee_mode
          FROM tenants WHERE id = bet.tenant_id FOR UPDATE;

          IF FOUND AND COALESCE(v_fee_mode, 'loss') = 'loss'
             AND COALESCE(v_rate, 0) > 0 AND bet.amount > 0 THEN
            v_fee := (bet.amount::numeric) * v_rate;
            v_charge := LEAST(v_fee, GREATEST(v_bal, 0));
            v_new_bal := GREATEST(v_bal - v_charge, 0);
            UPDATE tenants
            SET usdt_balance = v_new_bal,
                status = CASE WHEN v_charge < v_fee THEN 'suspended' ELSE status END
            WHERE id = bet.tenant_id;
            IF v_charge > 0 THEN
              INSERT INTO tenant_ledger (
                tenant_id, kind, amount_usdt, balance_after, ref_bet_id, ref_round_id, note
              )
              VALUES (
                bet.tenant_id, 'loss_fee', -v_charge, v_new_bal, bet.id, rnd.id, 'user loss fee'
              );
            END IF;
          END IF;
        END IF;
      END IF;
    END LOOP;

    -- Jackpot games: add this round's pool contribution and pay the pool to
    -- anyone who took out at min_mult or more (db/crash-jackpot.sql).
    v_jp_in := 0;
    IF (rnd.meta->'jackpot'->>'pct') IS NOT NULL THEN
      SELECT j.contributed INTO v_jp_in
      FROM public.crash_jackpot_settle(
        rnd.id,
        rnd.game_id,
        v_fee_tenant,
        (rnd.meta->'jackpot'->>'pct')::numeric,
        COALESCE(NULLIF((rnd.meta->'jackpot'->>'min_mult')::numeric, 0), 10),
        COALESCE(v_merchant, false)
      ) j;
      v_jp_in := COALESCE(v_jp_in, 0);
    END IF;

    -- Tenant's recent RTP window (same as option games). The jackpot
    -- contribution is owed to players, so it counts as paid out.
    IF v_fee_tenant IS NOT NULL THEN
      SELECT COALESCE(SUM(amount), 0), COALESCE(SUM(payout_amount), 0) + v_jp_in
        INTO v_rstake, v_rpay
      FROM game_bets WHERE round_id = rnd.id;
      IF v_rstake > 0 THEN
        UPDATE tenants
        SET house_window_stake = house_window_stake * 0.9995 + v_rstake,
            house_window_payout = house_window_payout * 0.9995 + v_rpay
        WHERE id = v_fee_tenant;
      END IF;
    END IF;

    -- GGR fee: share of what the tenant earned on this round.
    IF v_fee_tenant IS NOT NULL THEN
      SELECT fee_mode, coins_per_usd, ggr_fee_pct, usdt_balance
        INTO v_fee_mode, v_cpu, v_pct, v_bal
      FROM tenants WHERE id = v_fee_tenant FOR UPDATE;

      IF FOUND AND v_fee_mode = 'ggr'
         AND COALESCE(v_cpu, 0) > 0 AND COALESCE(v_pct, 0) > 0
         AND NOT EXISTS (
           SELECT 1 FROM tenant_ledger tl
           WHERE tl.kind = 'ggr_fee' AND tl.ref_round_id = rnd.id
         )
      THEN
        SELECT COALESCE(SUM(amount), 0) - COALESCE(SUM(payout_amount), 0) - v_jp_in
          INTO v_net
        FROM game_bets WHERE round_id = rnd.id;

        IF v_net > 0 THEN
          v_fee := round((v_net::numeric / v_cpu) * (v_pct / 100.0), 8);
          v_charge := LEAST(v_fee, GREATEST(v_bal, 0));
          v_new_bal := GREATEST(v_bal - v_charge, 0);
          UPDATE tenants
          SET usdt_balance = v_new_bal,
              status = CASE WHEN v_charge < v_fee THEN 'suspended' ELSE status END
          WHERE id = v_fee_tenant;
          IF v_charge > 0 THEN
            INSERT INTO tenant_ledger (
              tenant_id, kind, amount_usdt, balance_after, ref_bet_id, ref_round_id, note
            )
            VALUES (
              v_fee_tenant, 'ggr_fee', -v_charge, v_new_bal, NULL, rnd.id,
              'round GGR ' || v_net || ' coins × ' || v_pct || '% @ ' || v_cpu || ' coins/USD'
            );
          END IF;
        END IF;
      END IF;
    END IF;

    UPDATE game_rounds
    SET status = 'finished',
        round_ends_at = COALESCE(round_ends_at, now())
    WHERE id = rnd.id;

    bet_secs := COALESCE((rnd.meta->>'betting_seconds')::int, 8);
    IF NOT EXISTS (
      SELECT 1 FROM game_rounds gr2
      WHERE gr2.game_id = rnd.game_id
        AND gr2.status <> 'finished'
        AND gr2.id <> rnd.id
    ) THEN
      INSERT INTO game_rounds (game_id, tenant_id, status, betting_ends_at, pot)
      VALUES (
        rnd.game_id,
        COALESCE(rnd.tenant_id, rnd.cfg_tenant),
        'betting',
        now() + make_interval(secs => bet_secs),
        0
      );
    END IF;

    advanced := advanced + 1;
  END LOOP;

  RETURN advanced;
END;
$$;

-- Server-only functions: browsers must never call these.
REVOKE ALL ON FUNCTION public.crash_draw_point(numeric, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.crash_multiplier_at(timestamptz, timestamptz, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.crash_cashout(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tick_crash_rounds() FROM PUBLIC, anon, authenticated;
