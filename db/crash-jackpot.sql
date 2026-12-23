-- Crash jackpot — 2026-12-23. Used by the Crash game (slug 'crash').
-- Apply with: node scripts/apply-crash-jackpot.mjs (one transaction, tick lock held).
--
-- A crash config opts in with meta.jackpot = {"pct": 1, "min_mult": 10}:
--   * every settled round adds pct% of its stakes to the game's pool. This is
--     house money: players' own payouts are unchanged;
--   * if anyone in the round took out at min_mult or more (by hand or by auto
--     take), those players share the WHOLE pool in proportion to their
--     qualifying stake. Rounding remainders stay in the pool.
-- With meta.rtp 97 and pct 1 the game returns 98% overall (97 from the crash
-- curve, 1 through the jackpot).
--
-- Jackpot wins are their own rows (crash_jackpot_wins) because game_bets
-- requires amount > 0. Merchant wallets credit them like win payouts (gateway
-- request id jackpot:<id>), and pending ones count toward the balance a player
-- sees (pending_jackpot_credits).

CREATE TABLE IF NOT EXISTS public.crash_jackpots (
  game_id uuid PRIMARY KEY REFERENCES public.game_configs (id) ON DELETE CASCADE,
  tenant_id uuid REFERENCES public.tenants (id) ON DELETE CASCADE,
  pool bigint NOT NULL DEFAULT 0 CHECK (pool >= 0),
  total_in bigint NOT NULL DEFAULT 0,
  total_out bigint NOT NULL DEFAULT 0,
  last_round_id uuid,
  last_paid bigint NOT NULL DEFAULT 0,
  last_winners integer NOT NULL DEFAULT 0,
  last_paid_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.crash_jackpot_wins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  round_id uuid NOT NULL REFERENCES public.game_rounds (id) ON DELETE CASCADE,
  game_id uuid NOT NULL REFERENCES public.game_configs (id) ON DELETE CASCADE,
  tenant_id uuid REFERENCES public.tenants (id) ON DELETE CASCADE,
  player_id uuid NOT NULL REFERENCES public.players (id) ON DELETE CASCADE,
  -- The player's bets in this round that took out at min_mult or more.
  stake bigint NOT NULL CHECK (stake > 0),
  amount bigint NOT NULL CHECK (amount > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  merchant_credit_status text NOT NULL DEFAULT 'none'
    CHECK (merchant_credit_status IN ('none', 'pending', 'processing', 'done', 'failed')),
  merchant_credit_attempts integer NOT NULL DEFAULT 0,
  merchant_credit_next_at timestamptz,
  merchant_credit_error text,
  UNIQUE (round_id, player_id)
);
CREATE INDEX IF NOT EXISTS crash_jackpot_wins_pending_idx
  ON public.crash_jackpot_wins (player_id)
  WHERE merchant_credit_status IN ('pending', 'processing');
CREATE INDEX IF NOT EXISTS crash_jackpot_wins_game_idx
  ON public.crash_jackpot_wins (game_id, created_at DESC);

-- Served only through the gateway (postgres role); browsers get nothing.
ALTER TABLE public.crash_jackpots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crash_jackpot_wins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crash_jackpots FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.crash_jackpot_wins FROM PUBLIC, anon, authenticated;

-- Jackpot wins settled but not yet credited to the merchant wallet. Every
-- balance shown or mirrored for a merchant player adds these, like the
-- pending win payouts in game_bets.
CREATE OR REPLACE FUNCTION public.pending_jackpot_credits(p_player uuid)
RETURNS bigint
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE(SUM(amount), 0)::bigint
  FROM public.crash_jackpot_wins
  WHERE player_id = p_player
    AND merchant_credit_status IN ('pending', 'processing');
$$;

-- Called from tick_crash_rounds() step 4, after the round's bets are settled
-- (so auto takes have their cashout_mult). Must run inside the tick.
CREATE OR REPLACE FUNCTION public.crash_jackpot_settle(
  p_round uuid,
  p_game uuid,
  p_tenant uuid,
  p_pct numeric,
  p_min numeric,
  p_merchant boolean,
  OUT contributed bigint,
  OUT paid bigint
)
LANGUAGE plpgsql
AS $$
DECLARE
  v_stake numeric;
  v_pool bigint;
  v_q numeric;
  w RECORD;
  v_share bigint;
  v_n integer := 0;
BEGIN
  contributed := 0;
  paid := 0;

  SELECT COALESCE(SUM(amount), 0) INTO v_stake
  FROM game_bets WHERE round_id = p_round;
  contributed := FLOOR(v_stake * LEAST(GREATEST(p_pct, 0), 10) / 100)::bigint;

  INSERT INTO crash_jackpots (game_id, tenant_id)
  VALUES (p_game, p_tenant)
  ON CONFLICT (game_id) DO NOTHING;
  SELECT pool INTO v_pool FROM crash_jackpots WHERE game_id = p_game FOR UPDATE;
  v_pool := v_pool + contributed;

  SELECT COALESCE(SUM(amount), 0) INTO v_q
  FROM game_bets
  WHERE round_id = p_round AND is_win AND cashout_mult >= p_min;

  IF v_q > 0 AND v_pool > 0 THEN
    FOR w IN
      SELECT player_id, SUM(amount) AS stake
      FROM game_bets
      WHERE round_id = p_round AND is_win AND cashout_mult >= p_min
      GROUP BY player_id
    LOOP
      v_share := FLOOR(v_pool::numeric * w.stake / v_q)::bigint;
      CONTINUE WHEN v_share <= 0;
      INSERT INTO crash_jackpot_wins (
        round_id, game_id, tenant_id, player_id, stake, amount, merchant_credit_status
      )
      VALUES (
        p_round, p_game, p_tenant, w.player_id, w.stake, v_share,
        CASE WHEN p_merchant THEN 'pending' ELSE 'none' END
      )
      ON CONFLICT (round_id, player_id) DO NOTHING;
      IF FOUND THEN
        -- Local wallets: this is the balance. Merchant wallets: the mirror,
        -- re-synced from the merchant once the credit lands.
        UPDATE players SET coins = coins + v_share WHERE id = w.player_id;
        paid := paid + v_share;
        v_n := v_n + 1;
      END IF;
    END LOOP;
  END IF;

  UPDATE crash_jackpots
  SET pool = v_pool - paid,
      total_in = total_in + contributed,
      total_out = total_out + paid,
      last_round_id = CASE WHEN paid > 0 THEN p_round ELSE last_round_id END,
      last_paid = CASE WHEN paid > 0 THEN paid ELSE last_paid END,
      last_winners = CASE WHEN paid > 0 THEN v_n ELSE last_winners END,
      last_paid_at = CASE WHEN paid > 0 THEN now() ELSE last_paid_at END,
      updated_at = now()
  WHERE game_id = p_game;
END;
$$;

REVOKE ALL ON FUNCTION public.pending_jackpot_credits(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.crash_jackpot_settle(uuid, uuid, uuid, numeric, numeric, boolean)
  FROM PUBLIC, anon, authenticated;
