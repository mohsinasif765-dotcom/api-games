#!/usr/bin/env node
/**
 * Speed Racing: shared-round car race (page app/speed-racing, slug
 * 'speed_racing'), run by the normal round engine (db/round-cron.sql).
 * Eight team badges — four big (×10 ×15 ×25 ×45) and four small (×5) — plus
 * two group bets: ALL BIG ×4.37 and ALL SMALL ×1.25.
 *
 * Group bets need the engine to know that one option covers several results,
 * so this script also brings the live round functions up to db/round-cron.sql:
 *   - new helpers draw_options() and option_wins();
 *   - decide_round_outcome() draws from draw_options(options), so a group is
 *     never drawn as a result;
 *   - round_outcome_payout() (house control) and tick_game_rounds()
 *     (settlement) pay a group bet when the result is one it covers.
 * Games without "covers" in meta.options behave exactly as before (checked
 * below for every active config).
 *
 * Odds: the draw weights each car by 1/multiplier, so every bet returns
 * about 97.2% (single cars 97.19%, ALL BIG 4.37 × 0.2225 = 97.2%, ALL SMALL
 * 1.25 × 0.7775 = 97.19%); meta.rtp 97 keeps it there.
 *
 * One transaction. Read-only checks run first; the tick lock is then held
 * only for two batched requests (the live tick pauses meanwhile, and every
 * round trip to the pooler costs ~0.2 s):
 *   1. helpers + patched round functions (each patch is checked to match the
 *      live source exactly; already-patched functions are left alone);
 *   2. upsert game_configs.speed_racing for Play Daira and Local Test;
 *   3. self-test in a savepoint that is always rolled back: full rounds
 *      through the real tick, with group bets, for both tenants.
 *
 *   node scripts/apply-speed-racing.mjs            # dry run (rolls back)
 *   node scripts/apply-speed-racing.mjs --write
 *
 * DATABASE_URL is a Supavisor transaction pooler: no session-level SET here.
 */
import fs from 'node:fs';
import pg from 'pg';

const WRITE = process.argv.includes('--write');
const SLUG = 'speed_racing';
const NAME = 'Speed Racing';
const TENANTS = [
  { id: 'c01933f1-d1a9-42a2-8ee5-30707c47e190', label: 'play-daira' },
  { id: 'bfce3fac-f473-433b-bed7-8bc19515e2ce', label: 'local-test' },
];
const BIG = ['bolt', 'diamond', 'flame', 'crown'];
const SMALL = ['flag', 'wheel', 'helmet', 'gauge'];
// Must match app/speed-racing/config.ts TEAMS / GROUPS.
const OPTIONS = [
  { id: 'bolt', multiplier: 10 },
  { id: 'diamond', multiplier: 15 },
  { id: 'flame', multiplier: 25 },
  { id: 'crown', multiplier: 45 },
  { id: 'flag', multiplier: 5 },
  { id: 'wheel', multiplier: 5 },
  { id: 'helmet', multiplier: 5 },
  { id: 'gauge', multiplier: 5 },
  { id: 'all_big', multiplier: 4.37, covers: BIG },
  { id: 'all_small', multiplier: 1.25, covers: SMALL },
];
const META = {
  rtp: 97,
  betting_seconds: 30,
  spinning_seconds: 12,
  options: OPTIONS,
  chips: [500, 1000, 10000, 50000, 200000],
  max_win_mult: 45,
};

const TICK_OLD = `        v_win := bet.bet_option = winner;
        v_mult := mult;`;
const TICK_NEW = `        -- Group options (meta.options[].covers) also win on a covered result.
        v_win := public.option_wins(rnd.meta->'options', bet.bet_option, winner);
        v_mult := CASE WHEN bet.bet_option = winner THEN mult
                       ELSE public.option_multiplier(rnd.meta->'options', bet.bet_option) END;`;
const PATCHES = {
  decide_round_outcome: {
    marker: 'draw_options(',
    edits: [['public.pick_weighted_option(p_options, p_rtp)', 'public.pick_weighted_option(public.draw_options(p_options), p_rtp)', 3]],
  },
  round_outcome_payout: {
    marker: 'option_wins(',
    edits: [['ELSE b.bet_option = p_outcome', 'ELSE public.option_wins(p_options, b.bet_option, p_outcome)', 1]],
  },
  tick_game_rounds: {
    marker: 'option_wins(',
    edits: [[TICK_OLD, TICK_NEW, 1]],
  },
};

// The helpers' SQL comes from the canonical file, so the two never drift.
const canon = fs.readFileSync('db/round-cron.sql', 'utf8');
const helperSql = ['draw_options', 'option_wins'].map((n) => {
  const m = canon.match(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${n}\\([\\s\\S]*?\\n\\$\\$;\\n`));
  if (!m) throw new Error(`helper ${n} not found in db/round-cron.sql`);
  return m[0];
});

const url = fs.readFileSync('.env.local', 'utf8').match(/DATABASE_URL=(.+)/)[1].trim();
const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await client.connect();

let ok = true;
const check = (label, cond, extra = '') => {
  console.log(`${cond ? '✔' : '✖'} ${label}${extra ? ` — ${extra}` : ''}`);
  if (!cond) ok = false;
};
const count = (s, sub) => s.split(sub).length - 1;
const lit = (s) => `'${String(s).replace(/'/g, "''")}'`;
const OPTS = lit(JSON.stringify(OPTIONS));
const METASQL = lit(JSON.stringify(META));
const CARS = [...BIG, ...SMALL];

try {
  // ─── read-only, no lock ───
  const defs = await client.query(
    `SELECT p.proname, pg_get_functiondef(p.oid) AS def FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = ANY($1::text[])`,
    [Object.keys(PATCHES)],
  );
  const patched = [];
  for (const [name, p] of Object.entries(PATCHES)) {
    const rows = defs.rows.filter((r) => r.proname === name);
    if (rows.length !== 1) throw new Error(`${name}: expected one function, found ${rows.length}`);
    let def = rows[0].def;
    if (def.includes(p.marker)) {
      console.log(`[engine] ${name}: already patched`);
      continue;
    }
    for (const [from, to, n] of p.edits) {
      const c = count(def, from);
      if (c !== n) throw new Error(`${name}: expected ${n}× patch anchor, found ${c} (live source changed?)`);
      def = def.split(from).join(to);
    }
    patched.push({ name, sql: def.trimEnd() + ';\n' });
  }
  const lim = await client.query(`SELECT id, max_bet FROM tenants WHERE id = ANY($1::uuid[])`, [TENANTS.map((t) => t.id)]);
  for (const r of lim.rows) {
    const label = TENANTS.find((t) => t.id === r.id).label;
    const max = Number(r.max_bet || 0);
    check(`[${label}] max bet allows the 200K chip`, max === 0 || max >= 200000, `max_bet ${max || 'none'}`);
  }

  await client.query('BEGIN');
  await client.query("SET LOCAL lock_timeout = '20s'");
  // New helpers: nothing live calls them yet, so no lock is needed for these
  // or for the checks that only use them.
  await client.query(helperSql.join('\n'));
  const others = await client.query(
    `SELECT slug, bool_and(public.draw_options(meta->'options') IS NOT DISTINCT FROM meta->'options') AS same
     FROM game_configs WHERE status = 'active' AND slug <> $1 GROUP BY slug ORDER BY slug`,
    [SLUG],
  );
  const changed = others.rows.filter((r) => !r.same).map((r) => r.slug);
  check(`draw unchanged for all ${others.rows.length} other games`, changed.length === 0, changed.join(', '));
  const probe = await client.query(
    `SELECT (SELECT string_agg(o->>'id', ',') FROM jsonb_array_elements(public.draw_options(${OPTS}::jsonb)) o) AS drawn,
            public.option_wins(${OPTS}::jsonb, 'crown', 'crown') a, public.option_wins(${OPTS}::jsonb, 'all_big', 'crown') b,
            public.option_wins(${OPTS}::jsonb, 'all_small', 'crown') c, public.option_wins(${OPTS}::jsonb, 'flag', 'crown') d,
            public.option_wins(${OPTS}::jsonb, 'all_small', 'gauge') e, public.option_wins(${OPTS}::jsonb, 'all_big', 'gauge') f,
            public.option_wins('[{"id":"bmw","multiplier":2}]'::jsonb, 'bmw', 'vw') g`,
  );
  const w = probe.rows[0];
  check('groups are never drawn', w.drawn === CARS.join(','), w.drawn);
  check('option_wins truth table', w.a && w.b && !w.c && !w.d && w.e && !w.f && !w.g, JSON.stringify({ ...w, drawn: undefined }));
  // Odds: 6000 natural draws (what decide_round_outcome draws), each car ∝ 1/multiplier.
  const N = 6000;
  const dist = await client.query(
    `SELECT r, count(*)::int AS n FROM (
       SELECT public.pick_weighted_option(public.draw_options(${OPTS}::jsonb), 97) AS r
       FROM generate_series(1, ${N})) x GROUP BY r`,
  );
  const inv = Object.fromEntries(OPTIONS.filter((o) => !o.covers).map((o) => [o.id, 1 / o.multiplier]));
  const sumInv = Object.values(inv).reduce((a, b) => a + b, 0);
  let worst = 0;
  let stray = 0;
  for (const r of dist.rows) {
    if (!(r.r in inv)) { stray += r.n; continue; }
    const p = inv[r.r] / sumInv;
    worst = Math.max(worst, Math.abs(r.n - N * p) / Math.sqrt(N * p * (1 - p)));
  }
  check(`${N} draws: only cars, near fair odds`, stray === 0 && worst < 4.5, `stray ${stray}, worst |z| ${worst.toFixed(2)}`);

  // ─── tick lock held from here ───
  const lockAt = Date.now();
  await client.query("SELECT pg_advisory_xact_lock(hashtext('api_games.tick_game_rounds'))");

  // 1 + 2: engine and configs in one request.
  const tenantArr = `ARRAY[${TENANTS.map((t) => lit(t.id)).join(',')}]::uuid[]`;
  const setup = await client.query(`
    ${patched.map((p) => p.sql).join('\n')}
    DO $cfg$
    DECLARE t uuid;
    BEGIN
      FOREACH t IN ARRAY ${tenantArr} LOOP
        UPDATE game_configs SET name = ${lit(NAME)}, status = 'active', meta = ${METASQL}::jsonb
         WHERE slug = ${lit(SLUG)} AND tenant_id = t;
        IF NOT FOUND THEN
          INSERT INTO game_configs (tenant_id, slug, name, status, meta)
          VALUES (t, ${lit(SLUG)}, ${lit(NAME)}, 'active', ${METASQL}::jsonb);
        END IF;
      END LOOP;
    END $cfg$;
    SELECT tenant_id, id FROM game_configs WHERE slug = ${lit(SLUG)} AND tenant_id = ANY(${tenantArr});
    SELECT p.proname, pg_get_functiondef(p.oid) AS def FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname IN (${Object.keys(PATCHES).map(lit).join(',')});
  `);
  const results = Array.isArray(setup) ? setup : [setup];
  const [cfgRows, defRows] = results.slice(-2).map((r) => r.rows);
  for (const p of patched) console.log(`[engine] ${p.name}: patched`);
  for (const [name, p] of Object.entries(PATCHES)) {
    const d = defRows.find((r) => r.proname === name)?.def ?? '';
    check(`${name} uses ${p.marker.slice(0, -1)}()`, d.includes(p.marker));
  }
  for (const t of TENANTS) {
    const row = cfgRows.find((r) => r.tenant_id === t.id);
    check(`[${t.label}] config`, !!row, row?.id ?? 'missing');
  }

  // 3: rounds through the real tick, in a savepoint that is always rolled
  // back: bets on the crown, both groups and the gauge; the crown wins, then
  // a new round where the gauge wins.
  const test = await client.query(`
    SAVEPOINT selftest;
    CREATE TEMP TABLE sr_check (ord serial, label text, ok boolean, extra text) ON COMMIT DROP;
    DO $sr$
    DECLARE
      t record; v_game uuid; v_player uuid; v_merchant boolean; v_round uuid; v_forced text;
      v_status text; v_winner text; n int;
    BEGIN
      FOR t IN SELECT * FROM (VALUES ${TENANTS.map((x) => `(${lit(x.id)}::uuid, ${lit(x.label)})`).join(', ')}) AS x(id, label) LOOP
        SELECT id INTO v_game FROM game_configs WHERE slug = ${lit(SLUG)} AND tenant_id = t.id;
        SELECT p.id, tn.wallet_mode = 'merchant_callback' INTO v_player, v_merchant
          FROM players p JOIN tenants tn ON tn.id = p.tenant_id
         WHERE p.tenant_id = t.id ORDER BY p.created_at LIMIT 1;
        IF v_player IS NULL THEN
          INSERT INTO sr_check (label, ok, extra) VALUES ('[' || t.label || '] no player to test with', true, 'skipped');
          CONTINUE;
        END IF;
        FOREACH v_forced IN ARRAY ARRAY['crown', 'gauge'] LOOP
          INSERT INTO game_rounds (game_id, tenant_id, status, betting_ends_at, pot)
          VALUES (v_game, t.id, 'betting', now() - interval '1 second', 4000) RETURNING id INTO v_round;
          INSERT INTO game_bets (tenant_id, round_id, player_id, bet_option, amount)
          SELECT t.id, v_round, v_player, o, 1000 FROM unnest(ARRAY['crown', 'all_big', 'all_small', 'gauge']) o;
          INSERT INTO sr_check (label, ok, extra)
          SELECT '[' || t.label || '] house-control payout counts group bets', a = 49370 AND g = 6250 AND f = 1250,
                 format('crown %s, gauge %s, flag %s', a, g, f)
            FROM (SELECT public.round_outcome_payout(v_round, ${OPTS}::jsonb, 'crown', false) a,
                         public.round_outcome_payout(v_round, ${OPTS}::jsonb, 'gauge', false) g,
                         public.round_outcome_payout(v_round, ${OPTS}::jsonb, 'flag', false) f) q;
          PERFORM public.tick_game_rounds();
          SELECT status, winner_result INTO v_status, v_winner FROM game_rounds WHERE id = v_round;
          INSERT INTO sr_check (label, ok, extra)
          VALUES ('[' || t.label || '] round drew a car', v_status = 'spinning' AND v_winner = ANY(ARRAY[${CARS.map(lit).join(',')}]),
                  v_status || ' ' || COALESCE(v_winner, 'null'));
          UPDATE game_rounds SET winner_result = v_forced, spinning_ends_at = now() - interval '1 second',
                 round_ends_at = now() - interval '1 second' WHERE id = v_round;
          PERFORM public.tick_game_rounds();
          INSERT INTO sr_check (label, ok, extra)
          SELECT '[' || t.label || '] ' || v_forced || ' wins → settled',
                 count(*) = 4 AND bool_and(
                   r.status = 'finished'
                   AND b.payout_amount = (CASE v_forced
                     WHEN 'crown' THEN CASE b.bet_option WHEN 'crown' THEN 45000 WHEN 'all_big' THEN 4370 ELSE 0 END
                     ELSE CASE b.bet_option WHEN 'gauge' THEN 5000 WHEN 'all_small' THEN 1250 ELSE 0 END END)
                   AND b.is_win = (b.payout_amount > 0)
                   AND b.merchant_credit_status = CASE WHEN b.payout_amount > 0 AND v_merchant THEN 'pending' ELSE 'none' END),
                 string_agg(b.bet_option || '=' || b.payout_amount, ', ' ORDER BY b.bet_option)
            FROM game_bets b JOIN game_rounds r ON r.id = b.round_id WHERE b.round_id = v_round;
        END LOOP;
        SELECT count(*) INTO n FROM game_rounds WHERE game_id = v_game AND status = 'betting';
        INSERT INTO sr_check (label, ok, extra)
        VALUES ('[' || t.label || '] chain open with one betting round', n = 1, 'betting rounds ' || n);
      END LOOP;
    END $sr$;
    SELECT label, ok, extra FROM sr_check ORDER BY ord;
    ROLLBACK TO SAVEPOINT selftest;
  `);
  const testRows = (Array.isArray(test) ? test : [test]).find((r) => r.command === 'SELECT')?.rows ?? [];
  for (const r of testRows) check(r.label, r.ok, r.extra);
  check('self-test ran', testRows.length >= 2, `${testRows.length} checks`);

  if (!ok) throw new Error('self-test failed');
  await client.query(WRITE ? 'COMMIT' : 'ROLLBACK');
  console.log(`tick lock held ${((Date.now() - lockAt) / 1000).toFixed(1)} s`);
  console.log(WRITE ? '✔ applied' : '(dry run — rolled back; pass --write to apply)');
} catch (e) {
  await client.query('ROLLBACK').catch(() => {});
  console.error('✖ rolled back:', e.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
