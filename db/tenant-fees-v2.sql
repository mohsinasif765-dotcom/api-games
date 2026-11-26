-- Tenant fee model v2 + bet limits (2026-11-22).
-- Apply with: node scripts/apply-settlement-v2.mjs (runs this, round-cron.sql
-- and settlement-v2.sql in one transaction; all idempotent).
--
-- Why: the 'loss' fee charges coin_to_usdt_rate on the FULL stake of every
-- losing bet, while the tenant only earns GGR (stakes − payouts, ~2–5% of
-- turnover). For Play Daira (24,500 coins = 1 USD) the 0.0001 USDT/coin fee
-- was 2.45× the coin's own value and ~60× the tenant's actual earnings.
--
-- fee_mode:
--   'loss' (legacy) — coin_to_usdt_rate × stake of each losing bet
--   'ggr'           — per settled round: max(0, stakes − payouts) / coins_per_usd
--                     × ggr_fee_pct%  (a revenue share of what the tenant earns)

ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS fee_mode text NOT NULL DEFAULT 'loss',
  ADD COLUMN IF NOT EXISTS coins_per_usd numeric,
  ADD COLUMN IF NOT EXISTS ggr_fee_pct numeric,
  -- Max coins in a single bet (NULL = no limit).
  ADD COLUMN IF NOT EXISTS max_bet bigint,
  -- Max total coins one player can stake in one round (NULL = no limit).
  ADD COLUMN IF NOT EXISTS max_round_stake bigint;

ALTER TABLE public.tenants DROP CONSTRAINT IF EXISTS tenants_fee_mode_check;
ALTER TABLE public.tenants ADD CONSTRAINT tenants_fee_mode_check CHECK (
  fee_mode = 'loss'
  OR (fee_mode = 'ggr' AND coins_per_usd > 0 AND ggr_fee_pct >= 0 AND ggr_fee_pct <= 100)
);
ALTER TABLE public.tenants DROP CONSTRAINT IF EXISTS tenants_bet_limits_check;
ALTER TABLE public.tenants ADD CONSTRAINT tenants_bet_limits_check CHECK (
  (max_bet IS NULL OR max_bet > 0)
  AND (max_round_stake IS NULL OR max_round_stake > 0)
);

ALTER TABLE public.tenant_ledger DROP CONSTRAINT IF EXISTS tenant_ledger_kind_check;
ALTER TABLE public.tenant_ledger ADD CONSTRAINT tenant_ledger_kind_check
  CHECK (kind IN ('topup', 'loss_fee', 'ggr_fee', 'adjust'));

-- At most one GGR fee per round (tick re-entry safety).
CREATE UNIQUE INDEX IF NOT EXISTS tenant_ledger_ggr_fee_round_uidx
  ON public.tenant_ledger (ref_round_id)
  WHERE kind = 'ggr_fee' AND ref_round_id IS NOT NULL;

-- Play Daira: 1 USD = 24,500 coins; platform takes 10% of the tenant's GGR.
-- Bet limits: 1,000,000 coins (~$41) per bet, 5,000,000 (~$204) per player per round.
UPDATE public.tenants
SET fee_mode = 'ggr',
    coins_per_usd = 24500,
    ggr_fee_pct = 10,
    max_bet = 1000000,
    max_round_stake = 5000000
WHERE slug = 'play-daira';
