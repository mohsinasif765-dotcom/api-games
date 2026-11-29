import { fetchBalanceRank } from '@/lib/server/balance-rank';
import { jsonError, jsonOk, requirePlayerAuth } from '@/lib/server/http';

export const runtime = 'nodejs';

export async function GET(
  req: Request,
  _ctx: { params: Promise<{ slug: string }> },
) {
  try {
    const authResult = await requirePlayerAuth(req);
    if (!authResult.ok) return authResult.response;

    const url = new URL(req.url);
    const limit = Number(url.searchParams.get('limit') || 6);

    const rows = await fetchBalanceRank({
      auth: authResult.auth,
      limit,
    });

    return jsonOk({ rows });
  } catch (e) {
    console.error('[api/v1/games/balance-rank]', e);
    return jsonError('Failed to load balance ranking', 500);
  }
}
