#!/usr/bin/env node
/**
 * Durable queue for merchant debits whose outcome we must reconcile.
 *
 * A bet debits the merchant wallet before the bet row is written. Two cases
 * used to lose the stake silently:
 *   - the debit call timed out / hit a 5xx: the merchant may have applied it,
 *     but no bet was stored and nothing was refunded            → status 'check'
 *   - the debit succeeded, then the DB transaction failed (betting closed,
 *     limits, pool error): the inline refund ignored its own failure → 'refund'
 *
 * The gateway worker re-sends 'check' debits with the SAME request_id (the
 * merchant contract is idempotent on request_id, so this never double-debits)
 * and refunds with request_id `rev:<debit request id>` until 'done'.
 *
 *   node scripts/apply-merchant-reversals.mjs          # dry run
 *   node scripts/apply-merchant-reversals.mjs --write  # apply
 */
import fs from 'node:fs';
import pg from 'pg';

const WRITE = process.argv.includes('--write');

const url = fs
  .readFileSync('.env.local', 'utf8')
  .match(/DATABASE_URL=(.+)/)[1]
  .trim();
const client = new pg.Client({
  connectionString: url,
  ssl: { rejectUnauthorized: false },
});
await client.connect();

try {
  await client.query('BEGIN');
  await client.query("SET LOCAL lock_timeout = '20s'");

  await client.query(`
    CREATE TABLE IF NOT EXISTS public.merchant_reversals (
      id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      tenant_id        uuid NOT NULL REFERENCES public.tenants(id),
      player_id        uuid NOT NULL REFERENCES public.players(id),
      external_id      text NOT NULL,
      amount           bigint NOT NULL CHECK (amount > 0),
      debit_request_id text NOT NULL UNIQUE,
      debit_reason     text NOT NULL,
      status           text NOT NULL
                       CHECK (status IN ('check', 'refund', 'done', 'not_debited', 'failed')),
      attempts         int NOT NULL DEFAULT 0,
      next_at          timestamptz NOT NULL DEFAULT now(),
      last_error       text,
      created_at       timestamptz NOT NULL DEFAULT now(),
      updated_at       timestamptz NOT NULL DEFAULT now()
    )`);
  await client.query(`
    CREATE INDEX IF NOT EXISTS merchant_reversals_due_idx
      ON public.merchant_reversals (next_at)
      WHERE status IN ('check', 'refund')`);

  // Server-only table: the browser anon key must never see it.
  await client.query('ALTER TABLE public.merchant_reversals ENABLE ROW LEVEL SECURITY');
  await client.query('REVOKE ALL ON public.merchant_reversals FROM anon, authenticated, PUBLIC');

  const grants = await client.query(
    `SELECT grantee, privilege_type FROM information_schema.role_table_grants
      WHERE table_schema = 'public' AND table_name = 'merchant_reversals'
        AND grantee IN ('anon', 'authenticated', 'PUBLIC')`,
  );
  console.log('anon/authenticated grants (expect none):', grants.rows);

  await client.query(WRITE ? 'COMMIT' : 'ROLLBACK');
  console.log(WRITE ? '✔ applied' : '(dry run — rolled back; pass --write to apply)');
} catch (e) {
  await client.query('ROLLBACK').catch(() => {});
  console.error('✖ rolled back:', e.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
