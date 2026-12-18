'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { bootstrapPlayerSession } from '@/lib/bootstrapPlayerSession';
import { ClockSync } from '@/lib/clockSync';
import {
  fetchGameRound,
  fetchMe,
  fetchRecentResults,
  getStoredApiKey,
} from '@/lib/game-api-client';
import {
  getGameSocket,
  joinGameRoom,
  leaveGameRoom,
  type GameLiveSnapshot,
} from '@/lib/gameGateway';

export type RoundStatus = 'waiting' | 'in_flight' | 'crashed';

const SLUG = 'aviator';
const GROWTH = 0.08;
const MAX_MULT = 100;
const BETTING_MS = 8_000;
const HISTORY_MAX = 30;

type GatewayRound = {
  id: string;
  status: string;
  betting_ends_at: string | null;
  spinning_ends_at: string | null;
  winner_result: string | null;
};

export type HistoryEntry = { crash_point: number };

function toRound(raw: Record<string, unknown> | null | undefined): GatewayRound | null {
  if (!raw || !raw.id) return null;
  return {
    id: String(raw.id),
    status: String(raw.status ?? ''),
    betting_ends_at: (raw.betting_ends_at as string | null) ?? null,
    spinning_ends_at: (raw.spinning_ends_at as string | null) ?? null,
    winner_result: (raw.winner_result as string | null) ?? null,
  };
}

function snapToRound(s: GameLiveSnapshot): GatewayRound | null {
  if (!s || s.empty || !s.round_id) return null;
  return toRound({ ...s, id: s.round_id });
}

export function gatewayToRoundStatus(r: GatewayRound | null): RoundStatus {
  if (!r) return 'waiting';
  if (r.status === 'betting') return 'waiting';
  if (r.status === 'spinning' && !r.winner_result) return 'in_flight';
  return 'crashed';
}

const multAtMs = (elapsedMs: number) =>
  Math.max(
    1,
    Math.min(
      MAX_MULT,
      Math.floor(Math.exp((GROWTH * Math.max(0, elapsedMs)) / 1000) * 100) / 100,
    ),
  );

function multiplierForRound(r: GatewayRound | null, now: number): number {
  if (!r) return 1;
  const st = gatewayToRoundStatus(r);
  if (st === 'waiting') return 1;
  if (st === 'crashed') {
    const cp = Number(r.winner_result);
    return Number.isFinite(cp) ? cp : 1;
  }
  const launch = r.betting_ends_at ? Date.parse(r.betting_ends_at) : NaN;
  if (!Number.isFinite(launch)) return 1;
  return multAtMs(now - launch);
}

function historyFromNumbers(nums: number[]): HistoryEntry[] {
  return nums.filter(Number.isFinite).map((crash_point) => ({ crash_point }));
}

export function useGameEngine() {
  const [multiplier, setMultiplier] = useState(1);
  const [status, setStatus] = useState<RoundStatus>('waiting');
  const [roundId, setRoundId] = useState<string | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [waitingProgress, setWaitingProgress] = useState(0);
  const [balance, setBalance] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [splash, setSplash] = useState(true);

  const clockRef = useRef(new ClockSync());
  const roundRef = useRef<GatewayRound | null>(null);
  const crashSeenRef = useRef<string | null>(null);
  const toastTimer = useRef<number | null>(null);
  const historyTimer = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current != null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2200);
  }, []);

  const refreshBalance = useCallback(async () => {
    if (!getStoredApiKey()) return;
    const me = await fetchMe();
    if (me.ok) setBalance(me.data.player.coins);
  }, []);

  const syncHistory = useCallback((delayMs: number) => {
    if (historyTimer.current != null) window.clearTimeout(historyTimer.current);
    historyTimer.current = window.setTimeout(async () => {
      const res = await fetchRecentResults(SLUG);
      if (!res.ok || !res.data.results?.length) return;
      if (gatewayToRoundStatus(roundRef.current) === 'in_flight') return;
      const next = res.data.results.map(Number).filter(Number.isFinite).slice(0, HISTORY_MAX);
      setHistory((prev) => {
        const a = prev.map((h) => h.crash_point);
        return a.join('|') === next.join('|') ? prev : historyFromNumbers(next);
      });
    }, delayMs);
  }, []);

  const publishRound = useCallback((r: GatewayRound | null) => {
    if (!r) return;
    roundRef.current = r;
    setRoundId(r.id);
    const st = gatewayToRoundStatus(r);
    setStatus(st);
    setMultiplier(multiplierForRound(r, clockRef.current.serverNow()));
  }, []);

  const applyRound = useCallback(
    (next: GatewayRound | null) => {
      if (!next) return;
      const prev = roundRef.current;

      if (prev && prev.id !== next.id && prev.status === 'betting' && next.status !== 'betting') {
        const prevEnd = prev.betting_ends_at ? Date.parse(prev.betting_ends_at) : NaN;
        if (Number.isFinite(prevEnd) && clockRef.current.serverNow() < prevEnd - 500) return;
      }
      if (prev && prev.id === next.id) {
        const rank = (r: GatewayRound) =>
          r.status === 'betting' ? 0 : r.winner_result ? 2 : 1;
        if (rank(next) < rank(prev)) return;
      }

      if (!prev || prev.id !== next.id) {
        if (next.status === 'betting') {
          syncHistory(1500);
          void refreshBalance();
        }
      }

      if (next.winner_result && crashSeenRef.current !== next.id) {
        crashSeenRef.current = next.id;
        const point = Number(next.winner_result);
        if (Number.isFinite(point)) {
          setHistory((h) => {
            if (h.length && h[0].crash_point === point) return h;
            return [{ crash_point: point }, ...h].slice(0, HISTORY_MAX);
          });
        }
      }

      publishRound(next);
    },
    [publishRound, refreshBalance, syncHistory],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const s = await bootstrapPlayerSession(SLUG);
      if (cancelled) return;
      if (s.serverNow && s.serverNowSentAt && s.serverNowReceivedAt) {
        clockRef.current.sample(s.serverNowSentAt, s.serverNowReceivedAt, s.serverNow);
      }
      setBalance(s.balance);
      if (s.recentResults.length) {
        const nums = s.recentResults.map(Number).filter(Number.isFinite).slice(0, HISTORY_MAX);
        setHistory(historyFromNumbers([...nums].reverse()));
      }
      const r = toRound(s.round);
      if (r?.winner_result) crashSeenRef.current = r.id;
      applyRound(r);
      if (!s.apiKey) showToast('Open the game from the app to play');
      setReady(true);
      setSplash(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [applyRound, showToast]);

  useEffect(() => {
    if (!ready) return;
    const socket = getGameSocket();
    const onConnect = async () => {
      await joinGameRoom(socket, SLUG);
    };
    const onSnap = (snap: GameLiveSnapshot) => {
      if (snap.slug && snap.slug !== SLUG) return;
      clockRef.current.samplePush(snap.server_now as string | undefined);
      applyRound(snapToRound(snap));
    };
    socket.on('connect', onConnect);
    socket.on('disconnect', () => {});
    socket.on('connect_error', () => {});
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
        const got = Date.now();
        clockRef.current.sample(sentAt, got, res.data.server_now);
        applyRound(toRound(res.data.round));
      }
      const flying = gatewayToRoundStatus(roundRef.current) === 'in_flight';
      timer = window.setTimeout(
        poll,
        flying ? (socket.connected ? 1000 : 700) : socket.connected ? 3000 : 1500,
      );
    };
    timer = window.setTimeout(poll, 1200);

    return () => {
      stopped = true;
      if (timer != null) window.clearTimeout(timer);
      socket.off('connect', onConnect);
      socket.off('game:snapshot', onSnap);
      socket.off('game:event', onSnap);
      leaveGameRoom(socket, SLUG);
    };
  }, [applyRound, ready]);

  useEffect(() => {
    const tick = () => {
      const r = roundRef.current;
      if (!r) return;
      const now = clockRef.current.serverNow();
      const st = gatewayToRoundStatus(r);
      if (st === 'in_flight') {
        setMultiplier(multiplierForRound(r, now));
      } else if (st === 'crashed') {
        setMultiplier(multiplierForRound(r, now));
      } else if (st === 'waiting') {
        setMultiplier(1);
        const ends = r.betting_ends_at ? Date.parse(r.betting_ends_at) : NaN;
        if (Number.isFinite(ends)) {
          const remaining = Math.max(0, ends - now);
          setWaitingProgress(Math.min(1, Math.max(0, 1 - remaining / BETTING_MS)));
        } else {
          setWaitingProgress(0);
        }
      }
    };
    const id = window.setInterval(tick, 50);
    return () => window.clearInterval(id);
  }, []);

  return {
    multiplier,
    status,
    history,
    roundId,
    waitingProgress,
    balance,
    setBalance,
    refreshBalance,
    toast,
    setToast: showToast,
    ready,
    splash,
  };
}