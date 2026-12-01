import type { RealtimeChannel } from '@supabase/supabase-js';
import { getAuthUser } from '@/lib/supabase';
import { getSupabase } from '@/lib/supabaseLazy';
import { getBetsInFlight, placeBetUnified } from '@/lib/placeBet';
import { applyWebViewAccessToken } from '@/lib/webview-auth';
import {
  bootstrapPlayerSession,
  usingApiKeyAuth,
} from '@/lib/bootstrapPlayerSession';
import { fetchBalanceRank, fetchGameRound, tickGameRounds } from '@/lib/game-api-client';
import {
  GameLiveSnapshot,
  getAuthTokenFromUrl,
  getGameSocket,
  joinGameRoom,
  leaveGameRoom,
  snapshotToRound,
} from '@/lib/gameGateway';
import { reportGameWin } from '@/lib/flutter-bridge';
import { fetchUserCoins } from '@/lib/applyWinBalance';
import {
  wouldExceedOptionCap,
  betCapToast,
  parseBetRpcError,
} from '@/lib/betOptionCap';
import {
  BET_OPTIONS,
  GAME_NAME,
  GAME_SLUG,
  chipSrcForAmount,
  expandAmountToChipDenoms,
  optionById,
  payoutFor,
  resolveWinnerOptionId,
  settlementAtMs,
} from './config';
import { resolveAvatarUrl, seatDisplayName } from '@/lib/teenPatti/avatar';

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

export type RoundTopWinner = {
  userId: string;
  name: string;
  avatar: string;
  win: number;
  /** Wallet coins when available (ranking popup). */
  balance?: number;
};

/** One placed chip piece on a bet panel (each bet = one visible chip). */
export type TableChip = {
  id: string;
  amount: number;
  src: string;
  userId?: string | null;
};

type Listener<T = unknown> = (payload: T) => void;

export type ControllerEvents = {
  ready: {
    userId: string | null;
    gameId: string | null;
    balance: number;
    history: string[];
    todayProfit: number;
    round: GameRound | null;
  };
  balance: number;
  profit: number;
  bets: Record<string, number>;
  optionPots: Record<string, number>;
  /** Per-panel chip pieces — one entry per placed bet (not collapsed by amount). */
  tableChips: Record<string, TableChip[]>;
  /** Users who placed a bet this round (live avatars near people button). */
  liveBettors: RoundTopWinner[];
  /** Fired when a bet is accepted locally — HUD flies a chip. */
  chipPlaced: { optionId: string; amount: number };
  round: GameRound | null;
  countdown: number;
  socket: boolean;
  toast: string;
  muted: boolean;
  selectedChip: number;
  ping: number;
  startBetting: void;
  spinStart: {
    winnerId: string;
    roundId: string;
    winIndex: number;
    spinningStartedAt: number;
    spinningEndsAt: number | null;
  };
  spinIndex: number;
  spinComplete: {
    winnerId: string;
    winCoins: number;
    userBetOnWinner: number;
    topWinners: RoundTopWinner[];
  };
  history: string[];
  bettingCleared: void;
  loadProgress: number;
};

/** Resolve `p`, or `fallback` after `ms` — a slow read must not stall the reveal. */
function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(fallback), ms);
    p.then(
      (v) => { clearTimeout(t); resolve(v); },
      () => { clearTimeout(t); resolve(fallback); },
    );
  });
}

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
 * Non-React controller for Lucky 777 Phaser + HTML HUD.
 */
export class TeenPattiController {
  private listeners = new Map<string, Set<Listener>>();

  userId: string | null = null;
  gameId: string | null = null;
  balance = 0;
  todayProfit = 0;
  currentBets: Record<string, number> = {};
  allBets: Record<string, number> = {};
  tableChips: Record<string, TableChip[]> = {};
  liveBettors: RoundTopWinner[] = [];
  currentRound: GameRound | null = null;
  history: string[] = [];
  selectedChip = 1000;
  isMuted = false;
  pingMs = 12;
  socketConnected = false;
  isSpinning = false;
  /** Latest betting countdown (seconds); used to lock late bets. */
  lastCountdown = 0;
  private tenantPlayer = false;
  private betRoundId: string | null = null;

  private destroyed = false;
  private lastWinner: string | null = null;
  private spinningForRound: string | null = null;
  /** Ignore stale fetchUserCoins that finish after newer optimistic updates. */
  private balanceEpoch = 0;
  /** After a local win credit, never let a lagging /me pull balance below this. */
  private balanceFloor: number | null = null;
  private revealTimer: ReturnType<typeof setTimeout> | null = null;
  private tickAudio: HTMLAudioElement | null = null;
  private chipSelectAudio: HTMLAudioElement | null = null;
  private spinTickAudio: HTMLAudioElement | null = null;
  private bgmAudio: HTMLAudioElement | null = null;
  private audioUnlocked = false;
  /** Bets from the previous round — used by Repeat. */
  lastPlacedBets: Record<string, number> = {};
  /** Immutable stakes frozen at lock/spin — win/loss only. */
  private spinBetsSnapshot: Record<string, number> = {};
  /** True once countdown locks — blocks refunds until next betting. */
  private betsLocked = false;
  /** Ceiling so balance cannot bounce back after lock while stakes are open. */
  private balanceCap: number | null = null;
  private spinCompleteForRound: string | null = null;
  /** Hold table wipe until gold-frame celebration can finish (~WINNER_HIGHLIGHT). */
  private settleHoldUntil = 0;
  private pendingBettingPhase = false;
  private bettingHoldTimer: ReturnType<typeof setTimeout> | null = null;
  /** Last time we asked the server to close betting so the win cards can start. */
  private tickAt = 0;
  private tickInFlight = false;
  private endsAtMs: number | null = null;
  private skewMs = 0;
  private lastSeq = 0;
  private lastStatus: string | null = null;
  private lastRoundId: string | null = null;
  private lastPhaseKey = '';
  private lastDbPollAt = 0;
  private countdownTimer: ReturnType<typeof setInterval> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private roundPollTimer: ReturnType<typeof setInterval> | null = null;
  private betsPollTimer: ReturnType<typeof setInterval> | null = null;
  private balanceChannel: RealtimeChannel | null = null;
  private roundsChannel: RealtimeChannel | null = null;
  /** Seat names/avatars by player id (avoids re-querying every bets poll). */
  private seatCache = new Map<
    string,
    { username: string | null; avatar_url: string | null; coins: number; at: number }
  >();
  private socketCleanup: (() => void) | null = null;

  private emitOptionPots() {
    this.emit('optionPots', { ...this.allBets });
  }

  private emitTableChips() {
    const copy: Record<string, TableChip[]> = {};
    for (const [k, v] of Object.entries(this.tableChips)) {
      copy[k] = [...v];
    }
    this.emit('tableChips', copy);
  }

  private emitLiveBettors() {
    this.emit('liveBettors', [...this.liveBettors]);
  }

  private clearTableVisuals() {
    this.tableChips = {};
    this.liveBettors = [];
    this.emitTableChips();
    this.emitLiveBettors();
  }

  /** Optimistic chip + self avatar before DB hydrate catches up. */
  private pushOptimisticChip(optionId: string, amount: number) {
    const prev = this.tableChips[optionId] || [];
    // Stable key by slot index so hydrate→server remap does not remount React nodes.
    const mineCount = prev.filter((c) => c.userId === this.userId).length;
    const piece: TableChip = {
      id: `mine-${optionId}-${mineCount}-${amount}`,
      amount,
      src: chipSrcForAmount(amount),
      userId: this.userId,
    };
    this.tableChips = {
      ...this.tableChips,
      [optionId]: [...prev, piece].slice(-24),
    };
    this.emitTableChips();
    this.emit('chipPlaced', { optionId, amount });

    if (this.userId) {
      const already = this.liveBettors.some((b) => b.userId === this.userId);
      if (!already) {
        this.liveBettors = [
          {
            userId: this.userId,
            name: 'You',
            avatar: resolveAvatarUrl(null, this.userId),
            win: amount,
          },
          ...this.liveBettors,
        ].slice(0, 8);
        this.emitLiveBettors();
      } else {
        this.liveBettors = this.liveBettors.map((b) =>
          b.userId === this.userId ? { ...b, win: b.win + amount } : b,
        );
        this.emitLiveBettors();
      }
    }
  }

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
        console.error('[TeenPattiController]', event, e);
      }
    });
  }

  async start() {
    const searchParams = new URLSearchParams(window.location.search);
    const token = searchParams.get('token');

    const session = await bootstrapPlayerSession(GAME_SLUG);
    if (session.apiKey && session.playerId) {
      this.userId = session.playerId;
      this.tenantPlayer = true;
      this.balance = Number(session.balance) || 0;
      this.emit('balance', this.balance);
      // Re-fetch so late HUD subscribers still get a fresh emit.
      await this.refreshBalance();
    } else {
      let user = await applyWebViewAccessToken(token);
      if (!user) {
        const supabase = await getSupabase();
        const {
          data: { user: existing },
        } = await getAuthUser(supabase);
        user = existing;
      }
      if (user) {
        this.userId = user.id;
        await this.refreshBalance();
      }
    }
    // Always re-emit after boot so HUD mount races still sync coins.
    this.emit('balance', this.balance);

    let round: GameRound | null = null;

    if (session.gameId) {
      this.gameId = session.gameId;
      if (session.round?.id) {
        round = session.round as unknown as GameRound;
        this.currentRound = round;
        if (session.serverNow) {
          const serverMs = new Date(session.serverNow).getTime();
          if (Number.isFinite(serverMs)) this.skewMs = Date.now() - serverMs;
        }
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

        const { data: histData } = await supabase
          .from('game_rounds')
          .select('winner_result')
          .eq('game_id', configData.id)
          .eq('status', 'finished')
          .order('created_at', { ascending: false })
          .limit(10);
        if (histData) {
          this.history = histData
            .map((h) => h.winner_result)
            .filter(Boolean)
            .reverse() as string[];
        }

        if (this.userId && !this.tenantPlayer) await this.refreshProfit();

        const { data: roundData } = await supabase
          .from('game_rounds')
          .select('*')
          .eq('game_id', configData.id)
          .neq('status', 'finished')
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (roundData) {
          this.applyLiveRound(roundData as GameRound, true);
          round = this.currentRound;
        }
      }
    }

    if (!this.tenantPlayer) void this.subscribeBalance();
    this.connectSocket();
    this.startRoundFallback();
    this.startCountdownLoop();
    this.startBetsPoll();
    if (round?.id) {
      this.betRoundId = round.id;
      if (round.status === 'betting' || round.status === 'spinning') {
        await this.hydrateRoundBets(round.id);
      }
    }
    this.pingTimer = setInterval(() => {
      this.pingMs = 8 + Math.floor(Math.random() * 25);
      this.emit('ping', this.pingMs);
    }, 4000);

    this.emit('ready', {
      userId: this.userId,
      gameId: this.gameId,
      balance: this.balance,
      history: [...this.history],
      todayProfit: this.todayProfit,
      round,
    });
    this.emit('bets', { ...this.currentBets });
    this.emitOptionPots();
  }

  destroy() {
    this.destroyed = true;
    if (this.revealTimer) {
      clearTimeout(this.revealTimer);
      this.revealTimer = null;
    }
    if (this.bettingHoldTimer) {
      clearTimeout(this.bettingHoldTimer);
      this.bettingHoldTimer = null;
    }
    if (this.countdownTimer) clearInterval(this.countdownTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    if (this.roundPollTimer) clearInterval(this.roundPollTimer);
    if (this.betsPollTimer) clearInterval(this.betsPollTimer);
    this.betsPollTimer = null;
    this.socketCleanup?.();
    this.socketCleanup = null;
    const channels = [this.balanceChannel, this.roundsChannel].filter(
      (c): c is RealtimeChannel => !!c,
    );
    this.balanceChannel = null;
    this.roundsChannel = null;
    if (channels.length) {
      void getSupabase().then((sb) => channels.forEach((c) => void sb.removeChannel(c)));
    }
    if (this.bgmAudio) {
      try {
        this.bgmAudio.pause();
        this.bgmAudio.src = '';
      } catch {
        /* ignore */
      }
      this.bgmAudio = null;
    }
    this.listeners.clear();
  }

  setMuted(muted: boolean) {
    this.isMuted = muted;
    this.emit('muted', muted);
    this.syncBgmMute();
  }

  toggleMute() {
    this.setMuted(!this.isMuted);
  }

  private ensureBgm() {
    if (typeof Audio === 'undefined') return;
    if (this.bgmAudio) return;
    // ?v= busts browsers that cached the previous near-silent extract.
    const a = new Audio('/teen-patti/sounds/bgm.mp3?v=4');
    a.loop = true;
    a.preload = 'auto';
    a.volume = 0.45;
    this.bgmAudio = a;
  }

  private syncBgmMute() {
    if (!this.bgmAudio) return;
    this.bgmAudio.muted = this.isMuted;
    if (this.isMuted) {
      try {
        this.bgmAudio.pause();
      } catch {
        /* ignore */
      }
    } else if (this.audioUnlocked) {
      void this.bgmAudio.play().catch(() => {});
    }
  }

  private startBgm() {
    this.ensureBgm();
    if (!this.bgmAudio || this.isMuted || this.destroyed) return;
    this.bgmAudio.muted = false;
    this.bgmAudio.volume = 0.45;
    void this.bgmAudio.play().catch(() => {});
  }

  setSelectedChip(amount: number) {
    this.unlockAudio();
    const changed = amount !== this.selectedChip;
    this.selectedChip = amount;
    if (changed) this.emit('selectedChip', amount);
    this.playSound('/fruit-party/sounds/chip_select.mp3');
  }

  setLoadProgress(pct: number) {
    this.emit('loadProgress', Math.max(0, Math.min(100, Math.floor(pct))));
  }

  /** Call from first user tap — required for iOS/Android WebView audio. */
  unlockAudio() {
    if (typeof Audio === 'undefined') return;
    try {
      if (!this.chipSelectAudio) {
        this.chipSelectAudio = new Audio(
          '/fruit-party/sounds/chip_select.mp3',
        );
        this.chipSelectAudio.preload = 'auto';
        this.chipSelectAudio.volume = 0.55;
        this.chipSelectAudio.load();
      }
      if (!this.spinTickAudio) {
        this.spinTickAudio = new Audio('/fruit-party/sounds/spin_tick.mp3');
        this.spinTickAudio.preload = 'auto';
        this.spinTickAudio.volume = 0.5;
        this.spinTickAudio.load();
      }
      if (!this.tickAudio) {
        this.tickAudio = new Audio('/sounds/bet.mp3');
        this.tickAudio.preload = 'auto';
        this.tickAudio.volume = 0.45;
        this.tickAudio.load();
      }
      this.ensureBgm();
      if (this.audioUnlocked) {
        this.startBgm();
        return;
      }
      this.audioUnlocked = true;
      // Warm under user gesture — do NOT pause (that races chip play on mobile).
      const warm = this.chipSelectAudio;
      const prev = warm.volume;
      warm.volume = 0.001;
      void warm
        .play()
        .then(() => {
          warm.volume = prev || 0.55;
          this.startBgm();
        })
        .catch(() => {
          this.audioUnlocked = false;
          warm.volume = prev || 0.55;
        });
    } catch {
      this.audioUnlocked = false;
    }
  }

  playSound(soundName: string) {
    if (this.isMuted) return;
    try {
      if (
        soundName === 'spin_tick.mp3' ||
        soundName === '/fruit-party/sounds/spin_tick.mp3'
      ) {
        if (!this.spinTickAudio) {
          this.spinTickAudio = new Audio('/fruit-party/sounds/spin_tick.mp3');
          this.spinTickAudio.volume = 0.5;
        }
        const a = this.spinTickAudio;
        a.volume = 0.5;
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
        a.volume = 0.55;
        try {
          a.currentTime = 0;
        } catch {
          /* ignore */
        }
        void a.play().catch(() => {
          this.audioUnlocked = false;
        });
        return;
      }
      const src = soundName.startsWith('/')
        ? soundName
        : `/sounds/${soundName}`;
      if (
        soundName === 'tick.mp3' ||
        soundName === '/sounds/bet.mp3' ||
        soundName === 'bet.mp3'
      ) {
        if (!this.tickAudio) {
          this.tickAudio = new Audio('/sounds/bet.mp3');
          this.tickAudio.volume = 0.45;
        }
        const a = this.tickAudio;
        a.volume = soundName === 'bet.mp3' ? 0.35 : 0.45;
        a.currentTime = 0;
        void a.play().catch(() => {});
        return;
      }
      const audio = new Audio(src);
      if (src.includes('/teen-patti/sounds/win_fanfare')) {
        audio.volume = 0.72;
      } else if (src.includes('/teen-patti/sounds/win_coins')) {
        audio.volume = 0.5;
      } else {
        audio.volume = 0.55;
      }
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
    // Lock early — server often flips to spinning before local 0s lands.
    if (this.isBettingWindowLocked()) {
      this.toast('Betting locked');
      return;
    }
    if (
      this.betRoundId &&
      this.currentRound.id &&
      this.betRoundId !== this.currentRound.id
    ) {
      this.toast('Wait for next betting round');
      return;
    }
    if (this.balance < this.selectedChip) {
      this.toast('Not enough coins');
      return;
    }
    void this.placeBetAmount(optionId, this.selectedChip);
  }

  /** True when local clock says betting is about to close / closed. */
  private isBettingWindowLocked(): boolean {
    if (this.betsLocked) return true;
    // Lock early so in-flight placeBet calls can finish before server close —
    // otherwise late "betting closed" refunds make balance jump back pre-reveal.
    if (this.lastCountdown <= 3) return true;
    if (this.endsAtMs == null) return false;
    const nowAligned = Date.now() - this.skewMs;
    return this.endsAtMs - nowAligned < 2800;
  }

  /**
   * Freeze stakes + balance as soon as the guessing clock locks — do not wait
   * for server "spinning". Late placeBet failures must not restore coins.
   */
  private freezeBetsForReveal() {
    if (this.betsLocked) return;
    const stakes = { ...this.currentBets };
    const total = Object.values(stakes).reduce((s, n) => s + (n || 0), 0);
    this.betsLocked = true;
    if (total > 0) {
      if (Object.keys(this.spinBetsSnapshot).length === 0) {
        this.spinBetsSnapshot = stakes;
        this.lastPlacedBets = { ...stakes };
      }
      // Cap at post-debit wallet — refunds/stale reads cannot climb above this.
      this.balanceCap =
        this.balanceCap == null
          ? this.balance
          : Math.min(this.balanceCap, this.balance);
      this.emit('bets', { ...this.spinBetsSnapshot });
      this.emit('balance', this.balance);
    }
  }

  private clampBalance(next: number): number {
    let v = next;
    if (this.balanceCap != null && this.stakedTotal() > 0) {
      v = Math.min(v, this.balanceCap);
    }
    // Floor last: after a local win credit the balance must never dip back
    // (the cap is the pre-win post-debit wallet; the floor includes the win).
    if (this.balanceFloor != null) v = Math.max(v, this.balanceFloor);
    return v;
  }

  /** Re-place previous round bets during an open betting window. */
  async repeatBets(): Promise<void> {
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
    if (this.isBettingWindowLocked()) {
      this.toast('Betting locked');
      return;
    }
    const entries = Object.entries(this.lastPlacedBets).filter(
      ([, a]) => a > 0,
    );
    if (entries.length === 0) {
      this.toast('No previous bets to repeat');
      return;
    }
    const need = entries.reduce((s, [, a]) => s + a, 0);
    if (this.balance < need) {
      this.toast('Not enough coins to repeat');
      return;
    }
    for (const [optionId, amount] of entries) {
      const ok = await this.placeBetAmount(optionId, amount);
      if (!ok) break;
    }
  }

  async placeBetAmount(optionId: string, amount: number): Promise<boolean> {
    const round = this.currentRound;
    if (!round || round.status !== 'betting' || this.isSpinning || amount <= 0) {
      return false;
    }
    if (this.isBettingWindowLocked()) return false;
    if (this.balance < amount) return false;
    if (this.betRoundId !== round.id) {
      // First bet of a new round while the previous reveal is still on screen
      // (its betting-phase reset is deferred): the previous stakes live on in
      // spinBetsSnapshot for that reveal — start this round's table clean so
      // the deferred reset can tell the two rounds apart.
      if (Object.keys(this.currentBets).length > 0) {
        this.lastPlacedBets = { ...this.currentBets };
      }
      this.currentBets = {};
      this.allBets = {};
      this.tableChips = {};
      this.liveBettors = [];
    }
    this.betRoundId = round.id;

    if (wouldExceedOptionCap(this.currentBets, optionId, BET_OPTIONS.length)) {
      this.toast(betCapToast(BET_OPTIONS.length));
      return false;
    }


    const prevAll = { ...this.allBets };
    this.balanceEpoch += 1;
    const epochAtBet = this.balanceEpoch;
    this.balance -= amount;
    if (this.balanceFloor != null) {
      this.balanceFloor = Math.min(this.balanceFloor, this.balance);
    }
    this.currentBets = {
      ...this.currentBets,
      [optionId]: (this.currentBets[optionId] || 0) + amount,
    };
    this.allBets = {
      ...this.allBets,
      [optionId]: (this.allBets[optionId] || 0) + amount,
    };
    this.emit('balance', this.balance);
    this.emit('bets', { ...this.currentBets });
    this.emitOptionPots();
    this.pushOptimisticChip(optionId, amount);
    this.playSound('bet.mp3');

    let placedRoundId = round.id;
    let { error, balance } = await placeBetUnified({
      slug: GAME_SLUG,
      roundId: placedRoundId,
      option: optionId,
      amount,
    });

    // Stale round (closed / wrong stream) → sync tenant round and retry once.
    if (
      error &&
      (/round not found/i.test(error) || /betting closed/i.test(error)) &&
      (usingApiKeyAuth() || this.tenantPlayer)
    ) {
      this.lastDbPollAt = 0;
      await this.pollRoundFromDb();
      const fresh = this.currentRound;
      if (
        fresh?.id &&
        fresh.status === 'betting' &&
        !this.isSpinning &&
        !this.isBettingWindowLocked() &&
        fresh.id !== placedRoundId
      ) {
        placedRoundId = fresh.id;
        this.betRoundId = fresh.id;
        ({ error, balance } = await placeBetUnified({
          slug: GAME_SLUG,
          roundId: placedRoundId,
          option: optionId,
          amount,
        }));
      } else if (/betting closed/i.test(error)) {
        // Same round already spinning — stop optimistic UI quietly.
        void this.pollRoundFromDb();
      }
    }

    if (balance != null && epochAtBet === this.balanceEpoch && getBetsInFlight() === 0) {
      // Never raise balance here — a stale merchant/API read would undo the
      // optimistic debit and look like "coins came back" when betting closes.
      this.balance = this.clampBalance(Math.min(this.balance, balance));
      this.emit('balance', this.balance);
    }
    if (error) {
      const expectedClose = /betting closed/i.test(error);
      const timedOut = /timed out|timeout|network/i.test(error);
      if (expectedClose) {
        console.warn('[TeenPatti] place_game_bet', error);
      } else {
        console.error('[TeenPatti] place_game_bet', error);
      }
      // Timeout / close: keep optimistic chips+debit on the table. A few-second
      // gateway lag was wiping the pile and bouncing balance before cards.
      if (expectedClose || timedOut) {
        if (
          this.betsLocked ||
          this.isSpinning ||
          !!this.spinningForRound ||
          Object.keys(this.spinBetsSnapshot).length > 0 ||
          this.isBettingWindowLocked()
        ) {
          this.freezeBetsForReveal();
        }
        void this.hydrateRoundBets(placedRoundId);
        // Soft retry hydrate — do not strip chips/balance on flaky network.
        window.setTimeout(() => {
          if (this.destroyed) return;
          void this.hydrateRoundBets(placedRoundId);
        }, 900);
        return false;
      }
      // Hard errors only — undo this optimistic bet.
      this.balanceEpoch += 1;
      this.balance += amount;
      this.currentBets = {
        ...this.currentBets,
        [optionId]: Math.max(0, (this.currentBets[optionId] || 0) - amount),
      };
      this.allBets = prevAll;
      this.emit('balance', this.balance);
      this.emit('bets', { ...this.currentBets });
      this.emitOptionPots();
      // Drop last optimistic chip on this panel.
      const list = [...(this.tableChips[optionId] || [])];
      const idx = [...list].reverse().findIndex(
        (c) => c.userId === this.userId && c.amount === amount,
      );
      if (idx >= 0) {
        list.splice(list.length - 1 - idx, 1);
        this.tableChips = { ...this.tableChips, [optionId]: list };
        this.emitTableChips();
      }
      this.toast(parseBetRpcError(error));
      if (this.userId) {
        await this.refreshBalance({ force: true });
      }
      return false;
    }
    void this.hydrateRoundBets(placedRoundId);
    return true;
  }

  private stakedTotal(): number {
    const live = Object.values(this.currentBets).reduce((s, n) => s + (n || 0), 0);
    if (live > 0) return live;
    return Object.values(this.spinBetsSnapshot).reduce((s, n) => s + (n || 0), 0);
  }

  private async refreshBalance(opts?: { force?: boolean; floor?: boolean }) {
    if (!this.userId) return;
    if (!opts?.force && getBetsInFlight() > 0) return;
    const epoch = ++this.balanceEpoch;
    const coins = await fetchUserCoins(this.userId);
    if (coins == null || this.destroyed) return;
    // Drop stale responses that finished after a newer optimistic change.
    if (epoch !== this.balanceEpoch && !opts?.force) return;
    if (!opts?.force && getBetsInFlight() > 0) return;
    let next = coins;
    if (opts?.floor || this.balanceFloor != null) {
      next = Math.max(next, this.balanceFloor ?? this.balance);
    }
    // While this round still has open stakes, ignore a higher stale wallet read
    // (common right as betting→spinning before merchant debit lands).
    const staked = this.stakedTotal();
    if (staked > 0 && next > this.balance) {
      next = this.balance;
    }
    this.balance = this.clampBalance(next);
    if (this.balanceFloor != null && coins >= this.balanceFloor) {
      this.balanceFloor = null;
    }
    this.emit('balance', this.balance);
  }

  private startBetsPoll() {
    if (this.betsPollTimer) clearInterval(this.betsPollTimer);
    this.betsPollTimer = setInterval(() => {
      if (this.destroyed || document.hidden) return;
      const round = this.currentRound;
      if (!round?.id || round.status !== 'betting') return;
      void this.hydrateRoundBets(round.id);
    }, 2000);
  }

  private async hydrateRoundBets(roundId: string) {
    if (this.destroyed || !roundId) return;

    // Gateway schema uses player_id; legacy rows may still expose user_id.
    type BetRow = {
      id?: string;
      player_id?: string | null;
      user_id?: string | null;
      bet_option: string | null;
      amount: number | string | null;
    };
    let rows: BetRow[] | null = null;
    const supabase = await getSupabase();
    {
      const byPlayer = await supabase
        .from('game_bets')
        .select('id, player_id, bet_option, amount')
        .eq('round_id', roundId)
        .order('created_at', { ascending: true });
      if (!byPlayer.error && byPlayer.data) {
        rows = byPlayer.data as BetRow[];
      } else {
        const byUser = await supabase
          .from('game_bets')
          .select('id, user_id, bet_option, amount')
          .eq('round_id', roundId)
          .order('created_at', { ascending: true });
        if (!byUser.error && byUser.data) {
          rows = byUser.data as BetRow[];
        }
      }
    }
    // Keep optimistic chips/pots if DB cannot be read (do not wipe).
    if (this.destroyed || rows == null) return;

    const nextAll: Record<string, number> = {};
    const nextMine: Record<string, number> = {};
    const chips: Record<string, TableChip[]> = {};
    const betByUser = new Map<string, number>();
    const mineIndexByOpt: Record<string, number> = {};

    for (const row of rows) {
      const opt = row.bet_option as string | null;
      if (!opt) continue;
      const amount = Number(row.amount) || 0;
      if (amount <= 0) continue;
      nextAll[opt] = (nextAll[opt] || 0) + amount;
      const uid =
        (row.player_id as string | null) ||
        (row.user_id as string | null) ||
        null;
      if (uid) {
        betByUser.set(uid, (betByUser.get(uid) || 0) + amount);
      }
      const isMine = !!uid && uid === this.userId;
      if (isMine) {
        nextMine[opt] = (nextMine[opt] || 0) + amount;
      }
      const list = chips[opt] || (chips[opt] = []);
      // Expand e.g. 20K → twenty 1K coins so piles match what the player placed.
      const denoms = expandAmountToChipDenoms(amount, 24 - list.length);
      for (const pieceAmt of denoms) {
        if (list.length >= 24) break;
        let id: string;
        if (isMine) {
          const idx = mineIndexByOpt[opt] || 0;
          mineIndexByOpt[opt] = idx + 1;
          // Same key shape as pushOptimisticChip → no React remount blink.
          id = `mine-${opt}-${idx}-${pieceAmt}`;
        } else {
          id = String(
            row.id != null
              ? `${row.id}-${list.length}-${pieceAmt}`
              : `other-${opt}-${list.length}-${pieceAmt}`,
          );
        }
        list.push({
          id,
          amount: pieceAmt,
          src: chipSrcForAmount(pieceAmt),
          userId: uid,
        });
      }
    }

    // Keep optimistic local bets if server hasn't caught up yet.
    const mergedMine = { ...nextMine };
    for (const [opt, amt] of Object.entries(this.currentBets)) {
      mergedMine[opt] = Math.max(mergedMine[opt] || 0, amt || 0);
    }
    // During reveal, never drop below the frozen spin snapshot.
    for (const [opt, amt] of Object.entries(this.spinBetsSnapshot)) {
      mergedMine[opt] = Math.max(mergedMine[opt] || 0, amt || 0);
    }
    for (const [opt, localList] of Object.entries(this.tableChips)) {
      const localMine = localList.filter((c) => c.userId === this.userId);
      const localMineTotal = localMine.reduce((s, c) => s + c.amount, 0);
      const serverMineTotal = (chips[opt] || [])
        .filter((c) => c.userId === this.userId)
        .reduce((s, c) => s + c.amount, 0);
      if (localMineTotal > serverMineTotal) {
        let gap = localMineTotal - serverMineTotal;
        const existingIds = new Set((chips[opt] || []).map((c) => c.id));
        for (let i = localMine.length - 1; i >= 0 && gap > 0; i--) {
          const piece = localMine[i];
          if (gap >= piece.amount && !existingIds.has(piece.id)) {
            chips[opt] = [...(chips[opt] || []), piece].slice(-24);
            existingIds.add(piece.id);
            gap -= piece.amount;
          } else if (gap >= piece.amount && existingIds.has(piece.id)) {
            gap -= piece.amount;
          }
        }
      }
    }
    const mergedAll = { ...nextAll };
    for (const [opt, amt] of Object.entries(mergedMine)) {
      mergedAll[opt] = Math.max(mergedAll[opt] || 0, amt || 0);
    }

    this.allBets = mergedAll;
    this.currentBets = mergedMine;
    // Always keep the richer pile — empty/partial hydrate must not erase
    // optimistic 10K chips a few seconds after the tap.
    const kept: Record<string, TableChip[]> = { ...chips };
    for (const [opt, localList] of Object.entries(this.tableChips)) {
      const localTotal = (localList || []).reduce((s, c) => s + c.amount, 0);
      const keptTotal = (kept[opt] || []).reduce((s, c) => s + c.amount, 0);
      if (
        (localList?.length || 0) > (kept[opt]?.length || 0) ||
        localTotal > keptTotal
      ) {
        kept[opt] = localList;
      }
    }
    this.tableChips = kept;
    this.emit('bets', { ...this.currentBets });
    this.emitOptionPots();
    this.emitTableChips();

    const userIds = [...betByUser.keys()].slice(0, 12);
    if (userIds.length === 0) {
      // Still show self if we have optimistic bets.
      if (this.userId && Object.values(mergedMine).some((v) => v > 0)) {
        const total = Object.values(mergedMine).reduce((a, b) => a + b, 0);
        this.liveBettors = [
          {
            userId: this.userId,
            name: 'You',
            avatar: resolveAvatarUrl(null, this.userId),
            win: total,
          },
        ];
        this.emitLiveBettors();
      }
      return;
    }

    const userMap = await this.loadSeats(userIds);
    if (this.destroyed) return;

    const ordered = [...betByUser.entries()].sort((a, b) => b[1] - a[1]);
    this.liveBettors = ordered.slice(0, 8).map(([userId, total]) => {
      const u = userMap.get(userId);
      return {
        userId,
        name:
          userId === this.userId
            ? 'You'
            : seatDisplayName(u?.username, 'Player'),
        avatar: resolveAvatarUrl(u?.avatar_url, userId),
        win: total,
        balance: u?.coins,
      };
    });
    this.emitLiveBettors();
  }

  private async refreshProfit() {
    if (!this.userId || !this.gameId) return;
    // Gateway bets are keyed by player_id (this legacy query uses user_id) and
    // this HUD has no Today field — skip the request for tenant players.
    if (usingApiKeyAuth() || this.tenantPlayer) return;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const supabase = await getSupabase();
    const { data } = await supabase
      .from('game_bets')
      .select('amount, payout_amount, game_rounds!inner(game_id)')
      .eq('user_id', this.userId)
      .eq('game_rounds.game_id', this.gameId)
      .gte('created_at', today.toISOString());
    if (data) {
      this.todayProfit = data.reduce(
        (acc, b) => acc + (b.payout_amount || 0) - b.amount,
        0,
      );
      this.emit('profit', this.todayProfit);
    }
  }

  private seedClockFromRound(round: GameRound | null) {
    if (!round || round.status !== 'betting') return;
    const ends = round.betting_ends_at || round.round_ends_at;
    if (!ends) return;
    this.endsAtMs = new Date(ends).getTime();
  }

  private startCountdownLoop() {
    this.countdownTimer = setInterval(() => {
      if (this.endsAtMs == null) {
        this.lastCountdown = 0;
        this.emit('countdown', 0);
        // Stuck in spinning with no reveal — keep polling for phase changes.
        if (
          this.currentRound?.status === 'spinning' &&
          !this.isSpinning &&
          this.spinningForRound !== this.currentRound.id
        ) {
          void this.pollRoundFromDb();
        }
        return;
      }
      const nowAligned = Date.now() - this.skewMs;
      const sec = Math.max(0, Math.ceil((this.endsAtMs - nowAligned) / 1000));
      this.lastCountdown = sec;
      this.emit('countdown', sec);
      // Freeze stakes/balance the moment the guessing clock locks — before cards.
      if (sec <= 3 && this.currentRound?.status === 'betting') {
        this.freezeBetsForReveal();
      }
      // Clock is 00 — don't wait on cron before the win cards flip.
      if (sec <= 0 && this.currentRound?.status === 'betting' && this.currentRound.id) {
        void this.pullSpinNow(this.currentRound.id);
      }
      // Near lock / at zero — refresh so HUD doesn't keep accepting taps.
      if (
        sec <= 2 &&
        this.currentRound?.status === 'betting' &&
        !this.isSpinning
      ) {
        void this.pollRoundFromDb();
      }
    }, 250);
  }

  private async subscribeBalance() {
    if (!this.userId) return;
    const supabase = await getSupabase();
    if (this.destroyed) return;
    this.balanceChannel = supabase
      .channel(`teen_patti_phaser_user_${this.userId}`)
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
          if (typeof coins !== 'number') return;
          if (getBetsInFlight() > 0) return;
          // Don't let a stale high wallet undo open stakes mid-reveal.
          if (this.stakedTotal() > 0 && coins > this.balance) return;
          this.balanceEpoch += 1;
          this.balance = this.clampBalance(coins);
          this.emit('balance', this.balance);
        },
      )
      .subscribe();
  }

  private connectSocket() {
    if (!this.gameId) return;
    const slug = GAME_SLUG;
    const token = getAuthTokenFromUrl();
    const socket = getGameSocket(token);

    const onConnect = async () => {
      this.socketConnected = true;
      this.emit('socket', true);
      const res = await joinGameRoom(socket, slug);
      if (!res.ok) {
        console.warn('[gameSocket] join failed:', res.error);
      }
    };
    const onDisconnect = () => {
      this.socketConnected = false;
      this.emit('socket', false);
    };
    const onSnapshot = (snap: GameLiveSnapshot) =>
      this.applySocketSnapshot(snap, true);
    const onEvent = (snap: GameLiveSnapshot) =>
      this.applySocketSnapshot(snap, false);
    const onConnectError = (err: Error) => {
      this.socketConnected = false;
      this.emit('socket', false);
      console.warn('[gameSocket] connect_error:', err?.message || err);
    };

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('connect_error', onConnectError);
    socket.on('game:snapshot', onSnapshot);
    socket.on('game:event', onEvent);

    if (socket.connected) void onConnect();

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

    void this.pollRoundFromDb();
    // Always poll — socket can be "connected" but miss teen_patti phase
    // fan-out (or publish stale/empty). DB is source of truth for status.
    this.roundPollTimer = setInterval(() => {
      if (this.destroyed || document.hidden) return;
      // Socket rooms are per config+tenant, so while it is connected this poll
      // is only a safety net (phase edges still poll: countdown ≤2s, stuck
      // spin, new round id from socket).
      if (this.socketConnected && Date.now() - this.lastDbPollAt < 5000) return;
      void this.pollRoundFromDb();
    }, 1200);

    // Supabase realtime is the legacy (no API key) path only.
    if (usingApiKeyAuth() || this.tenantPlayer) return;
    void getSupabase().then((supabase) => {
      if (this.destroyed) return;
      this.roundsChannel = supabase
      .channel(`teen_patti_phaser_rounds_${this.gameId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'game_rounds',
          filter: `game_id=eq.${this.gameId}`,
        },
        (payload) => {
          const row = (payload.new || payload.old) as GameRound | undefined;
          if (!row?.id) return;
          if (payload.eventType === 'DELETE') return;
          this.applyLiveRound(row as GameRound, true);
        },
      )
      .subscribe();
    });
  }

  /** Clock hit 00 while the server is still betting — flip the round now. */
  private pullSpinNow(roundId: string) {
    if (this.destroyed || this.isSpinning || this.spinningForRound === roundId) return;
    // Read the round immediately. Tick runs beside it so the cards are not
    // stuck behind a slow POST.
    void this.pollRoundFromDb();
    if (this.tickInFlight || Date.now() - this.tickAt < 900) return;
    this.tickAt = Date.now();
    this.tickInFlight = true;
    void tickGameRounds(GAME_SLUG)
      .catch(() => {
        // The next poll still picks up the cron flip.
      })
      .finally(() => {
        this.tickInFlight = false;
        if (this.destroyed) return;
        this.lastDbPollAt = 0;
        void this.pollRoundFromDb();
      });
  }

  private async pollRoundFromDb() {
    if (this.destroyed) return;
    const now = Date.now();
    if (now - this.lastDbPollAt < 700) return;
    this.lastDbPollAt = now;

    // Tenant / API-key players: always use gateway round (tenant-aware).
    // Raw Supabase by game_id alone can latch onto another tenant's stream
    // when dual teen_patti configs / shared global rounds exist.
    if (usingApiKeyAuth() || this.tenantPlayer) {
      const res = await fetchGameRound(GAME_SLUG);
      if (!res.ok || this.destroyed) return;
      if (res.data.game_id) this.gameId = res.data.game_id;
      if (res.data.server_now) {
        const serverMs = new Date(res.data.server_now).getTime();
        if (Number.isFinite(serverMs)) this.skewMs = Date.now() - serverMs;
      }
      if (!res.data.round) return;
      this.applyLiveRound(res.data.round as unknown as GameRound, false);
      return;
    }

    if (!this.gameId) return;
    const supabase = await getSupabase();
    const { data, error } = await supabase
      .from('game_rounds')
      .select(
        'id, status, winner_result, winner_user_id, betting_ends_at, spinning_ends_at, round_ends_at, round_number, game_id, pot, boot_amount',
      )
      .eq('game_id', this.gameId)
      .neq('status', 'finished')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (this.destroyed) return;
    if (error) {
      console.warn('[teen_patti] poll failed:', error.message);
      return;
    }
    if (!data) return;
    this.applyLiveRound(data as GameRound, false);
  }

  /** Prefer newer rounds so stale socket snapshots cannot rewind the clock. */
  private roundRank(round: GameRound): number {
    const t = Date.parse(
      round.betting_ends_at ||
        round.spinning_ends_at ||
        round.round_ends_at ||
        '',
    );
    return Number.isFinite(t) ? t : 0;
  }

  private shouldAcceptRound(round: GameRound): boolean {
    if (!this.currentRound?.id) return true;
    if (round.id === this.currentRound.id) return true;
    return this.roundRank(round) >= this.roundRank(this.currentRound);
  }

  private applySocketSnapshot(snap: GameLiveSnapshot, force = false) {
    if (!snap || snap.empty) return;
    const seq = Number(snap.seq || 0);
    if (!force && seq > 0 && seq <= this.lastSeq) return;
    if (seq > 0) this.lastSeq = seq;

    const key = phaseKey(snap);
    if (!force && key === this.lastPhaseKey) return;

    if (snap.server_now) {
      const serverMs = new Date(snap.server_now).getTime();
      if (Number.isFinite(serverMs)) {
        this.skewMs = Date.now() - serverMs;
      }
    }

    const round = snapshotToRound(snap);
    if (!round) return;

    // Socket room is slug-only — with dual teen_patti configs it can push a
    // foreign stream. For tenant players, only update the *same* round_id from
    // socket; new round_ids must come from tenant-aware poll.
    if (
      (usingApiKeyAuth() || this.tenantPlayer) &&
      this.currentRound?.id &&
      round.id !== this.currentRound.id
    ) {
      void this.pollRoundFromDb();
      return;
    }

    this.applyLiveRound(
      {
        ...round,
        status: round.status ?? null,
        // Socket snapshots carry no game_id; keep the config we resolved.
        game_id: this.gameId || this.currentRound?.game_id || null,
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
    if (!this.shouldAcceptRound(round)) return;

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
      // Same spinning snapshot again — still try reveal if we never started.
      if (
        round.status === 'spinning' &&
        round.winner_result &&
        this.spinningForRound !== round.id
      ) {
        this.onSpinningPhase(round);
      }
      return;
    }
    this.lastPhaseKey = key;

    const ends =
      round.status === 'betting'
        ? round.betting_ends_at || round.round_ends_at
        : null;
    this.endsAtMs = ends ? new Date(ends).getTime() : null;
    if (round.status !== 'betting') {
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

    if (round.status === 'betting') {
      this.seedClockFromRound(round);
      if (statusChanged && !isHydrate) {
        this.onBettingPhase();
      }
    } else if (round.status === 'spinning') {
      // Always attempt reveal (including first hydrate mid-spin).
      this.onSpinningPhase(round);
    }
  }

  private clearRevealTimer() {
    if (this.revealTimer) {
      clearTimeout(this.revealTimer);
      this.revealTimer = null;
    }
  }

  private localBetsForRound(): Record<string, number> {
    if (Object.keys(this.spinBetsSnapshot).length > 0) {
      return this.spinBetsSnapshot;
    }
    if (Object.keys(this.currentBets).length > 0) return this.currentBets;
    return {};
  }

  /** payout_amount defaults to 0 in DB — only trust it when > 0. */
  private rowWinAmount(
    row: {
      is_win?: boolean | null;
      payout_amount?: number | string | null;
      amount?: number | string | null;
      bet_option?: string | null;
    },
    winnerId: string,
    mult: number,
  ): number {
    const payout = Number(row.payout_amount);
    if (row.is_win && Number.isFinite(payout) && payout > 0) return payout;
    if (row.bet_option === winnerId) {
      return payoutFor(Number(row.amount) || 0, mult);
    }
    return 0;
  }

  /** Prefer server payout for this player; fall back to bet×mult. */
  private async fetchOwnWinCoins(
    roundId: string,
    winnerId: string,
    fallbackBet: number,
    mult: number,
  ): Promise<number> {
    const fallback = payoutFor(fallbackBet, mult);
    if (!this.userId) return fallback;
    try {
      let rows: {
        amount?: number | string | null;
        payout_amount?: number | string | null;
        is_win?: boolean | null;
        bet_option?: string | null;
      }[] = [];
      const supabase = await getSupabase();
      const byPlayer = await supabase
        .from('game_bets')
        .select('amount, payout_amount, is_win, bet_option')
        .eq('round_id', roundId)
        .eq('player_id', this.userId);
      if (!byPlayer.error && byPlayer.data?.length) {
        rows = byPlayer.data;
      } else {
        const byUser = await supabase
          .from('game_bets')
          .select('amount, payout_amount, is_win, bet_option')
          .eq('round_id', roundId)
          .eq('user_id', this.userId);
        rows = byUser.data || [];
      }
      let sum = 0;
      let sawPayout = false;
      for (const row of rows) {
        const w = this.rowWinAmount(row, winnerId, mult);
        if (row.is_win && Number(row.payout_amount) > 0) sawPayout = true;
        sum += w;
      }
      if (sawPayout || sum > 0) return sum;
    } catch {
      // fall through
    }
    return fallback;
  }

  private onBettingPhase() {
    // Overlapping next-betting while cards/frame still animating — defer wipe.
    if (this.isSpinning || this.revealTimer || Date.now() < this.settleHoldUntil) {
      this.pendingBettingPhase = true;
      if (this.bettingHoldTimer) clearTimeout(this.bettingHoldTimer);
      const wait = Math.max(200, this.settleHoldUntil - Date.now());
      this.bettingHoldTimer = setTimeout(() => {
        this.bettingHoldTimer = null;
        if (this.destroyed || !this.pendingBettingPhase) return;
        if (this.isSpinning || this.revealTimer || Date.now() < this.settleHoldUntil) {
          this.onBettingPhase();
          return;
        }
        this.applyBettingPhase();
      }, wait);
      return;
    }
    this.applyBettingPhase();
  }

  private applyBettingPhase() {
    this.pendingBettingPhase = false;
    if (this.bettingHoldTimer) {
      clearTimeout(this.bettingHoldTimer);
      this.bettingHoldTimer = null;
    }
    this.spinningForRound = null;
    this.clearRevealTimer();
    this.isSpinning = false;
    this.spinBetsSnapshot = {};
    this.betsLocked = false;
    this.balanceCap = null;

    if (this.lastWinner) {
      this.history = [...this.history.slice(-9), this.lastWinner];
      this.emit('history', [...this.history]);
    }

    void this.refreshProfit();
    // Keep floor through pending merchant credit — never flash a pre-payout dip.
    void this.refreshBalance({ force: true, floor: true });

    const curId = this.currentRound?.id || null;
    // Deferred reset (previous reveal ran into this round): bets the player
    // already placed in THIS betting round must stay on the table.
    const keepThisRound =
      !!curId &&
      this.betRoundId === curId &&
      this.currentRound?.status === 'betting' &&
      Object.keys(this.currentBets).length > 0;
    if (keepThisRound) {
      // HUD wipes its table on bettingCleared — re-sync right after it.
      this.emit('bettingCleared', undefined as void);
      this.emit('bets', { ...this.currentBets });
      this.emitOptionPots();
      this.emitTableChips();
      this.emitLiveBettors();
    } else {
      if (Object.keys(this.currentBets).length > 0) {
        this.lastPlacedBets = { ...this.currentBets };
      }
      this.currentBets = {};
      this.allBets = {};
      this.betRoundId = curId;
      this.emit('bets', {});
      this.emitOptionPots();
      this.clearTableVisuals();
      this.emit('bettingCleared', undefined as void);
    }
    this.startBetsPoll();

    window.setTimeout(() => {
      this.emit('startBetting', undefined as void);
      this.playSound('start_betting.mp3');
    }, 400);
  }

  private onSpinningPhase(round: {
    id: string;
    winner_result?: string | null;
    spinning_ends_at?: string | null;
    betting_ends_at?: string | null;
  }) {
    if (round.winner_result && round.id) {
      this.triggerSpin(round.winner_result, round.id, round);
    }
  }

  private triggerSpin(
    winnerId: string,
    roundId: string,
    roundMeta?: {
      spinning_ends_at?: string | null;
      betting_ends_at?: string | null;
    },
  ) {
    if (this.spinningForRound === roundId) return;
    this.spinningForRound = roundId;
    this.spinCompleteForRound = null;
    this.clearRevealTimer();

    // Freeze stakes (may already be frozen at countdown lock).
    this.freezeBetsForReveal();
    if (Object.keys(this.spinBetsSnapshot).length === 0) {
      this.spinBetsSnapshot = { ...this.currentBets };
      if (Object.keys(this.spinBetsSnapshot).length > 0) {
        this.lastPlacedBets = { ...this.spinBetsSnapshot };
      }
    }
    // Keep HUD You/POT stable through reveal (ignore late bet undos).
    if (Object.keys(this.spinBetsSnapshot).length > 0) {
      this.emit('bets', { ...this.spinBetsSnapshot });
    }

    const resolved = resolveWinnerOptionId(winnerId);
    if (!resolved) {
      console.warn('[TeenPatti] unresolved winner_result', winnerId);
      this.isSpinning = false;
      this.spinningForRound = null;
      return;
    }
    const winIdx = BET_OPTIONS.findIndex((o) => o.id === resolved);
    this.isSpinning = true;

    const now = Date.now();
    const spinningEndsAt = roundMeta?.spinning_ends_at
      ? Date.parse(roundMeta.spinning_ends_at)
      : NaN;
    // Always start the reveal clock at "now" for a live spinStart.
    // Mid-join seek is handled separately on `ready` hydrate — inferring a
    // past start here skips flips + gold frame when the poll/socket is late.
    const spinningStartedAt = now;
    // Align settlement with shared reveal timeline (RESULT → WINNER_HIGHLIGHT).
    const SETTLEMENT_AT_MS = settlementAtMs();
    // Hold table wipe through the short gold-frame window.
    const CELEBRATION_HOLD_MS = 1600;

    this.emit('spinStart', {
      winnerId: resolved,
      roundId,
      winIndex: winIdx < 0 ? 0 : winIdx,
      spinningStartedAt,
      spinningEndsAt: Number.isFinite(spinningEndsAt) ? spinningEndsAt : null,
    });
    this.playSound('/fruit-party/sounds/spin_start.mp3');

    const topPromise = this.fetchTopWinners(roundId, resolved);
    const settleRoundId = roundId;

    const finish = () => {
      void (async () => {
        if (this.destroyed) return;
        if (this.spinCompleteForRound === settleRoundId) return;
        this.spinCompleteForRound = settleRoundId;
        this.revealTimer = null;
        this.lastWinner = resolved;
        this.isSpinning = false;
        this.settleHoldUntil = Date.now() + CELEBRATION_HOLD_MS;

        const winningItem = optionById(resolved);
        const mult = winningItem?.multiplier || 0;
        const stakeSource = this.localBetsForRound();
        const userBetOnWinner = stakeSource[resolved] || 0;
        const stakedTotal = Object.values(stakeSource).reduce(
          (s, n) => s + (n || 0),
          0,
        );
        // Credit on time even if the bets read is slow: bet×mult is what the
        // server pays (FLOOR(amount × mult) per bet; chips are 1K multiples).
        let winCoins = await withTimeout(
          this.fetchOwnWinCoins(settleRoundId, resolved, userBetOnWinner, mult),
          400,
          payoutFor(userBetOnWinner, mult),
        );
        // If server row not ready yet, keep local estimate for bettors.
        if (winCoins <= 0 && userBetOnWinner > 0) {
          winCoins = payoutFor(userBetOnWinner, mult);
        }

        if (winCoins > 0) {
          this.playSound('win.mp3');
          reportGameWin({
            gameSlug: GAME_SLUG,
            gameName: GAME_NAME,
            winCoins,
            multiplier: winningItem?.multiplier || 1,
            betAmount: userBetOnWinner,
          });
          this.balanceEpoch += 1;
          // Late reveal (next round already open) → server balance may already
          // include payout; adding again would double-count.
          if (this.currentRound?.id === settleRoundId) {
            this.balance += winCoins;
            this.balanceFloor = this.balance;
            if (this.balanceCap != null) this.balanceCap += winCoins;
            this.emit('balance', this.balance);
          }
          if (this.userId) {
            window.setTimeout(() => {
              if (this.destroyed) return;
              void this.refreshBalance({ floor: true });
            }, 2200);
            window.setTimeout(() => {
              if (this.destroyed) return;
              void this.refreshBalance({ floor: true });
            }, 5000);
          }
        } else if (stakedTotal > 0) {
          this.playSound('/fruit-party/sounds/spin_tick.mp3');
          if (this.userId) {
            window.setTimeout(() => {
              if (this.destroyed) return;
              void this.refreshBalance({ force: true });
            }, 1200);
          }
        }

        const topWinners = await withTimeout(topPromise, 400, [] as RoundTopWinner[]);

        if (this.destroyed) return;
        this.emit('spinComplete', {
          winnerId: resolved,
          winCoins,
          userBetOnWinner,
          topWinners,
        });

        if (this.pendingBettingPhase && Date.now() >= this.settleHoldUntil) {
          this.applyBettingPhase();
        }
      })();
    };

    this.revealTimer = setTimeout(finish, SETTLEMENT_AT_MS);
  }

  /**
   * Balance leaderboard for the Ranking popup (top coins on this tenant).
   * Always includes the current player when known.
   */
  async loadRankingBoard(): Promise<RoundTopWinner[]> {
    try {
      if (usingApiKeyAuth() || this.tenantPlayer) {
        const res = await fetchBalanceRank(GAME_SLUG, 6);
        if (res.ok && Array.isArray(res.data.rows) && res.data.rows.length) {
          return res.data.rows.map((r) => ({
            userId: r.playerId,
            name: seatDisplayName(r.username, 'Player'),
            avatar: resolveAvatarUrl(r.avatarUrl, r.playerId),
            win: r.coins,
            balance: r.coins,
          }));
        }
      }
    } catch (e) {
      console.warn('[teen_patti] loadRankingBoard', e);
    }

    // Fallback: at least show the current player so the list is never empty.
    if (this.userId) {
      return [
        {
          userId: this.userId,
          name: 'You',
          avatar: resolveAvatarUrl(null, this.userId),
          win: this.balance,
          balance: this.balance,
        },
      ];
    }
    return [];
  }

  /**
   * Names/avatars/coins for seat ids. Tenant players live in `players`
   * (anon may read only id/username/avatar_url/coins); legacy users in `users`.
   * Cached ~20 s so the 2 s bets poll does not refetch the same seats.
   */
  private async loadSeats(ids: string[]) {
    const map = new Map<
      string,
      { username: string | null; avatar_url: string | null; coins: number }
    >();
    const now = Date.now();
    const need: string[] = [];
    for (const id of ids) {
      const hit = this.seatCache.get(id);
      if (hit && now - hit.at < 20_000) map.set(id, hit);
      else need.push(id);
    }
    if (!need.length) return map;
    const supabase = await getSupabase();
    const tables =
      usingApiKeyAuth() || this.tenantPlayer ? ['players'] : ['users', 'players'];
    for (const table of tables) {
      const missing = need.filter((id) => !map.has(id));
      if (!missing.length) break;
      const { data } = await supabase
        .from(table)
        .select('id, username, avatar_url, coins')
        .in('id', missing);
      for (const row of data || []) {
        const seat = {
          username: (row.username as string | null) ?? null,
          avatar_url: (row.avatar_url as string | null) ?? null,
          coins: Number(row.coins) || 0,
        };
        map.set(row.id as string, seat);
        this.seatCache.set(row.id as string, { ...seat, at: now });
      }
    }
    return map;
  }

  /** Top winners on the winning party (by payout / bet×mult). */
  private async fetchTopWinners(
    roundId: string,
    winnerId: string,
  ): Promise<RoundTopWinner[]> {
    const mult = optionById(winnerId)?.multiplier || 2.85;
    type WinRow = {
      player_id?: string | null;
      user_id?: string | null;
      amount?: number | string | null;
      payout_amount?: number | string | null;
      is_win?: boolean | null;
    };
    let winBets: WinRow[] = [];
    const supabase = await getSupabase();
    {
      const byPlayer = await supabase
        .from('game_bets')
        .select('player_id, amount')
        .eq('round_id', roundId)
        .eq('bet_option', winnerId);
      if (!byPlayer.error && byPlayer.data) {
        winBets = byPlayer.data as WinRow[];
      } else {
        const byUser = await supabase
          .from('game_bets')
          .select('user_id, amount, payout_amount, is_win')
          .eq('round_id', roundId)
          .eq('bet_option', winnerId);
        winBets = (byUser.data || []) as WinRow[];
      }
    }

    const byUser = new Map<string, number>();
    for (const row of winBets) {
      const uid =
        (row.player_id as string | null) ||
        (row.user_id as string | null) ||
        null;
      if (!uid) continue;
      const amount = Number(row.amount) || 0;
      const win =
        row.is_win && row.payout_amount != null
          ? Number(row.payout_amount) || 0
          : payoutFor(amount, mult);
      byUser.set(uid, (byUser.get(uid) || 0) + win);
    }

    const ranked = [...byUser.entries()]
      .map(([userId, win]) => ({ userId, win }))
      .sort((a, b) => b.win - a.win)
      .slice(0, 6);

    if (ranked.length === 0) return [];

    const userMap = await this.loadSeats(ranked.map((r) => r.userId));

    return ranked.map((r) => {
      const u = userMap.get(r.userId);
      return {
        userId: r.userId,
        name:
          r.userId === this.userId
            ? 'You'
            : seatDisplayName(u?.username, 'Player'),
        avatar: resolveAvatarUrl(u?.avatar_url, r.userId),
        win: r.win,
        balance: u?.coins,
      };
    });
  }
}
