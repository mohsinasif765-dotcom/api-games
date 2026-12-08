import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { getAuthUser, getSupabase } from '@/lib/supabaseLazy';
import { placeBetUnified } from '@/lib/placeBet';
import { applyWebViewAccessToken } from '@/lib/webview-auth';
import {
  bootstrapPlayerSession,
  usingApiKeyAuth,
} from '@/lib/bootstrapPlayerSession';
import {
  fetchGameHistory,
  fetchGameRound,
  fetchRevenueRank,
  fetchRoundRank,
  type GameHistoryRow,
  type RevenueRankRow,
  type RoundRankRow,
  fetchTodayStats,
} from '@/lib/game-api-client';
import {
  GameLiveSnapshot,
  getAuthTokenFromUrl,
  getGameSocket,
  joinGameRoom,
  leaveGameRoom,
  snapshotToRound,
  socketClockSample,
} from '@/lib/gameGateway';
import { reportGameWin } from '@/lib/flutter-bridge';
import { ClockSync } from '@/lib/clockSync';
import { fetchUserCoins } from '@/lib/applyWinBalance';
import {
  wouldExceedOptionCap,
  betCapToast,
  parseBetRpcError,
} from '@/lib/betOptionCap';
import {
  startSmoothBoardSpin,
  type SmoothBoardSpinHandle,
} from '@/lib/smoothBoardSpin';
import {
  FOOD_ITEMS,
  GAME_NAME,
  GAME_SLUG,
  SPIN_ORDER,
  foodById,
} from './config';

export type GameRound = {
  id: string;
  status: string | null;
  winner_result?: string | null;
  winner_user_id?: string | null;
  betting_ends_at?: string | null;
  spinning_ends_at?: string | null;
  round_ends_at?: string | null;
  round_number?: number | null;
  game_id?: string | null;
  pot?: number;
  boot_amount?: number;
};

export type BetHistoryRow = GameHistoryRow;
export type { RevenueRankRow, RoundRankRow };

type Listener<T = unknown> = (payload: T) => void;

export type ControllerEvents = {
  ready: {
    userId: string | null;
    gameId: string | null;
    username: string | null;
    avatarUrl: string | null;
    balance: number;
    history: string[];
    todayProfit: number;
    round: GameRound | null;
  };
  balance: number;
  profit: number;
  bets: Record<string, number>;
  round: GameRound | null;
  countdown: number;
  socket: boolean;
  toast: string;
  muted: boolean;
  selectedChip: number;
  ping: number;
  startBetting: void;
  spinStart: { winnerId: string; roundId: string };
  spinIndex: number;
  spinComplete: {
    winnerId: string;
    winCoins: number;
    userBetOnWinner: number;
    totalBet: number;
    roundId: string;
    roundNumber: number | null;
  };
  history: string[];
  bettingCleared: void;
  loadProgress: number;
};

function phaseKey(snap: GameLiveSnapshot) {
  return [
    snap.round_id || '',
    snap.status || '',
    snap.phase_ends_at || snap.betting_ends_at || '',
    snap.winner_result || '',
    snap.winner_user_id || '',
  ].join('|');
}

/**
 * Non-React controller for the Greedy King (Greedy Lion) HTML HUD + wheel FX.
 */
export class GreedyKingController {
  private listeners = new Map<string, Set<Listener>>();

  userId: string | null = null;
  gameId: string | null = null;
  username: string | null = null;
  avatarUrl: string | null = null;
  balance = 0;
  todayProfit = 0;
  currentBets: Record<string, number> = {};
  currentRound: GameRound | null = null;
  history: string[] = [];
  betHistory: BetHistoryRow[] = [];
  selectedChip = 1000;
  isMuted = false;
  pingMs = 12;
  socketConnected = false;
  /** Joined the round room — phase changes arrive by push, polling backs off. */
  private socketJoined = false;
  private clockTimer: ReturnType<typeof setInterval> | null = null;
  isSpinning = false;

  private destroyed = false;
  private lastWinner: string | null = null;
  private spinningForRound: string | null = null;
  private spinHandle: SmoothBoardSpinHandle | null = null;
  private pageJustLoaded = true;
  private tickAudio: HTMLAudioElement | null = null;
  private chipSelectAudio: HTMLAudioElement | null = null;
  private audioUnlocked = false;
  private endsAtMs: number | null = null;
  private clock = new ClockSync();
  private lastSeq = 0;
  private lastStatus: string | null = null;
  private lastRoundId: string | null = null;
  private lastPhaseKey = '';
  private countdownTimer: ReturnType<typeof setInterval> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private roundPollTimer: ReturnType<typeof setTimeout> | null = null;
  private roundPollInFlight = false;
  private loadGraceTimer: ReturnType<typeof setTimeout> | null = null;
  private balanceChannel: RealtimeChannel | null = null;
  private roundsChannel: RealtimeChannel | null = null;
  /** Loaded lazily — only the legacy (non API-key) path needs Supabase. */
  private sb: SupabaseClient | null = null;
  private socketCleanup: (() => void) | null = null;

  on<K extends keyof ControllerEvents>(
    event: K,
    fn: Listener<ControllerEvents[K]>,
  ): () => void {
    const key = event as string;
    if (!this.listeners.has(key)) this.listeners.set(key, new Set());
    this.listeners.get(key)!.add(fn as Listener);
    return () => this.listeners.get(key)?.delete(fn as Listener);
  }

  private emit<K extends keyof ControllerEvents>(
    event: K,
    payload: ControllerEvents[K],
  ) {
    if (this.destroyed) return;
    this.listeners.get(event as string)?.forEach((fn) => {
      try {
        fn(payload);
      } catch (e) {
        console.error('[GreedyKingController]', event, e);
      }
    });
  }

  async start() {
    const searchParams = new URLSearchParams(window.location.search);
    const token = searchParams.get('token');

    // Supabase WebView session (used by profit/history queries) is set up in
    // parallel with the gateway boot instead of blocking it.
    const tokenUser = applyWebViewAccessToken(token).catch((e) => {
      console.warn('[GreedyKing] webview token failed', e);
      return null;
    });

    const session = await bootstrapPlayerSession(GAME_SLUG);
    if (session.apiKey && session.playerId) {
      this.userId = session.playerId;
      this.username = session.username;
      this.avatarUrl = session.avatarUrl;
      this.balance = session.balance;
      this.emit('balance', this.balance);
    } else {
      let user = await tokenUser;
      if (!user) {
        const supabase = await getSupabase();
        const {
          data: { user: existing },
        } = await getAuthUser(supabase);
        user = existing;
      }
      if (user) {
        this.userId = user.id;
        const meta = user.user_metadata as
          | { username?: string; full_name?: string; name?: string; avatar_url?: string }
          | undefined;
        this.username =
          meta?.username || meta?.full_name || meta?.name || user.email || null;
        this.avatarUrl = meta?.avatar_url || null;
        await this.refreshBalance();
      }
    }

    let round: GameRound | null = null;

    if (session.gameId) {
      this.gameId = session.gameId;
      // Past winners from /boot: the result strip is full on open.
      if (session.recentResults.length) this.history = session.recentResults.slice(-10);
      if (session.round?.id) {
        round = session.round as unknown as GameRound;
        this.currentRound = round;
        if (session.serverNowSentAt != null && session.serverNowReceivedAt != null) {
          this.clock.sample(
            session.serverNowSentAt,
            session.serverNowReceivedAt,
            session.serverNow,
          );
        } else {
          this.clock.samplePush(session.serverNow);
        }
        this.seedClockFromRound(round);
        this.applyLiveRound(round, true);
      }
    } else {
      const supabase = await getSupabase();
      const { data: configData } = await supabase
        .from('game_configs')
        .select('id')
        .eq('slug', GAME_SLUG)
        .single();

      if (configData) {
        this.gameId = configData.id;

        const [{ data: histData }, , { data: roundData }] = await Promise.all([
          supabase
            .from('game_rounds')
            .select('winner_result')
            .eq('game_id', configData.id)
            .eq('status', 'finished')
            .order('created_at', { ascending: false })
            .limit(10),
          this.userId ? this.refreshProfit() : Promise.resolve(),
          supabase
            .from('game_rounds')
            .select('*')
            .eq('game_id', configData.id)
            .neq('status', 'finished')
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle(),
        ]);
        if (histData) {
          this.history = histData
            .map((h) => h.winner_result)
            .filter(Boolean)
            .reverse() as string[];
        }

        if (roundData) {
          round = roundData as GameRound;
          this.currentRound = round;
          this.seedClockFromRound(round);
        }
      }
    }

    if (!usingApiKeyAuth()) void this.subscribeBalance();
    this.connectSocket();
    this.startRoundFallback();
    this.startCountdownLoop();
    this.pingTimer = setInterval(() => {
      this.pingMs = 8 + Math.floor(Math.random() * 25);
      this.emit('ping', this.pingMs);
    }, 4000);

    this.loadGraceTimer = setTimeout(() => {
      this.pageJustLoaded = false;
      const r = this.currentRound;
      if (r?.status === 'spinning' && r.winner_result && r.id) {
        this.triggerSpin(r.winner_result, r.id);
      }
    }, 1500);

    this.emit('ready', {
      userId: this.userId,
      gameId: this.gameId,
      username: this.username,
      avatarUrl: this.avatarUrl,
      balance: this.balance,
      history: [...this.history],
      todayProfit: this.todayProfit,
      round,
    });
  }

  destroy() {
    this.destroyed = true;
    this.spinHandle?.cancel();
    this.spinHandle = null;
    if (this.countdownTimer) clearInterval(this.countdownTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    if (this.clockTimer) clearInterval(this.clockTimer);
    if (this.roundPollTimer) clearTimeout(this.roundPollTimer);
    if (this.loadGraceTimer) clearTimeout(this.loadGraceTimer);
    this.socketCleanup?.();
    this.socketCleanup = null;
    if (this.balanceChannel) {
      void this.sb?.removeChannel(this.balanceChannel);
      this.balanceChannel = null;
    }
    if (this.roundsChannel) {
      void this.sb?.removeChannel(this.roundsChannel);
      this.roundsChannel = null;
    }
    this.listeners.clear();
  }

  setMuted(muted: boolean) {
    this.isMuted = muted;
    this.emit('muted', muted);
  }

  toggleMute() {
    this.setMuted(!this.isMuted);
  }

  setSelectedChip(amount: number) {
    this.unlockAudio();
    this.selectedChip = amount;
    this.emit('selectedChip', amount);
    this.playSound('/fruit-party/sounds/chip_select.mp3');
  }

  setLoadProgress(pct: number) {
    this.emit('loadProgress', Math.max(0, Math.min(100, Math.floor(pct))));
  }

  unlockAudio() {
    if (this.audioUnlocked || typeof Audio === 'undefined') return;
    this.audioUnlocked = true;
    try {
      if (!this.tickAudio) {
        this.tickAudio = new Audio('/greedy-lion/sound/spin-tick.mp3');
        this.tickAudio.preload = 'auto';
        this.tickAudio.volume = 0.45;
        this.tickAudio.load();
      }
      if (!this.chipSelectAudio) {
        this.chipSelectAudio = new Audio(
          '/fruit-party/sounds/chip_select.mp3',
        );
        this.chipSelectAudio.preload = 'auto';
        this.chipSelectAudio.volume = 0.55;
        this.chipSelectAudio.load();
      }
      const warm = this.chipSelectAudio;
      const prev = warm.volume;
      warm.volume = 0.001;
      void warm
        .play()
        .then(() => {
          warm.pause();
          warm.currentTime = 0;
          warm.volume = prev || 0.55;
        })
        .catch(() => {
          warm.volume = prev || 0.55;
        });
    } catch {
      /* ignore */
    }
  }

  playSound(soundName: string) {
    if (this.isMuted) return;
    try {
      const src = soundName.startsWith('/')
        ? soundName
        : `/sounds/${soundName}`;
      if (
        soundName === 'tick.mp3' ||
        soundName === '/greedy-lion/sound/spin-tick.mp3' ||
        soundName.endsWith('spin-tick.mp3')
      ) {
        if (!this.tickAudio) {
          this.tickAudio = new Audio('/greedy-lion/sound/spin-tick.mp3');
          this.tickAudio.volume = 0.45;
        }
        const a = this.tickAudio;
        a.currentTime = 0;
        void a.play().catch(() => {});
        return;
      }
      if (
        soundName === '/fruit-party/sounds/chip_select.mp3' ||
        soundName === 'chip_select.mp3'
      ) {
        if (!this.chipSelectAudio) {
          this.chipSelectAudio = new Audio(
            '/fruit-party/sounds/chip_select.mp3',
          );
          this.chipSelectAudio.volume = 0.55;
        }
        const a = this.chipSelectAudio;
        a.currentTime = 0;
        void a.play().catch(() => {});
        return;
      }
      if (soundName === 'bet.mp3') {
        const audio = new Audio('/sounds/bet.mp3');
        audio.volume = 0.35;
        void audio.play().catch(() => {});
        return;
      }
      const audio = new Audio(src);
      audio.volume = 0.55;
      void audio.play().catch(() => {});
    } catch {
      /* ignore */
    }
  }

  toast(msg: string) {
    this.emit('toast', msg);
  }

  placeBetOnOption(optionId: string) {
    this.unlockAudio();
    if (!this.userId) {
      this.toast('Open game from the app to bet');
      return;
    }
    if (!this.currentRound || this.currentRound.status !== 'betting') {
      this.toast('Wait for next betting round');
      return;
    }
    if (this.isSpinning) return;
    if (this.balance < this.selectedChip) {
      this.toast('Not enough coins');
      return;
    }
    void this.placeBetAmount(optionId, this.selectedChip);
  }

  async placeBetAmount(optionId: string, amount: number): Promise<boolean> {
    const round = this.currentRound;
    if (!round || round.status !== 'betting' || this.isSpinning || amount <= 0) {
      return false;
    }
    if (this.balance < amount) return false;

    if (wouldExceedOptionCap(this.currentBets, optionId, FOOD_ITEMS.length)) {
      this.toast(betCapToast(FOOD_ITEMS.length));
      return false;
    }


    this.balance -= amount;
    this.currentBets = {
      ...this.currentBets,
      [optionId]: (this.currentBets[optionId] || 0) + amount,
    };
    this.emit('balance', this.balance);
    this.emit('bets', { ...this.currentBets });
    this.playSound('bet.mp3');

    const { error, balance } = await placeBetUnified({
      slug: GAME_SLUG,
      roundId: round.id,
      option: optionId,
      amount,
    });
    if (balance != null) {
      this.balance = balance;
      this.emit('balance', this.balance);
    }
    if (error) {
      console.error('[GreedyKing] place_game_bet', error);
      // Undo only this bet; the snapshot would also wipe concurrent bets.
      this.balance += amount;
      this.currentBets = {
        ...this.currentBets,
        [optionId]: Math.max(0, (this.currentBets[optionId] || 0) - amount),
      };
      this.emit('balance', this.balance);
      this.emit('bets', { ...this.currentBets });
      this.toast(parseBetRpcError(error));
      if (this.userId) await this.refreshBalance();
      return false;
    }
    return true;
  }

  private async refreshBalance() {
    if (!this.userId) return;
    const coins = await fetchUserCoins(this.userId);
    if (coins == null) return;
    this.balance = coins;
    this.emit('balance', this.balance);
  }

  private async refreshProfit() {
    if (!this.userId || !this.gameId) return;
    if (usingApiKeyAuth()) {
      // Gateway bets are keyed by player_id — the Supabase query below never
      // matched them, so "Win Today" always showed 0 for API-key players.
      const res = await fetchTodayStats(GAME_SLUG);
      if (res.ok && !this.destroyed) {
        this.todayProfit = res.data.win;
        this.emit('profit', this.todayProfit);
      }
      return;
    }
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const supabase = await getSupabase();
    if (this.destroyed) return;
    const { data } = await supabase
      .from('game_bets')
      .select('amount, payout_amount, is_win, game_rounds!inner(game_id)')
      .eq('user_id', this.userId)
      .eq('game_rounds.game_id', this.gameId)
      .gte('created_at', today.toISOString());
    if (data) {
      // Win Today = sum of payouts on winning bets (not net P&L).
      this.todayProfit = data.reduce((acc, b) => {
        const payout = Number(b.payout_amount) || 0;
        if (b.is_win || payout > 0) return acc + payout;
        return acc;
      }, 0);
      this.emit('profit', this.todayProfit);
    }
  }

  private seedClockFromRound(round: GameRound | null) {
    if (!round) return;
    const ends: string | null =
      round.status === 'betting'
        ? round.betting_ends_at || round.round_ends_at || null
        : round.status === 'spinning'
          ? round.spinning_ends_at || round.round_ends_at || null
          : null;
    // Cron sometimes leaves spinning_ends_at null — keep hub ticking.
    if (!ends && round.status === 'spinning') {
      const betEnd = round.betting_ends_at
        ? new Date(round.betting_ends_at).getTime()
        : NaN;
      const fallbackMs = Number.isFinite(betEnd)
        ? betEnd + 12_000
        : this.clock.serverNow() + 12_000;
      this.endsAtMs = fallbackMs;
      return;
    }
    if (!ends) {
      this.endsAtMs = null;
      return;
    }
    this.endsAtMs = new Date(ends).getTime();
  }

  private startCountdownLoop() {
    this.countdownTimer = setInterval(() => {
      if (this.endsAtMs == null) {
        this.emit('countdown', 0);
        return;
      }
      const remainingMs = this.endsAtMs - this.clock.serverNow();
      const sec = Math.max(0, Math.ceil(remainingMs / 1000));
      this.emit('countdown', sec);
    }, 200);
  }

  private async subscribeBalance() {
    if (!this.userId) return;
    const supabase = await getSupabase();
    if (this.destroyed) return;
    this.sb = supabase;
    this.balanceChannel = supabase
      .channel(`greedy_king_phaser_user_${this.userId}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'users',
          filter: `id=eq.${this.userId}`,
        },
        (payload) => {
          const coins = (payload.new as { coins?: number })?.coins;
          if (typeof coins === 'number') {
            this.balance = coins;
            this.emit('balance', this.balance);
          }
        },
      )
      .subscribe();
  }

  private connectSocket() {
    if (!this.gameId) return;
    const slug = GAME_SLUG;
    const token = getAuthTokenFromUrl();
    const socket = getGameSocket(token);

    const syncClock = async () => {
      const s = await socketClockSample(socket);
      if (s && !this.destroyed) this.clock.sample(s.sentAt, s.receivedAt, s.serverNow);
    };
    const onConnect = async () => {
      this.socketConnected = true;
      this.emit('socket', true);
      const res = await joinGameRoom(socket, slug);
      if (!res.ok) {
        console.warn('[gameSocket] join failed:', res.error);
        return;
      }
      this.socketJoined = true;
      void syncClock();
    };
    const onDisconnect = () => {
      this.socketConnected = false;
      this.socketJoined = false;
      this.emit('socket', false);
      // Push is gone — resume fast HTTP polling right away.
      this.scheduleRoundPoll(0);
    };
    const onSnapshot = (snap: GameLiveSnapshot) =>
      this.applySocketSnapshot(snap, true);
    const onEvent = (snap: GameLiveSnapshot) =>
      this.applySocketSnapshot(snap, false);
    const onConnectError = (err: Error) => {
      this.socketConnected = false;
      this.socketJoined = false;
      this.emit('socket', false);
      console.warn('[gameSocket] connect_error:', err?.message || err);
    };

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('connect_error', onConnectError);
    socket.on('game:snapshot', onSnapshot);
    socket.on('game:event', onEvent);

    if (socket.connected) void onConnect();

    // Keep the countdown aligned over long sessions (RTT-timed samples).
    this.clockTimer = setInterval(() => {
      if (this.socketJoined) void syncClock();
    }, 15_000);

    this.socketCleanup = () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('connect_error', onConnectError);
      socket.off('game:snapshot', onSnapshot);
      socket.off('game:event', onEvent);
      leaveGameRoom(socket, slug);
    };
  }

  private startRoundFallback() {
    if (!this.gameId) return;

    this.scheduleRoundPoll(0);

    // API-key webviews can't rely on Supabase realtime RLS
    if (usingApiKeyAuth()) return;

    void getSupabase().then((supabase) => {
      if (this.destroyed) return;
      this.sb = supabase;
      this.roundsChannel = supabase
        .channel(`greedy_king_phaser_rounds_${this.gameId}`)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'game_rounds',
            filter: `game_id=eq.${this.gameId}`,
          },
          (payload) => {
            if (this.socketConnected) return;
            const row = (payload.new || payload.old) as GameRound | undefined;
            if (!row?.id) return;
            if (payload.eventType === 'DELETE') return;
            this.applyLiveRound(row as GameRound, true);
          },
        )
        .subscribe();
    });
  }

  /**
   * Adaptive poll: 900ms normally, 250ms around a phase boundary so the spin
   * (and the next betting round) starts as soon as the server flips status,
   * instead of up to a full poll interval later.
   */
  private nextPollDelayMs() {
    const BASE = 900;
    const FAST = 250;
    if (this.socketJoined) {
      // Phase changes are pushed; HTTP is only a slow safety net. If the
      // phase is well overdue the push was probably missed — check quickly.
      const remaining =
        this.endsAtMs == null ? 0 : this.endsAtMs - this.clock.serverNow();
      return remaining < -1500 ? 500 : 5000;
    }
    if (this.endsAtMs == null) return BASE;
    const remaining = this.endsAtMs - this.clock.serverNow();
    // Last 1.2s of a phase, or phase over but server hasn't advanced yet.
    if (remaining <= 1200) return remaining > FAST ? Math.min(BASE, remaining) : FAST;
    return Math.min(BASE, remaining - 1000);
  }

  private scheduleRoundPoll(delayMs: number) {
    if (this.destroyed) return;
    if (this.roundPollTimer) clearTimeout(this.roundPollTimer);
    this.roundPollTimer = setTimeout(() => {
      this.roundPollTimer = null;
      void this.runRoundPoll();
    }, Math.max(0, delayMs));
  }

  private async runRoundPoll() {
    if (this.destroyed) return;
    if (!this.roundPollInFlight) {
      this.roundPollInFlight = true;
      try {
        await this.pollRoundFromDb();
      } catch (e) {
        console.warn('[GreedyKing] round poll failed', e);
      } finally {
        this.roundPollInFlight = false;
      }
    }
    this.scheduleRoundPoll(this.nextPollDelayMs());
  }

  private async pollRoundFromDb() {
    if (!this.gameId || this.destroyed) return;

    if (usingApiKeyAuth()) {
      const sentAt = Date.now();
      const res = await fetchGameRound(GAME_SLUG, 5000);
      if (!res.ok || !res.data.round || this.destroyed) return;
      this.clock.sample(sentAt, Date.now(), res.data.server_now);
      this.applyLiveRound(res.data.round as unknown as GameRound, false);
      return;
    }

    const supabase = await getSupabase();
    const { data } = await supabase
      .from('game_rounds')
      .select(
        'id, status, winner_result, winner_user_id, betting_ends_at, spinning_ends_at, round_ends_at, round_number, game_id, pot, boot_amount',
      )
      .eq('game_id', this.gameId)
      .neq('status', 'finished')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!data || this.destroyed) return;
    this.applyLiveRound(data as GameRound, false);
  }

  private applySocketSnapshot(snap: GameLiveSnapshot, force = false) {
    if (!snap || snap.empty) return;
    const seq = Number(snap.seq || 0);
    if (!force && seq > 0 && seq <= this.lastSeq) return;
    if (seq > 0) this.lastSeq = seq;

    const key = phaseKey(snap);
    if (!force && key === this.lastPhaseKey) return;

    this.clock.samplePush(snap.server_now);

    const round = snapshotToRound(snap);
    if (!round) return;
    this.applyLiveRound(
      {
        ...round,
        status: round.status ?? null,
        game_id: this.gameId,
      },
      force,
      key,
    );
  }

  private applyLiveRound(
    round: GameRound,
    force = false,
    phaseKeyOverride?: string,
  ) {
    if (!round?.id) return;

    const key =
      phaseKeyOverride ||
      [
        round.id,
        round.status || '',
        round.betting_ends_at || round.spinning_ends_at || '',
        round.winner_result || '',
      ].join('|');

    const phaseChanged = key !== this.lastPhaseKey;
    if (!force && !phaseChanged) {
      if (round.status === 'betting') this.seedClockFromRound(round);
      return;
    }
    this.lastPhaseKey = key;

    this.seedClockFromRound(round);
    if (this.endsAtMs == null) {
      this.emit('countdown', 0);
    }

    const prevStatus = this.lastStatus;
    const prevRoundId = this.lastRoundId;
    const isHydrate = prevStatus === null && prevRoundId === null;
    const statusChanged =
      round.status !== prevStatus || round.id !== prevRoundId;
    this.lastStatus = round.status || null;
    this.lastRoundId = round.id || null;

    this.currentRound = {
      ...(this.currentRound || {}),
      ...round,
      id: round.id,
      status: round.status ?? null,
      game_id: this.gameId || round.game_id || this.currentRound?.game_id,
    };
    this.emit('round', this.currentRound);

    if (statusChanged && !isHydrate) {
      if (round.status === 'betting') {
        this.onBettingPhase();
      } else if (round.status === 'spinning') {
        this.onSpinningPhase(round);
      }
    } else if (
      !isHydrate &&
      round.status === 'spinning' &&
      round.winner_result &&
      round.id &&
      this.spinningForRound !== round.id &&
      !this.pageJustLoaded
    ) {
      this.onSpinningPhase(round);
    }
  }

  private onBettingPhase() {
    this.spinningForRound = null;
    this.spinHandle?.cancel();
    this.spinHandle = null;
    this.isSpinning = false;

    if (this.lastWinner) {
      this.history = [...this.history.slice(-9), this.lastWinner];
      this.emit('history', [...this.history]);
    }

    void this.refreshProfit();
    void this.refreshBalance();

    this.currentBets = {};
    this.emit('bets', {});
    this.emit('bettingCleared', undefined as void);

    window.setTimeout(() => {
      this.emit('startBetting', undefined as void);
      this.playSound('start_betting.mp3');
    }, 400);
  }

  private onSpinningPhase(round: {
    id: string;
    winner_result?: string | null;
  }) {
    if (this.pageJustLoaded) {
      this.isSpinning = true;
      return;
    }
    if (round.winner_result && round.id) {
      this.triggerSpin(round.winner_result, round.id);
    }
  }

  private triggerSpin(winnerId: string, roundId: string) {
    if (this.spinningForRound === roundId) return;
    this.spinningForRound = roundId;
    this.spinHandle?.cancel();

    const winIdx = Math.max(0, SPIN_ORDER.indexOf(winnerId));
    const roundNumberAtSpin = this.currentRound?.round_number ?? null;
    this.isSpinning = true;
    this.emit('spinStart', { winnerId, roundId });
    // No continuous wheel_spin loop — tick SFX only on each hand step.

    const finish = () => {
      this.spinHandle = null;
      this.lastWinner = winnerId;
      this.isSpinning = false;
      this.playSound('win.mp3');

      const winningItem = foodById(winnerId);
      const userBetOnWinner = this.currentBets[winnerId] || 0;
      const winCoins = userBetOnWinner * (winningItem?.multiplier || 0);

      if (winCoins > 0) {
        reportGameWin({
          gameSlug: GAME_SLUG,
          gameName: GAME_NAME,
          winCoins,
          multiplier: winningItem?.multiplier || 1,
          betAmount: userBetOnWinner,
        });
        // Late reveal (next round already open) → the server balance fetched for
        // that round already includes this payout; adding it again would double it.
        if (this.currentRound?.id === roundId) this.balance += winCoins;
        this.emit('balance', this.balance);
        this.todayProfit += winCoins;
        this.emit('profit', this.todayProfit);
        // The server pays this win when the spinning phase ends (just after
        // this reveal); the next betting phase re-syncs the balance. Fetching
        // now would return the pre-settlement balance and take the win away.
      }

      const betsThisRound = Object.entries(this.currentBets)
        .filter(([, amt]) => amt > 0)
        .map(([option, amount]) => ({ option, amount }));
      const roundNumber =
        roundNumberAtSpin ?? this.currentRound?.round_number ?? null;

      if (betsThisRound.length > 0) {
        this.pushLocalBetHistory({
          roundId,
          roundNumber,
          playedAt: new Date().toISOString(),
          bets: betsThisRound,
          winnerId,
          resultAmount: winCoins,
        });
      }

      const totalBet = Object.values(this.currentBets).reduce(
        (a, b) => a + (b || 0),
        0,
      );

      this.emit('spinComplete', {
        winnerId,
        winCoins,
        userBetOnWinner,
        totalBet,
        roundId,
        roundNumber,
      });

    };

    this.spinHandle = startSmoothBoardSpin({
      optionCount: SPIN_ORDER.length,
      winIndex: winIdx,
      durationMs: 5200,
      loops: 5,
      onIndex: (idx) => this.emit('spinIndex', idx),
      onTick: () => this.playSound('/greedy-lion/sound/spin-tick.mp3'),
      onComplete: finish,
    });
  }

  private pushLocalBetHistory(row: BetHistoryRow) {
    this.betHistory = [
      row,
      ...this.betHistory.filter((r) => r.roundId !== row.roundId),
    ].slice(0, 40);
  }

  async loadBetHistory(): Promise<BetHistoryRow[]> {
    if (usingApiKeyAuth()) {
      const res = await fetchGameHistory(GAME_SLUG, 40);
      if (res.ok && Array.isArray(res.data.rows)) {
        const remote = res.data.rows;
        const localOnly = this.betHistory.filter(
          (l) => !remote.some((r) => r.roundId === l.roundId),
        );
        this.betHistory = [...localOnly, ...remote].slice(0, 40);
        return this.betHistory;
      }
    }

    if (this.userId && this.gameId) {
      const supabase = await getSupabase();
      const { data } = await supabase
        .from('game_bets')
        .select(
          'bet_option, amount, payout_amount, is_win, created_at, round_id, game_rounds!inner(id, round_number, winner_result, created_at, round_ends_at, status, game_id)',
        )
        .eq('player_id', this.userId)
        .eq('game_rounds.game_id', this.gameId)
        .eq('game_rounds.status', 'finished')
        .order('created_at', { ascending: false })
        .limit(200);

      if (data?.length) {
        const byRound = new Map<string, BetHistoryRow>();
        for (const raw of data as Array<{
          bet_option: string;
          amount: number;
          payout_amount?: number | null;
          round_id: string;
          game_rounds:
            | {
                id: string;
                round_number: number | null;
                winner_result: string | null;
                created_at: string;
                round_ends_at: string | null;
              }
            | {
                id: string;
                round_number: number | null;
                winner_result: string | null;
                created_at: string;
                round_ends_at: string | null;
              }[];
        }>) {
          const round = Array.isArray(raw.game_rounds)
            ? raw.game_rounds[0]
            : raw.game_rounds;
          if (!round) continue;
          const roundId = raw.round_id || round.id;
          let entry = byRound.get(roundId);
          if (!entry) {
            entry = {
              roundId,
              roundNumber: round.round_number,
              playedAt: round.round_ends_at || round.created_at,
              bets: [],
              winnerId: round.winner_result,
              resultAmount: 0,
            };
            byRound.set(roundId, entry);
          }
          entry.bets.push({
            option: raw.bet_option,
            amount: Number(raw.amount) || 0,
          });
          entry.resultAmount += Number(raw.payout_amount) || 0;
        }
        const remote = Array.from(byRound.values());
        const localOnly = this.betHistory.filter(
          (l) => !remote.some((r) => r.roundId === l.roundId),
        );
        this.betHistory = [...localOnly, ...remote].slice(0, 40);
      }
    }

    return this.betHistory;
  }

  async loadRevenueRank(): Promise<RevenueRankRow[]> {
    if (usingApiKeyAuth()) {
      const res = await fetchRevenueRank(GAME_SLUG, 20);
      if (res.ok && Array.isArray(res.data.rows)) return res.data.rows;
    }
    return [];
  }

  async loadRoundRank(roundId: string): Promise<RoundRankRow[]> {
    if (!roundId) return [];
    if (usingApiKeyAuth()) {
      const res = await fetchRoundRank(GAME_SLUG, roundId, 3);
      if (res.ok && Array.isArray(res.data.rows)) return res.data.rows;
    }
    return [];
  }
}
