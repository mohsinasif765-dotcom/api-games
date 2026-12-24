'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import styles from './speed.module.css';
import {
  CHIPS,
  CHIP_SIZE,
  CHIP_Y,
  GROUPS,
  LAND_MS,
  LATE_ART,
  MULT,
  ODDS_ART,
  RESULT_HOLD_MS,
  SLUG,
  SPIN_MS,
  START_MS,
  TEAMS,
  TEAM_ART,
  UI_ART,
  cellOf,
  fmt,
  isTeam,
  payoutFor,
  short,
  type GroupId,
  type OptionId,
  type TeamId,
} from './config';
import { SpeedRacingSplash } from './SpeedRacingSplash';
import { RankingPopup, ResultPopup, SettingsPopup, type RoundResult, type SettingsTab } from './SpeedRacingPopups';
import { setHidden, setVolumes, sfx } from './sfx';
import { bootstrapPlayerSession } from '@/lib/bootstrapPlayerSession';
import { ClockSync } from '@/lib/clockSync';
import {
  fetchGameRound,
  fetchMe,
  fetchRecentResults,
  fetchRoundRank,
  fetchRoundTotals,
  placeGameBet,
} from '@/lib/game-api-client';
import { getGameSocket, joinGameRoom, leaveGameRoom, type GameLiveSnapshot } from '@/lib/gameGateway';
import { preloadImages } from '@/lib/preloadImages';

const PREFS = 'speed_racing.prefs';
type Prefs = { sound: number; music: number; chip: number };
const DEFAULT_PREFS: Prefs = { sound: 80, music: 50, chip: 0 };
function loadPrefs(): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS) || '{}') as Partial<Prefs>;
    const n = (v: unknown, d: number, max: number) =>
      typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(max, Math.round(v))) : d;
    return {
      sound: n(p.sound, DEFAULT_PREFS.sound, 100),
      music: n(p.music, DEFAULT_PREFS.music, 100),
      chip: n(p.chip, DEFAULT_PREFS.chip, CHIPS.length - 1),
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

type RoundRow = {
  id: string;
  number: number | null;
  status: string;
  betting_ends_at: string | null;
  spinning_ends_at: string | null;
  round_ends_at: string | null;
  winner_result: string | null;
};
function toRound(raw: Record<string, unknown> | null | undefined): RoundRow | null {
  if (!raw || !raw.id) return null;
  return {
    id: String(raw.id),
    number: raw.round_number == null ? null : Number(raw.round_number),
    status: String(raw.status ?? ''),
    betting_ends_at: (raw.betting_ends_at as string) ?? null,
    spinning_ends_at: (raw.spinning_ends_at as string) ?? null,
    round_ends_at: (raw.round_ends_at as string) ?? null,
    winner_result: (raw.winner_result as string) ?? null,
  };
}

/**
 * loading · betting · closed (clock ran out, the race has not started) ·
 * start (banner) · race (selection light) · settle (winner shown).
 */
type Phase = 'loading' | 'betting' | 'closed' | 'start' | 'race' | 'settle';
type Stakes = Partial<Record<OptionId, number>>;
/** tb: the target's band shift (0.5 = board, 1 = bet bar); chips start in the bet bar. */
type FlyChip = { id: number; img: string; fx: number; fy: number; tx: number; ty: number; tb: number };

/** Centre of each bet target, design px (flying chips aim here). */
const TARGET_CENTRE: Record<OptionId, { x: number; y: number }> = {
  ...(Object.fromEntries(TEAMS.map((t) => [t.id, { x: t.x + 75, y: t.y + 74 }])) as Record<TeamId, { x: number; y: number }>),
  all_big: { x: 326 + 122, y: 1068 + 70 },
  all_small: { x: 587 + 122, y: 1068 + 70 },
};

function roundLabel(r: { number: number | null; id: string }) {
  return r.number != null ? `Round ${r.number}` : `Round ${r.id.slice(0, 4).toUpperCase()}`;
}
const sumStakes = (s: Stakes) => Object.values(s).reduce((a, b) => a + (b || 0), 0);

let flyId = 0;

export default function SpeedRacingPage() {
  const [splash, setSplash] = useState(true);
  const [progress, setProgress] = useState(5);
  const [apiKey, setApiKey] = useState<string | null>(null);
  const [balance, setBalance] = useState(0);
  const [me, setMe] = useState<{ name: string; avatar: string | null }>({ name: 'Player', avatar: null });
  const [round, setRound] = useState<RoundRow | null>(null);
  const [phase, setPhase] = useState<Phase>('loading');
  const [left, setLeft] = useState(0);
  const [chipIdx, setChipIdx] = useState(0);
  const [stakes, setStakes] = useState<{ roundId: string | null; s: Stakes }>({ roundId: null, s: {} });
  const [totals, setTotals] = useState<{ roundId: string | null; total: number; options: Record<string, number> }>({
    roundId: null,
    total: 0,
    options: {},
  });
  const [auto, setAuto] = useState(false);
  const [strip, setStrip] = useState<TeamId[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [result, setResult] = useState<RoundResult | null>(null);
  const [resultLeft, setResultLeft] = useState(0);
  const [settingsTab, setSettingsTab] = useState<SettingsTab | null>(null);
  const [rankingOpen, setRankingOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [ping, setPing] = useState<number | null>(null);
  const [fly, setFly] = useState<FlyChip[]>([]);
  const [winPop, setWinPop] = useState<{ id: string; amount: number } | null>(null);
  const [sound, setSound] = useState(DEFAULT_PREFS.sound);
  const [music, setMusic] = useState(DEFAULT_PREFS.music);
  const [raceDelay, setRaceDelay] = useState(0);

  const clock = useRef(new ClockSync());
  const roundRef = useRef<RoundRow | null>(null);
  const phaseRef = useRef<Phase>('loading');
  const stakesRef = useRef(stakes);
  const balanceRef = useRef(0);
  const autoRef = useRef(false);
  const chipRef = useRef(0);
  const apiKeyRef = useRef<string | null>(null);
  const pending = useRef(0);
  const lastStakes = useRef<Stakes>({});
  const settledFor = useRef<string | null>(null);
  const resultFor = useRef<string | null>(null);
  const repeatedFor = useRef<string | null>(null);
  const toastTimer = useRef<number | null>(null);
  const resultTimer = useRef<number | null>(null);
  const totalsFor = useRef<string | null>(null);

  useEffect(() => {
    stakesRef.current = stakes;
  }, [stakes]);

  const showToast = useCallback((msg: string, ms = 2400) => {
    setToast(msg);
    if (toastTimer.current != null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), ms);
  }, []);
  const setShownBalance = useCallback((n: number) => {
    balanceRef.current = n;
    setBalance(n);
  }, []);
  const savePrefs = useCallback((p: Partial<Prefs>) => {
    try {
      localStorage.setItem(PREFS, JSON.stringify({ ...loadPrefs(), ...p }));
    } catch {
      /* private mode: this visit only */
    }
  }, []);
  const refreshBalance = useCallback(async () => {
    const r = await fetchMe();
    if (r.ok) setShownBalance(r.data.player.coins);
  }, [setShownBalance]);

  // ─── round updates (socket, poll, boot) ─────────────────────────
  const applyRound = useCallback((next: RoundRow | null) => {
    if (!next) return;
    const prev = roundRef.current;
    if (prev && prev.id !== next.id && prev.number != null && next.number != null && next.number < prev.number) return;
    if (prev && prev.id === next.id) {
      const rank = (r: RoundRow) => (r.status === 'betting' ? 0 : r.status === 'finished' ? 2 : 1);
      if (rank(next) < rank(prev)) return;
      if (rank(next) === rank(prev) && !next.winner_result && prev.winner_result) return;
    }
    roundRef.current = next;
    setRound(next);
  }, []);

  // ─── boot ───────────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    const p = loadPrefs();
    /* eslint-disable react-hooks/set-state-in-effect -- one-time read of saved prefs on mount */
    setSound(p.sound);
    setMusic(p.music);
    setChipIdx(p.chip);
    /* eslint-enable react-hooks/set-state-in-effect */
    chipRef.current = p.chip;
    setVolumes(p.sound, p.music);
    const creep = window.setInterval(() => setProgress((x) => Math.min(90, x + 5)), 160);
    const minShow = new Promise((r) => window.setTimeout(r, 1200));
    (async () => {
      const [s] = await Promise.all([
        bootstrapPlayerSession(SLUG),
        preloadImages(UI_ART).catch(() => {}),
        minShow,
      ]);
      if (cancelled) return;
      apiKeyRef.current = s.apiKey;
      setApiKey(s.apiKey);
      setMe({ name: s.username?.trim() || 'Player', avatar: s.avatarUrl ?? null });
      setShownBalance(s.balance);
      if (s.serverNow && s.serverNowSentAt && s.serverNowReceivedAt) {
        clock.current.sample(s.serverNowSentAt, s.serverNowReceivedAt, s.serverNow);
        setPing(Math.max(1, Math.round(s.serverNowReceivedAt - s.serverNowSentAt)));
      }
      applyRound(toRound(s.round));
      if (!s.apiKey) showToast('Open the game from the app to play', 4000);
      window.clearInterval(creep);
      setProgress(100);
      window.setTimeout(() => setSplash(false), 300);
      void preloadImages(LATE_ART).catch(() => {});
    })();
    const onVis = () => setHidden(document.hidden);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelled = true;
      window.clearInterval(creep);
      document.removeEventListener('visibilitychange', onVis);
      sfx.engineOff();
    };
  }, [applyRound, setShownBalance, showToast]);

  // Socket + HTTP poll (the poll also measures the ping).
  useEffect(() => {
    if (!apiKey) return;
    const socket = getGameSocket();
    const onConnect = async () => {
      await joinGameRoom(socket, SLUG);
    };
    const onSnap = (snap: GameLiveSnapshot) => {
      if (snap.slug && snap.slug !== SLUG) return;
      clock.current.samplePush(snap.server_now as string | undefined);
      applyRound(toRound((snap.round ?? null) as Record<string, unknown> | null));
    };
    socket.on('connect', onConnect);
    socket.on('game:snapshot', onSnap);
    socket.on('game:event', onSnap);
    if (socket.connected) void onConnect();
    let stopped = false;
    let timer: number | null = null;
    const poll = async () => {
      const sentAt = Date.now();
      const res = await fetchGameRound(SLUG, 5000);
      if (stopped) return;
      if (res.ok) {
        const now = Date.now();
        clock.current.sample(sentAt, now, res.data.server_now);
        setPing(now - sentAt);
        applyRound(toRound(res.data.round as Record<string, unknown> | null));
      } else {
        setPing(null);
      }
      timer = window.setTimeout(poll, socket.connected ? 3000 : 1500);
    };
    timer = window.setTimeout(poll, 1000);
    return () => {
      stopped = true;
      if (timer != null) window.clearTimeout(timer);
      socket.off('connect', onConnect);
      socket.off('game:snapshot', onSnap);
      socket.off('game:event', onSnap);
      leaveGameRoom(socket, SLUG);
    };
  }, [apiKey, applyRound]);

  // ─── phase clock (server time) ──────────────────────────────────
  useEffect(() => {
    const id = window.setInterval(() => {
      const r = roundRef.current;
      const now = clock.current.serverNow();
      let ph: Phase = 'loading';
      let l = 0;
      let raceEl = 0;
      if (r) {
        if (r.status === 'betting') {
          const end = Date.parse(r.betting_ends_at ?? '');
          l = Number.isFinite(end) ? Math.max(0, Math.ceil((end - now) / 1000)) : 0;
          ph = l > 0 ? 'betting' : 'closed';
        } else if (!isTeam(r.winner_result)) {
          ph = 'closed';
        } else if (r.status === 'finished') {
          ph = 'settle';
        } else {
          const end = Date.parse(r.spinning_ends_at ?? r.round_ends_at ?? '');
          const el = Number.isFinite(end) ? now - (end - SPIN_MS) : LAND_MS;
          ph = el < START_MS ? 'start' : el < LAND_MS ? 'race' : 'settle';
          raceEl = el - START_MS;
        }
      }
      if (ph !== phaseRef.current) {
        if (ph === 'race') setRaceDelay(Math.max(0, raceEl));
        phaseRef.current = ph;
        setPhase(ph);
      }
      setLeft(l);
    }, 100);
    return () => window.clearInterval(id);
  }, []);

  const roundId = round?.id ?? null;
  const winner = isTeam(round?.winner_result) ? (round!.winner_result as TeamId) : null;

  // ─── race: the car is the spinner; the engine follows it ───────
  useEffect(() => {
    if (phase !== 'race') return;
    const r = roundRef.current;
    const end = Date.parse(r?.spinning_ends_at ?? r?.round_ends_at ?? '');
    if (!Number.isFinite(end)) return;
    const raceStart = end - SPIN_MS + START_MS;
    const T = LAND_MS - START_MS;
    let raf = 0;
    const frame = () => {
      const x = (clock.current.serverNow() - raceStart) / T;
      if (x >= 1) {
        sfx.engineOff();
        return;
      }
      // Revs up as the car rolls in, cruises, full throttle as it leaves.
      const speed = x < 0.1 ? 0.3 + x * 5 : x > 0.86 ? 1 : 0.74 + 0.07 * Math.sin(x * 46);
      sfx.engine(Math.min(1, speed));
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      sfx.engineOff();
    };
  }, [phase]);

  // Banner whoosh.
  useEffect(() => {
    if (phase === 'start') sfx.start();
  }, [phase]);

  // ─── settlement (once per round) ────────────────────────────────
  useEffect(() => {
    if (phase !== 'settle' || !winner || !roundId) return;
    if (settledFor.current === roundId) return;
    settledFor.current = roundId;
    setStrip((s) => [winner, ...s].slice(0, 20));
    sfx.land();
    const mine = stakesRef.current.roundId === roundId ? stakesRef.current.s : {};
    const win = payoutFor(mine, winner);
    if (win > 0) {
      // Paid when the round ends; show it now, re-sync next round.
      setShownBalance(balanceRef.current + win);
      setWinPop({ id: roundId, amount: win });
      window.setTimeout(() => sfx.win(win / Math.max(1, sumStakes(mine))), 350);
      window.setTimeout(() => setWinPop((w) => (w?.id === roundId ? null : w)), 2600);
    }
  }, [phase, winner, roundId, setShownBalance]);

  // ─── new round: result popup for the last one, history, balance ─
  const prevRound = useRef<RoundRow | null>(null);
  useEffect(() => {
    if (!round) return;
    const prev = prevRound.current;
    prevRound.current = round;
    if (!prev || prev.id === round.id) return;
    // My bets of the round that just ended (for Auto Repeat and the popup).
    const mine = stakesRef.current.roundId === prev.id ? stakesRef.current.s : {};
    if (sumStakes(mine) > 0) lastStakes.current = mine;
    const w = isTeam(prev.winner_result) ? (prev.winner_result as TeamId) : null;
    if (w && settledFor.current === prev.id && resultFor.current !== prev.id) {
      resultFor.current = prev.id;
      const res: RoundResult = {
        roundId: prev.id,
        label: roundLabel(prev),
        winner: w,
        myBet: sumStakes(mine),
        myWin: payoutFor(mine, w),
        top: null,
      };
      setResult(res);
      setResultLeft(Math.ceil(RESULT_HOLD_MS / 1000));
      const t0 = Date.now();
      if (resultTimer.current != null) window.clearInterval(resultTimer.current);
      resultTimer.current = window.setInterval(() => {
        const l = Math.ceil((RESULT_HOLD_MS - (Date.now() - t0)) / 1000);
        if (l <= 0) {
          if (resultTimer.current != null) window.clearInterval(resultTimer.current);
          resultTimer.current = null;
          setResult((r) => (r?.roundId === prev.id ? null : r));
        } else setResultLeft(l);
      }, 250);
      // Settled by now (the next round opens after settlement).
      window.setTimeout(() => {
        void fetchRoundRank(SLUG, prev.id, 3).then((rr) => {
          const rows = rr.ok ? rr.data.rows : [];
          const top = rows.map((x) => ({
            name: x.username,
            avatar: x.avatarUrl,
            win: x.win != null && x.win > 0 ? x.win : x.amount,
          }));
          setResult((r) => (r?.roundId === prev.id ? { ...r, top } : r));
          if (top[0]) setNotice(`${top[0].name} won ${fmt(top[0].win)}`);
        });
      }, 500);
    }
    // Server history now includes the finished round; balance is settled.
    void fetchRecentResults(SLUG, 20).then((rr) => {
      if (!rr.ok || !Array.isArray(rr.data.results)) return;
      setStrip(rr.data.results.filter(isTeam).slice(0, 20));
    });
    window.setTimeout(() => void refreshBalance(), 1200);
  }, [round, refreshBalance]);

  // First history load.
  useEffect(() => {
    if (!apiKey) return;
    void fetchRecentResults(SLUG, 20).then((rr) => {
      if (rr.ok && Array.isArray(rr.data.results)) {
        setStrip((s) => (s.length ? s : rr.data.results.filter(isTeam).slice(0, 20)));
      }
    });
  }, [apiKey]);

  // ─── live totals (everyone's stakes + my own after a reload) ────
  const loadTotals = useCallback(async (rid: string) => {
    const r = await fetchRoundTotals(SLUG, rid);
    if (!r.ok || roundRef.current?.id !== rid) return;
    totalsFor.current = rid;
    setTotals({ roundId: rid, total: r.data.total, options: r.data.options });
    const cur = stakesRef.current;
    if (pending.current === 0 && (cur.roundId !== rid || sumStakes(cur.s) === 0) && Object.keys(r.data.mine).length) {
      const s: Stakes = {};
      for (const [k, v] of Object.entries(r.data.mine)) if (k in MULT) s[k as OptionId] = v;
      const next = { roundId: rid, s };
      stakesRef.current = next;
      setStakes(next);
    }
  }, []);
  useEffect(() => {
    if (!apiKey || !roundId) return;
    if (phase !== 'betting' && phase !== 'closed' && phase !== 'start') {
      // Opened mid-race: one read, so the counters and my own bets show.
      if (totalsFor.current !== roundId) void loadTotals(roundId);
      return;
    }
    void loadTotals(roundId);
    const id = window.setInterval(() => void loadTotals(roundId), 1500);
    return () => window.clearInterval(id);
  }, [apiKey, roundId, phase, loadTotals]);

  // ─── betting ────────────────────────────────────────────────────
  const placeBet = useCallback(
    async (opt: OptionId, amount: number, opts: { auto?: boolean } = {}): Promise<boolean> => {
      const r = roundRef.current;
      if (!r || phaseRef.current !== 'betting') {
        if (!opts.auto) {
          sfx.refuse();
          showToast(phaseRef.current === 'betting' ? 'Wait for the next round' : 'Betting is closed — next round soon');
        }
        return false;
      }
      if (!apiKeyRef.current) {
        showToast('Open the game from the app to play');
        return false;
      }
      if (amount > balanceRef.current) {
        sfx.refuse();
        showToast('Not enough coins');
        if (!opts.auto) void import('@/lib/flutter-bridge').then(({ openWallet }) => openWallet());
        return false;
      }
      const rid = r.id;
      const add = (delta: number) => {
        const cur = stakesRef.current.roundId === rid ? stakesRef.current.s : {};
        const nextAmt = Math.max(0, (cur[opt] ?? 0) + delta);
        const s = { ...cur, [opt]: nextAmt };
        if (!nextAmt) delete s[opt];
        const next = { roundId: rid, s };
        stakesRef.current = next;
        setStakes(next);
      };
      pending.current += 1;
      add(amount);
      setShownBalance(balanceRef.current - amount);
      if (!opts.auto) {
        sfx.chip();
        const chip = CHIPS.find((c) => c.v === amount) ?? CHIPS[chipRef.current];
        const to = TARGET_CENTRE[opt];
        const f: FlyChip = {
          id: ++flyId,
          img: chip.img,
          fx: chip.x + CHIP_SIZE / 2,
          fy: CHIP_Y + CHIP_SIZE / 2,
          tx: to.x,
          ty: to.y,
          tb: isTeam(opt) ? 0.5 : 1,
        };
        setFly((l) => [...l.slice(-12), f]);
        window.setTimeout(() => setFly((l) => l.filter((c) => c.id !== f.id)), 520);
      }
      const res = await placeGameBet({ slug: SLUG, roundId: rid, option: opt, amount });
      pending.current -= 1;
      if (!res.ok) {
        add(-amount);
        setShownBalance(balanceRef.current + amount);
        if (!opts.auto) sfx.refuse();
        showToast(res.error || 'Bet refused');
        if (res.status === 402) void import('@/lib/flutter-bridge').then(({ openWallet }) => openWallet());
        return false;
      }
      // Server balance minus bets still in flight.
      if (pending.current === 0) setShownBalance(res.data.balance);
      if (roundRef.current?.id === rid) void loadTotals(rid);
      return true;
    },
    [loadTotals, setShownBalance, showToast],
  );

  const onTarget = useCallback(
    (opt: OptionId) => {
      sfx.unlock();
      void placeBet(opt, CHIPS[chipRef.current].v);
    },
    [placeBet],
  );

  // Auto Repeat: last round's bets again at the start of each round.
  useEffect(() => {
    if (!auto || phase !== 'betting' || !roundId || repeatedFor.current === roundId) return;
    const cur = stakesRef.current;
    if (cur.roundId === roundId && sumStakes(cur.s) > 0) return;
    const bets = Object.entries(lastStakes.current).filter(([, v]) => (v ?? 0) > 0) as Array<[OptionId, number]>;
    if (bets.length === 0) return;
    repeatedFor.current = roundId;
    const need = bets.reduce((s, [, v]) => s + v, 0);
    if (need > balanceRef.current) {
      autoRef.current = false;
      setAuto(false);
      showToast('Not enough coins — Auto Repeat stopped');
      return;
    }
    void (async () => {
      for (const [opt, amount] of bets) {
        if (!autoRef.current || roundRef.current?.id !== roundId) return;
        const ok = await placeBet(opt, amount, { auto: true });
        if (!ok) {
          autoRef.current = false;
          setAuto(false);
          return;
        }
      }
    })();
  }, [auto, phase, roundId, placeBet, showToast]);

  const toggleAuto = useCallback(() => {
    sfx.unlock();
    sfx.select();
    const next = !autoRef.current;
    if (next && sumStakes(lastStakes.current) === 0 && sumStakes(stakesRef.current.s) === 0) {
      showToast('Place a bet first — Auto Repeat repeats your last round');
      return;
    }
    if (next && sumStakes(lastStakes.current) === 0) lastStakes.current = stakesRef.current.s;
    autoRef.current = next;
    setAuto(next);
    if (next) {
      // Bets already placed this round count as this round's repeat.
      const rid = roundRef.current?.id ?? null;
      if (rid && stakesRef.current.roundId === rid && sumStakes(stakesRef.current.s) > 0) repeatedFor.current = rid;
    }
    showToast(next ? 'Auto Repeat on' : 'Auto Repeat off', 1400);
  }, [showToast]);

  const pickChip = useCallback(
    (i: number) => {
      sfx.unlock();
      sfx.select();
      chipRef.current = i;
      setChipIdx(i);
      savePrefs({ chip: i });
    },
    [savePrefs],
  );

  const onSound = useCallback(
    (v: number) => {
      setSound(v);
      setVolumes(v, music);
      savePrefs({ sound: v });
    },
    [music, savePrefs],
  );
  const onMusic = useCallback(
    (v: number) => {
      setMusic(v);
      setVolumes(sound, v);
      savePrefs({ music: v });
    },
    [sound, savePrefs],
  );

  // ─── derived view ───────────────────────────────────────────────
  const mine: Stakes = stakes.roundId === roundId ? stakes.s : {};
  const myTotal = sumStakes(mine);
  const tot = totals.roundId === roundId ? totals : { total: 0, options: {} as Record<string, number> };
  const allOf = (opt: OptionId) => Math.max(tot.options[opt] ?? 0, mine[opt] ?? 0);
  const allTotal = Math.max(tot.total, myTotal);
  const showWin = phase === 'settle' && !!winner;
  const racing = phase === 'race';
  const plate =
    phase === 'betting'
      ? null
      : phase === 'closed'
        ? 'Stop betting'
        : phase === 'settle'
          ? 'Settlement'
          : phase === 'loading'
            ? 'Connecting…'
            : 'Racing…';
  const canBet = phase === 'betting' && !!apiKey;
  const cell = showWin && winner ? cellOf(winner) : null;

  return (
    <div className={styles.root} onPointerDown={() => sfx.unlock()}>
      <div className={styles.frame}>
        {/* ─── top bar ─── */}
        <div className={`${styles.band} ${styles.bandTop}`}>
          <div className={styles.title} />
          <span className={styles.roundNo}>{round ? roundLabel(round) : ''}</span>
          <button
            type="button"
            className={`${styles.iconBtn} ${styles.btnBack}`}
            aria-label="Exit"
            onClick={() => void import('@/lib/flutter-bridge').then(({ closeGame }) => closeGame())}
          />
          <button
            type="button"
            className={`${styles.iconBtn} ${styles.btnRanking}`}
            aria-label="Ranking"
            onClick={() => setRankingOpen(true)}
          />
          <button
            type="button"
            className={`${styles.iconBtn} ${styles.btnRecord}`}
            aria-label="My bets"
            onClick={() => setSettingsTab('invest')}
          />
          <button
            type="button"
            className={`${styles.iconBtn} ${styles.btnHelp}`}
            aria-label="Help"
            onClick={() => setSettingsTab('rules')}
          />
          <div className={`${styles.total} ${styles.totalMine}`}>
            <span>Mine</span>
            <b>
              <i className={styles.bean} />
              {short(myTotal)}
            </b>
          </div>
          <div className={`${styles.total} ${styles.totalAll}`}>
            <span>All User</span>
            <b>
              <i className={styles.bean} />
              {short(allTotal)}
            </b>
          </div>
          <div className={styles.notice}>
            <span key={notice ?? ''}>{notice ?? 'Pick a chip and back your team!'}</span>
          </div>
          <div className={styles.history}>
            <span className={styles.historyLabel}>Result:</span>
            <div className={styles.historyList}>
              {strip.slice(0, 13).map((t, i) => (
                <i key={`${i}-${t}`} className={styles.historyItem} style={{ backgroundImage: `url(${TEAM_ART(t)})` }}>
                  {i === 0 && <b className={styles.newTag} />}
                </i>
              ))}
            </div>
          </div>
        </div>

        {/* ─── board ─── */}
        <div className={`${styles.band} ${styles.bandMid}`}>
          <div className={styles.track} />
          {cell && (
            <span key={`cell-${roundId}`} className={styles.cellClip}>
              <i
                className={`${styles.cell} ${cell.low ? styles.cellLow : ''}`}
                style={{ left: `calc(${cell.x} * var(--u))`, top: `calc(${cell.y} * var(--u))` }}
              />
            </span>
          )}
          <i className={styles.labelBig} />
          <i className={styles.labelSmall} />
          {!racing && phase !== 'start' && (
            <div className={styles.plate}>
              {plate ?? (
                <>
                  Betting: <b>{left}s</b>
                </>
              )}
            </div>
          )}
          {TEAMS.map((t) => (
            <span key={t.id} className={styles.counter} style={{ left: `calc(${t.cx} * var(--u))`, top: `calc(${t.cy} * var(--u))` }}>
              <i className={styles.people} />
              {short(allOf(t.id))}
            </span>
          ))}
          {TEAMS.map((t) => {
            const won = showWin && winner === t.id;
            return (
              <button
                key={t.id}
                type="button"
                className={`${styles.badge} ${won ? styles.badgeWon : ''}`}
                style={{ left: `calc(${t.x} * var(--u))`, top: `calc(${t.y} * var(--u))` } as CSSProperties}
                aria-label={`${t.name} ×${t.mult}`}
                aria-disabled={!canBet}
                onClick={() => onTarget(t.id)}
              >
                <span className={styles.mineTag}>Mine:{short(mine[t.id] ?? 0)}</span>
                <span className={styles.emblem}>
                  <i style={{ backgroundImage: `url(${TEAM_ART(t.id)})` }} />
                </span>
                <i className={styles.odds} style={{ backgroundImage: `url(${ODDS_ART(t.mult, won)})` }} />
              </button>
            );
          })}

          {/* race overlay */}
          {racing && (
            <div key={roundId ?? 'race'} className={styles.race} style={{ '--race-delay': `-${raceDelay}ms` } as CSSProperties}>
              <i className={styles.speedLines} />
              <i className={styles.streaks}>
                <b />
                <b />
                <b />
                <b />
                <b />
                <b />
              </i>
              <div className={styles.raceCar}>
                <i className={styles.underglow} />
                <i className={`${styles.trail} ${styles.trailRear}`} />
                <i className={`${styles.trail} ${styles.trailFront}`} />
                <i className={styles.carBody} />
                <i className={`${styles.wheel} ${styles.wheelRear}`}>
                  <b />
                </i>
                <i className={`${styles.wheel} ${styles.wheelFront}`}>
                  <b />
                </i>
              </div>
            </div>
          )}
          {phase === 'start' && (
            <div key={`start-${roundId}`} className={styles.startBanner}>
              <i className={styles.startBase} />
              <i className={styles.startCar} />
              <i className={styles.startText} />
            </div>
          )}
        </div>

        {/* ─── bet bar ─── */}
        <div className={`${styles.band} ${styles.bandBot}`}>
          <span className={styles.wifi}>
            <i />
            {ping != null ? `${ping}ms` : '—'}
          </span>
          {CHIPS.map((c, i) => (
            <button
              key={c.v}
              type="button"
              className={`${styles.chip} ${i === chipIdx ? styles.chipOn : ''}`}
              style={{ left: `calc(${c.x} * var(--u))`, backgroundImage: `url(${c.img})` }}
              aria-label={`Chip ${c.label}`}
              aria-pressed={i === chipIdx}
              onClick={() => pickChip(i)}
            />
          ))}
          <button
            type="button"
            className={`${styles.auto} ${auto ? styles.autoOn : ''}`}
            aria-label="Auto Repeat"
            aria-pressed={auto}
            onClick={toggleAuto}
          >
            {auto && (
              <>
                <b>Stop</b>
                <small>Auto Repeat</small>
              </>
            )}
          </button>
          <div className={styles.profile}>
            <span className={styles.avatar}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={me.avatar || '/speed-racing/avatar.webp'} alt="" draggable={false} />
            </span>
            <span className={styles.name}>{me.name}</span>
            <span className={styles.balance}>
              <i className={styles.bean} />
              {balance < 1e7 ? fmt(balance) : short(balance)}
            </span>
            {winPop && (
              <b key={winPop.id} className={styles.winPop}>
                +{fmt(winPop.amount)}
              </b>
            )}
          </div>
          {GROUPS.map((g) => {
            const won = showWin && !!winner && g.covers.includes(winner);
            return (
              <button
                key={g.id}
                type="button"
                className={`${styles.group} ${g.id === 'all_big' ? styles.groupBig : styles.groupSmall} ${won ? styles.groupWon : ''}`}
                style={{ left: `calc(${g.x} * var(--u))` }}
                aria-label={`${g.name} ×${g.mult}`}
                aria-disabled={!canBet}
                onClick={() => onTarget(g.id as GroupId)}
              >
                <span className={styles.groupMine}>Mine:{short(mine[g.id] ?? 0)}</span>
                <span className={styles.groupCount}>
                  <i className={styles.people} />
                  {short(allOf(g.id))}
                </span>
              </button>
            );
          })}
        </div>

        {fly.map((f) => (
          <i
            key={f.id}
            className={styles.flyChip}
            style={
              {
                backgroundImage: `url(${f.img})`,
                '--fx': f.fx,
                '--fy': f.fy,
                '--tx': f.tx,
                '--ty': f.ty,
                '--tb': f.tb,
              } as CSSProperties
            }
          />
        ))}

        {/* ─── popups ─── */}
        {result && <ResultPopup result={result} left={resultLeft} onClose={() => setResult(null)} />}
        {rankingOpen && <RankingPopup me={me} onClose={() => setRankingOpen(false)} />}
        {settingsTab && (
          <SettingsPopup
            tab={settingsTab}
            onTab={setSettingsTab}
            onClose={() => setSettingsTab(null)}
            sound={sound}
            music={music}
            onSound={onSound}
            onMusic={onMusic}
          />
        )}
        {toast && <div className={styles.toast}>{toast}</div>}
      </div>
      <SpeedRacingSplash progress={progress} visible={splash} />
    </div>
  );
}
