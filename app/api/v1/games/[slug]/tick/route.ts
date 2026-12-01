import { query } from '@/lib/server/db';
import { extractApiKey, extractTenantSlug, resolveApiKey } from '@/lib/server/api-keys';
import { jsonError, jsonOk } from '@/lib/server/http';

export const runtime = 'nodejs';

/**
 * Kick the round engine once (betting→spinning→finished).
 * Used when pg_cron is lagging so the client can unblock spins after countdown 0.
 */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ slug: string }> },
) {
  try {
    const { slug } = await ctx.params;
    if (!slug) return jsonError('Missing slug', 400);

    const tenantSlug = extractTenantSlug(req);
    const apiKey = extractApiKey(req);
    if (apiKey) {
      const auth = await resolveApiKey(apiKey, tenantSlug);
      if (!auth) return jsonError('Invalid or missing API key', 401);
    }

    const { rows } = await query<{ advanced: number }>(
      `SELECT public.tick_game_rounds_locked() AS advanced`,
    );
    const advanced = Number(rows[0]?.advanced) || 0;

    return jsonOk({ slug, advanced, server_now: new Date().toISOString() });
  } catch (e) {
    console.error('[api/v1/games/tick]', e);
    return jsonError('Tick failed', 500);
  }
}
