import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

type GetUserResult = Awaited<ReturnType<typeof supabase.auth.getUser>>;

/** Supabase auth can hang on a dead network and freeze every splash. */
export function getAuthUser(
  client: { auth: { getUser: () => Promise<GetUserResult> } } = supabase,
  timeoutMs = 2500,
): Promise<GetUserResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const fallback = { data: { user: null }, error: null } as GetUserResult;
  return Promise.race([
    client.auth.getUser().finally(() => {
      if (timer) clearTimeout(timer);
    }),
    new Promise<GetUserResult>((resolve) => {
      timer = setTimeout(() => resolve(fallback), timeoutMs);
    }),
  ]);
}
