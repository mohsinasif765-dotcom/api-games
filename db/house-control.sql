-- House control (platform-level RTP band) + per-round exposure limit (2026-11-22).
-- Apply with: node scripts/apply-settlement-v2.mjs  (all files, one transaction).
--
-- Per tenant, opt-in (house_control):
--   * tracks the tenant's recent RTP across all games (exponentially decayed
--     over the last ~2,000 rounds that had bets: house_window_*);
--   * above house_rtp_cap  → house_steer_pct% of rounds pick, among outcomes
--     drawn from the normal odds, the one that returns the MOST to players
--     without the tenant losing the round (gentle: players keep winning often);
--   * below house_rtp_floor → house_steer_pct% of rounds pick, from the normal
--     odds, an outcome that pays players back (keeps players from being drained);
--   * otherwise, and until house_min_window_stake of bets exists → plain odds.
-- max_option_exposure caps what one option can pay in one round (gateway
-- rejects bets beyond it), bounding the tenant's worst round.
--
-- NOTE: outcomes depend on the round's bets while control is active. Use only
-- where that is permitted for the tenant's coins (e.g. non-redeemable coins)
-- and disclosed in the operator's terms.

ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS house_control boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS house_rtp_cap numeric NOT NULL DEFAULT 95,
  ADD COLUMN IF NOT EXISTS house_rtp_floor numeric NOT NULL DEFAULT 90,
  ADD COLUMN IF NOT EXISTS house_min_window_stake numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS house_window_stake numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS house_window_payout numeric NOT NULL DEFAULT 0,
  -- % of rounds steered while outside the band (lower = gentler, slower).
  ADD COLUMN IF NOT EXISTS house_steer_pct numeric NOT NULL DEFAULT 70,
  -- Max payout (coins) one option may owe in one round (NULL = unlimited).
  ADD COLUMN IF NOT EXISTS max_option_exposure bigint;

ALTER TABLE public.tenants DROP CONSTRAINT IF EXISTS tenants_house_band_check;
ALTER TABLE public.tenants ADD CONSTRAINT tenants_house_band_check CHECK (
  house_rtp_floor > 0 AND house_rtp_cap <= 100 AND house_rtp_floor < house_rtp_cap
  AND (max_option_exposure IS NULL OR max_option_exposure > 0)
  AND house_steer_pct >= 0 AND house_steer_pct <= 100
);

-- Play Daira: RTP band 96–98% since 2026-12-16 (85–90 from 2026-11-29, 90–95 before),
-- steer 50% of rounds outside the band,
-- max $500 owed per option per round.
-- (house_min_window_stake / window seeding: scripts/seed-house-window.mjs)
UPDATE public.tenants
SET house_control = true,
    house_rtp_cap = 98,
    house_rtp_floor = 96,
    house_steer_pct = 50,
    max_option_exposure = 12250000
WHERE slug = 'play-daira';
