import { query } from '@/lib/server/db';
import { extractApiKey, extractTenantSlug, resolveApiKey } from '@/lib/server/api-keys';
import { loadGameConfigCached } from '@/lib/server/game-config-cache';
import { loadActiveRoundCached } from '@/lib/server/round-cache';
import { jsonError, jsonOk } from '@/lib/server/http';

export const runtime = 'nodejs';

export async function GET(
  req: Request,
  ctx: { params: Promise<{ slug: string }> },
) {
  try {
    const { slug } = await ctx.params;
    const tenantSlug = extractTenantSlug(req);
    const apiKey = extractApiKey(req);
    let tenantId: string | null = null;

    if (apiKey) {
      const auth = await resolveApiKey(apiKey, tenantSlug);
      if (!auth) return jsonError('Invalid or missing API key', 401);
      tenantId = auth.tenant.id;
    } else if (tenantSlug) {
      const t = await query<{ id: string }>(
        `SELECT id FROM tenants WHERE slug = $1 AND status = 'active' LIMIT 1`,
        [tenantSlug],
      );
      tenantId = t.rows[0]?.id ?? null;
    }

    const config = await loadGameConfigCached(slug, tenantId);
    const gameId = config?.id;
    if (!gameId) return jsonError('Game not found', 404);

    const round = await loadActiveRoundCached(gameId, tenantId);
    const nowRes = await query<{ now: Date | string }>(`SELECT now() AS now`);
    const rawNow = nowRes.rows[0]?.now;
    const serverNow = rawNow ? new Date(rawNow).toISOString() : new Date().toISOString();
    let closedRound: { id: string; winner_result: string | null } | null = null;
    if (new URL(req.url).searchParams.get('closed') === '1') {
      const closed = await query<{ id: string; winner_result: string | null }>(
        `SELECT id, winner_result
         FROM game_rounds
         WHERE game_id = $1
           AND status = 'finished'
           AND winner_result IS NOT NULL
         ORDER BY created_at DESC
         LIMIT 1`,
        [gameId],
      );
      closedRound = closed.rows[0] ?? null;
    }
    return jsonOk({
      game_id: gameId,
      slug,
      round,
      closed_round: closedRound,
      server_now: serverNow,
    });
  } catch (e) {
    console.error('[api/v1/games/round]', e);
    return jsonError('Internal error', 500);
  }
}
