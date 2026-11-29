import { Pool, type QueryResultRow } from 'pg';

declare global {
  // eslint-disable-next-line no-var
  var __gamePgPool: Pool | undefined;
}

/** Same rule as the gateway's db.ts: TLS for the public pooler, none on Zuvo's private network. */
function wantsSsl(
  connectionString: string,
): false | { rejectUnauthorized: boolean; checkServerIdentity: () => undefined } {
  const lower = connectionString.toLowerCase();
  // Internal Zuvo DB (db_<project>:5432) does not speak TLS
  if (/@db_[a-z0-9_-]+:/i.test(connectionString)) return false;
  if (lower.includes('sslmode=disable')) return false;
  // Pooler hosts may not match leaf cert SAN — skip identity check.
  return {
    rejectUnauthorized: false,
    checkServerIdentity: () => undefined,
  };
}

function createPool() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is not set');
  }
  const ssl = wantsSsl(connectionString);
  return new Pool({
    connectionString,
    ...(ssl === false ? {} : { ssl }),
    max: 10,
  });
}

export function getPool(): Pool {
  if (!global.__gamePgPool) {
    global.__gamePgPool = createPool();
  }
  return global.__gamePgPool;
}

/** Drop cached pool (e.g. after SSL config change in dev). */
export async function resetPool() {
  const existing = global.__gamePgPool;
  global.__gamePgPool = undefined;
  if (existing) {
    try {
      await existing.end();
    } catch {
      /* ignore */
    }
  }
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[],
) {
  return getPool().query<T>(text, params);
}
