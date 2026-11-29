-- Teen Patti payout 3× → 2.85× on every config (2026-11-29).
-- Apply AFTER the H5 build showing ×2.85 is live:
--   psql "$DATABASE_URL" -1 -f db/teen-patti-rtp.sql   (one transaction)
--
-- Teen Patti has three equally likely parties (andar / bahar / tie). At 3×
-- each, every bet returns 1/3 × 3 = 100% — the tenant earns nothing and no
-- odds weighting can lower it (all multipliers equal). 2.85× = 95% RTP.
-- Settlement reads meta.options at settle time, so this takes effect from
-- the next settled round; lib/teen-patti-phaser/config.ts must match.

UPDATE public.game_configs gc
SET meta = jsonb_set(
  gc.meta,
  '{options}',
  (
    SELECT jsonb_agg(jsonb_set(o, '{multiplier}', '2.85'::jsonb) ORDER BY ord)
    FROM jsonb_array_elements(gc.meta->'options') WITH ORDINALITY AS t(o, ord)
  )
)
WHERE gc.slug = 'teen_patti'
  AND jsonb_typeof(gc.meta->'options') = 'array';
