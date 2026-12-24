export type GameApiError = {
  ok: false;
  error: string;
  status: number;
  code?: string;
};

export type MeResponse = {
  player: {
    id: string;
    username: string | null;
    avatar_url: string | null;
    external_id: string | null;
    coins: number;
  };
  tenant: {
    id: string;
    slug: string;
    name: string;
    wallet_mode?: 'local' | 'merchant_callback';
  };
  scopes: string[];
};

function apiBase() {
  // Production default = Zuvo Express gateway. Override locally with NEXT_PUBLIC_GAME_API_BASE=/api/v1
  return (
    process.env.NEXT_PUBLIC_GAME_API_BASE ||
    'https://games.app.zuvodev.com/api/v1'
  ).replace(/\/$/, '');
}

export function getApiKeyFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  return new URLSearchParams(window.location.search).get('apiKey')?.trim() || null;
}

export function getSsTokenFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  return (
    new URLSearchParams(window.location.search).get('sstoken')?.trim() || null
  );
}

export function storeSsToken(sstoken: string) {
  if (typeof window === 'undefined') return;
  window.sessionStorage.setItem('game_sstoken', sstoken);
}

export function getStoredSsToken(): string | null {
  if (typeof window === 'undefined') return null;
  return (
    getSsTokenFromUrl() ||
    window.sessionStorage.getItem('game_sstoken') ||
    null
  );
}

export function getTenantFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  return new URLSearchParams(window.location.search).get('tenant')?.trim() || null;
}

export function getStoredApiKey(): string | null {
  if (typeof window === 'undefined') return null;
  return (
    getApiKeyFromUrl() ||
    window.sessionStorage.getItem('game_api_key') ||
    window.localStorage.getItem('game_api_key')
  );
}

export function storeApiKey(apiKey: string) {
  if (typeof window === 'undefined') return;
  window.sessionStorage.setItem('game_api_key', apiKey);
}

type RequestOpts = {
  method?: string;
  body?: unknown;
  apiKey?: string | null;
  tenant?: string | null;
  /** Abort after this many ms (default 8s). Weak WebView networks can hang forever otherwise. */
  timeoutMs?: number;
};

const DEFAULT_TIMEOUT_MS = 8000;

export async function gameApiFetch<T>(
  path: string,
  opts: RequestOpts = {},
): Promise<{ ok: true; data: T } | GameApiError> {
  const apiKey = opts.apiKey ?? getStoredApiKey();
  const tenant = opts.tenant ?? getTenantFromUrl();
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (apiKey) headers['X-Api-Key'] = apiKey;
  if (tenant) headers['X-Tenant-Id'] = tenant;

  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  );

  let res: Response;
  let json: { ok?: boolean; data?: T; error?: string; code?: string } | null =
    null;
  try {
    res = await fetch(
      `${apiBase()}${path.startsWith('/') ? path : `/${path}`}`,
      {
        method: opts.method || (opts.body !== undefined ? 'POST' : 'GET'),
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        cache: 'no-store',
        signal: controller.signal,
      },
    );
    try {
      json = await res.json();
    } catch {
      json = null;
    }
  } catch (e) {
    // Network failure / timeout: report as an API error instead of throwing,
    // so callers (splash boot, polling) never get stuck on a rejected promise.
    const aborted = (e as { name?: string })?.name === 'AbortError';
    return {
      ok: false,
      error: aborted ? 'Request timed out' : 'Network error',
      status: 0,
      code: aborted ? 'TIMEOUT' : 'NETWORK',
    };
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok || !json?.ok) {
    return {
      ok: false,
      error: json?.error || `Request failed (${res.status})`,
      status: res.status,
      code: json?.code,
    };
  }

  return { ok: true, data: json.data as T };
}

export async function fetchMe(apiKey?: string | null) {
  return gameApiFetch<MeResponse>('/me', { apiKey });
}

export type BootResponse = MeResponse & {
  game: {
    id: string;
    slug: string;
    name: string | null;
    status: string;
    meta: unknown;
  };
  game_id: string;
  round: Record<string, unknown> | null;
  /** Past winners of this tenant's chain, newest first (older gateways omit it). */
  recent_results?: string[];
  server_now: string;
};

/** Single splash bootstrap (auth + me + config + round). */
export async function fetchBoot(slug: string, apiKey?: string | null) {
  return gameApiFetch<BootResponse>(
    `/boot?slug=${encodeURIComponent(slug)}`,
    { apiKey },
  );
}

export async function fetchGameConfig(slug: string) {
  return gameApiFetch<{
    id: string;
    slug: string;
    name: string | null;
    status: string;
    meta: unknown;
  }>(`/games/${encodeURIComponent(slug)}/config`);
}

export async function fetchGameRound(slug: string, timeoutMs?: number) {
  return gameApiFetch<{
    game_id: string;
    slug: string;
    round: Record<string, unknown> | null;
    server_now: string;
  }>(`/games/${encodeURIComponent(slug)}/round`, { timeoutMs });
}

/** Tenant's last finished round winners, newest first (result strip). */
export async function fetchRecentResults(slug: string, limit?: number) {
  return gameApiFetch<{ results: string[] }>(
    `/games/${encodeURIComponent(slug)}/results${limit ? `?limit=${limit}` : ''}`,
    { timeoutMs: 6000 },
  );
}

export async function placeGameBet(params: {
  slug: string;
  option: string;
  amount: number;
  roundId?: string;
  /** Crash games: automatic cash out at this multiplier. */
  autoCashout?: number | null;
}) {
  return gameApiFetch<{
    bet_id: string;
    round_id: string;
    option: string;
    amount: number;
    balance: number;
    created_at: string;
  }>(`/games/${encodeURIComponent(params.slug)}/bets`, {
    method: 'POST',
    body: {
      option: params.option,
      amount: params.amount,
      round_id: params.roundId,
      ...(params.autoCashout ? { auto_cashout: params.autoCashout } : {}),
    },
    // Money write: give slow networks room so we don't roll back a bet the
    // server actually accepted.
    timeoutMs: 15000,
  });
}

/** Crash games: cash out all open bets in the flying round. */
export async function crashCashOut(slug: string, roundId: string, option?: string) {
  return gameApiFetch<{
    round_id: string;
    multiplier: number;
    payout: number;
    bets: number;
    balance: number;
  }>(`/games/${encodeURIComponent(slug)}/cashout`, {
    method: 'POST',
    body: { round_id: roundId, ...(option ? { option } : {}) },
    timeoutMs: 8000,
  });
}

export type GameHistoryRow = {
  roundId: string;
  roundNumber: number | null;
  playedAt: string;
  /** cashoutMult: crash games, the multiplier that bet took out at. */
  bets: Array<{ option: string; amount: number; cashoutMult?: number }>;
  winnerId: string | null;
  resultAmount: number;
  /** Crash jackpot share won in this round (already in resultAmount). */
  jackpot?: number;
};

export async function fetchGameHistory(slug: string, limit = 40) {
  return gameApiFetch<{ rows: GameHistoryRow[] }>(
    `/games/${encodeURIComponent(slug)}/history?limit=${limit}`,
  );
}

export type TodayStats = {
  /** Total payouts on winning bets today. */
  win: number;
  /** Total stake today (settled rounds). */
  bet: number;
  /** Sum of per-bet profit on winning bets (losses ignored). */
  net_win: number;
  since: string;
};

/** Player's settled totals for today in one game (local midnight → now). */
export async function fetchTodayStats(slug: string) {
  const since = new Date();
  since.setHours(0, 0, 0, 0);
  return gameApiFetch<TodayStats>(
    `/games/${encodeURIComponent(slug)}/today?since=${encodeURIComponent(since.toISOString())}`,
  );
}

/** Player's settled totals in one game since local midnight, or since the local 1st of this month. */
export async function fetchPeriodStats(slug: string, period: 'day' | 'month') {
  const since = new Date();
  since.setHours(0, 0, 0, 0);
  if (period === 'month') since.setDate(1);
  return gameApiFetch<TodayStats>(
    `/games/${encodeURIComponent(slug)}/today?since=${encodeURIComponent(since.toISOString())}${
      period === 'month' ? '&period=month' : ''
    }`,
  );
}

export type RevenueRankRow = {
  rank: number;
  playerId: string;
  username: string;
  avatarUrl: string | null;
  revenue: number;
};

export async function fetchRevenueRank(slug: string, limit = 20) {
  return gameApiFetch<{ rows: RevenueRankRow[] }>(
    `/games/${encodeURIComponent(slug)}/revenue-rank?limit=${limit}`,
  );
}

/** Top winners today or this week, plus the caller's own place (rank null: no wins yet). */
export async function fetchRevenueBoard(slug: string, period: 'day' | 'week', limit = 7) {
  return gameApiFetch<{ rows: RevenueRankRow[]; me?: { rank: number | null; revenue: number } }>(
    `/games/${encodeURIComponent(slug)}/revenue-rank?limit=${limit}&period=${period}&me=1`,
  );
}

export type RoundRankRow = {
  rank: number;
  playerId: string;
  username: string;
  avatarUrl: string | null;
  amount: number;
  bet?: number;
  win?: number | null;
};

export async function fetchRoundRank(slug: string, roundId: string, limit = 3) {
  return gameApiFetch<{ rows: RoundRankRow[] }>(
    `/games/${encodeURIComponent(slug)}/round-rank?roundId=${encodeURIComponent(roundId)}&limit=${limit}`,
  );
}

export type BalanceRankRow = {
  rank: number;
  playerId: string;
  username: string;
  avatarUrl: string | null;
  coins: number;
};

export async function fetchBalanceRank(slug: string, limit = 6) {
  return gameApiFetch<{ rows: BalanceRankRow[] }>(
    `/games/${encodeURIComponent(slug)}/balance-rank?limit=${limit}`,
  );
}

export type JackpotInfo =
  | { enabled: false }
  | {
      enabled: true;
      pool: number;
      pct: number;
      min_mult: number;
      last: { round_id: string; paid: number; winners: number; at: string } | null;
      /** This player's shares from the last 15 minutes, newest first. */
      mine: Array<{ round_id: string; amount: number; at: string }>;
      /** Latest shares of everyone (only when asked for with `winners`). */
      winners?: JackpotWinner[];
    };

export type JackpotWinner = {
  round_id: string;
  username: string;
  avatarUrl: string | null;
  stake: number;
  amount: number;
  /** Multiplier the winner took out at. */
  mult: number | null;
  at: string;
  me: boolean;
};

/** Crash games: the jackpot pool and the player's recent shares. */
export async function fetchJackpot(slug: string, opts?: { winners?: boolean }) {
  return gameApiFetch<JackpotInfo>(
    `/games/${encodeURIComponent(slug)}/jackpot${opts?.winners ? '?winners=1' : ''}`,
    { timeoutMs: 6000 },
  );
}

export type RoundBetRow = {
  username: string;
  avatarUrl: string | null;
  amount: number;
  /** Multiplier this player took out at; null while still flying or lost. */
  cashoutMult: number | null;
  payout: number;
  me: boolean;
};

/** Crash games: everyone who invested in a round (top 30) and who took out. */
/** Live stakes of a round: everyone's per option (cached ~1 s) + this player's own. */
export async function fetchRoundTotals(slug: string, roundId: string) {
  return gameApiFetch<{
    round_id: string;
    total: number;
    players: number;
    options: Record<string, number>;
    mine: Record<string, number>;
  }>(
    `/games/${encodeURIComponent(slug)}/round-totals?roundId=${encodeURIComponent(roundId)}`,
    { timeoutMs: 5000 },
  );
}

export async function fetchRoundBets(slug: string, roundId: string) {
  return gameApiFetch<{
    round_id: string;
    players: number;
    cashed: number;
    total: number;
    rows: RoundBetRow[];
  }>(
    `/games/${encodeURIComponent(slug)}/round-bets?roundId=${encodeURIComponent(roundId)}`,
    { timeoutMs: 6000 },
  );
}
