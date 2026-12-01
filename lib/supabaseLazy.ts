import type { SupabaseClient, UserResponse } from '@supabase/supabase-js';

let client: Promise<SupabaseClient> | null = null;

/**
 * Supabase client, loaded on first use.
 *
 * Game shells authenticate through the API gateway (API key); Supabase is
 * only the legacy/WebView-token path. Importing it lazily keeps ~60 KB (gzip)
 * of supabase-js off the cold-start critical path.
 */
export function getSupabase(): Promise<SupabaseClient> {
  client ??= import('./supabase').then((m) => m.supabase);
  return client;
}

/**
 * Supabase auth can hang on a dead network and freeze every splash.
 * Lives here (types only) so importing it never pulls in supabase-js.
 */
export function getAuthUser(
  client: { auth: { getUser: () => Promise<UserResponse> } },
  timeoutMs = 2500,
): Promise<UserResponse> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const fallback = { data: { user: null }, error: null } as unknown as UserResponse;
  return Promise.race([
    client.auth.getUser().finally(() => clearTimeout(timer)),
    new Promise<UserResponse>((resolve) => {
      timer = setTimeout(() => resolve(fallback), timeoutMs);
    }),
  ]);
}
