-- Lock down the public anon key (2026-11-29).
-- Apply with: node scripts/apply-anon-lockdown.mjs
--
-- The anon key ships in every game page's JS. It had full read/write/TRUNCATE
-- on every public table, and RLS was off everywhere. Anyone could change
-- coins and payouts, or read merchant callback keys (tenants.cb_app_key),
-- player sstokens and player API keys.
--
-- The gateway, the Next.js server and pg_cron connect as `postgres`
-- (rolbypassrls), so none of this affects them. The browser's Supabase client
-- keeps only the reads the H5 games do (legacy history, pots, avatars).

-- 1) No writes and no secrets for browser roles.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM anon, authenticated, PUBLIC;

-- 2) Read-only, game-visible data.
GRANT SELECT ON public.game_rounds, public.game_configs TO anon, authenticated;
GRANT SELECT (id, tenant_id, round_id, player_id, user_id, bet_option, amount,
              created_at, payout_amount, is_win)
  ON public.game_bets TO anon, authenticated;
GRANT SELECT (id, username, avatar_url, coins) ON public.players TO anon, authenticated;
-- tenants, tenant_ledger, player_api_keys: no browser access at all.

-- 3) RLS as a second wall: even if a future grant slips back, secret tables
--    return nothing to browser roles. Readable tables get an explicit
--    read-only policy.
ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.player_api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.players ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.game_bets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.game_rounds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.game_configs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS browser_read ON public.players;
DROP POLICY IF EXISTS browser_read ON public.game_bets;
DROP POLICY IF EXISTS browser_read ON public.game_rounds;
DROP POLICY IF EXISTS browser_read ON public.game_configs;
CREATE POLICY browser_read ON public.players FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY browser_read ON public.game_bets FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY browser_read ON public.game_rounds FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY browser_read ON public.game_configs FOR SELECT TO anon, authenticated USING (true);

-- 4) New tables/functions created by postgres no longer auto-grant to browser roles.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE EXECUTE ON FUNCTIONS FROM anon, authenticated, PUBLIC;
