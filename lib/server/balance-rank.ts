import { query } from './db';
import type { AuthContext } from './api-keys';

export type BalanceRankRow = {
  rank: number;
  playerId: string;
  username: string;
  avatarUrl: string | null;
  coins: number;
};

/** Top players by wallet coins for this tenant. */
export async function fetchBalanceRank(params: {
  auth: AuthContext;
  limit?: number;
}): Promise<BalanceRankRow[]> {
  const limit = Math.min(Math.max(params.limit ?? 6, 1), 20);
  const { rows } = await query<{
    player_id: string;
    username: string | null;
    avatar_url: string | null;
    coins: string | number;
  }>(
    `SELECT
       p.id AS player_id,
       p.username,
       p.avatar_url,
       COALESCE(p.coins, 0) AS coins
     FROM players p
     WHERE p.tenant_id = $1
     ORDER BY p.coins DESC NULLS LAST, p.username ASC NULLS LAST
     LIMIT $2`,
    [params.auth.tenant.id, limit],
  );

  return rows.map((row, i) => ({
    rank: i + 1,
    playerId: row.player_id,
    username: row.username?.trim() || 'Player',
    avatarUrl: row.avatar_url,
    coins: Math.max(0, Math.floor(Number(row.coins) || 0)),
  }));
}
