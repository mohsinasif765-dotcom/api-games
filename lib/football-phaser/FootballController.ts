import { getAuthUser, supabase } from '@/lib/supabase';
import { gamePlayerProfile } from '@/lib/gamePlayerProfile';
import { placeBetUnified } from '@/lib/placeBet';
import { applyWebViewAccessToken } from '@/lib/webview-auth';
import {
  bootstrapPlayerSession,
  usingApiKeyAuth,
} from '@/lib/bootstrapPlayerSession';
import {
  fetchGameRound,
  fetchRecentResults,
  fetchRoundRank,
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
} from '@/lib/gameGateway';
import { reportGameWin } from '@/lib/flutter-bridge';
import { fetchUserCoins } from '@/lib/applyWinBalance';
import { parseBetRpcError } from '@/lib/betOptionCap';
import {
  startSmoothBoardSpin,
  type SmoothBoardSpinHandle,
} from '@/lib/smoothBoardSpin';
import {
  GAME_NAME,
  GAME_SLUG,
  teamById,
  pickWinSegmentIndex,
} from './config';

/**
 * Background loop: background-sound.wav with its tail crossfaded into its
 * head (0.3 s), so the seam can't be heard. The file holds 3 copies; only the
 * middle one loops, away from MP3 encoder edge artefacts.
 */
const BG_MUSIC_URL = '/sounds/football/bg-loop.mp3';
const BG_MUSIC_LOOP_SECS = 124803 / 44100;
const BG_MUSIC_VOLUME = 0.7;
/** ready-go.mp3: "stop selection" 0–0.85 s, "ready" 1.1 s, "go" 2.3 s. */
export const SPIN_INTRO_MS = 2300;
export const SPIN_READY_AT_MS = 1100;
/** Wheel run after "Go"; intro + run = 9 s, inside the 12 s spin phase. */
const SPIN_RUN_MS = 6700;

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

type Listener<T = unknown> = (payload: T) => void;

export type ControllerEvents = {
  ready: {
    userId: string | null;
    playerProfile: ReturnType<typeof gamePlayerProfile> | null;
    gameId: string | null;
    balance: number;
    history: string[];
    todayProfit: number;
    round: GameRound | null;
  };
  balance: number;
  profit: number;
  bets: { current: Record<string, number>; all: Record<string, number> };
  round: GameRound | null;
  countdown: number;
  socket: boolean;
  toast: string;
  muted: boolean;
  selectedChip: number;
  ping: number;
  startBetting: void;
  /** intro: the STOP → Ready → Go sequence plays first (wheel waits for Go). */
  spinStart: { winnerId: string; roundId: string; intro: boolean };
  spinIndex: number;
  spinComplete: {
    roundId: string;
    winnerId: string;
    winCoins: number;
    userBetOnWinner: number;
  };
  history: string[];
  bettingCleared: void;
  loadProgress: number;
  betPlaced: { optionId: string; amount: number };
  /** REPEAT button state may have changed (read canRepeat()). */
  repeatState: void;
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
 * Non-React controller for Football Roulette Phaser + HTML HUD.
 */
export class FootballController {
  private listeners = new Map<string, Set<Listener>>();

  userId: string | null = null;
  playerProfile: ReturnType<typeof gamePlayerProfile> | null = null;
  gameId: string | null = null;
  balance = 0;
  todayProfit = 0;
  currentBets: Record<string, number> = {};
  /** Room totals per option (all players). */
  allBets: Record<string, number> = {};
  currentRound: GameRound | null = null;
  history: string[] = [];
  selectedChip = 200;
  isMuted = false;
  pingMs = 12;
  socketConnected = false;
  isSpinning = false;
  private lastCountdownSec = 0;
  /** Round the last-3-seconds cue already played for. */
  private selectionCueRound: string | null = null;
  /** Previous round bets for REPEAT (kept across reloads). */
  lastPlacedBets: Record<string, number> = {};
  /** Round REPEAT was already used in (one tap per round). */
  repeatedRound: string | null = null;
  private repeating = false;

  private destroyed = false;
  private lastWinner: string | null = null;
  /** Round lastWinner belongs to, and the last round added to the strip. */
  private lastWinnerRound: string | null = null;
  private historyRound: string | null = null;
  private historySyncTimer: ReturnType<typeof setTimeout> | null = null;
  private spinningForRound: string | null = null;
  /** Prevents duplicate win popup / balance credit for the same round. */
  private spinCompleteForRound: string | null = null;
  private spinHandle: SmoothBoardSpinHandle | null = null;
  private spinIntroTimer: ReturnType<typeof setTimeout> | null = null;
  private pageJustLoaded = true;
  private tickAudio: HTMLAudioElement | null = null;
  private chipSelectAudio: HTMLAudioElement | null = null;
  private spinTickAudio: HTMLAudioElement | null = null;
  private audioUnlocked = false;
  /** Background loop (Web Audio: gapless, unlike <audio loop>). */
  private musicCtx: AudioContext | null = null;
  private musicGain: GainNode | null = null;
  private musicSrc: AudioBufferSourceNode | null = null;
  private musicBuf: Promise<{ buffer: AudioBuffer; start: number } | null> | null = null;
  private musicWanted = false;
  /**
   * Any touch tries to start the music. Touch pointerdown is not a user
   * activation (pointerup / touchend / click are), so listen to all of them
   * until the AudioContext really runs.
   */
  private onFirstPointer = () => {
    this.unlockAudio();
    if (this.musicCtx?.state === 'running' && this.musicSrc) this.removeUnlockListeners();
  };
  private static readonly UNLOCK_EVENTS = ['pointerdown', 'pointerup', 'touchend', 'click'] as const;
  private removeUnlockListeners() {
    if (typeof window === 'undefined') return;
    for (const ev of FootballController.UNLOCK_EVENTS) {
      window.removeEventListener(ev, this.onFirstPointer, true);
    }
  }
  private onVisibility = () => {
    if (!document.hidden) this.scheduleHistorySync(300);
    if (!this.musicCtx) return;
    if (document.hidden) void this.musicCtx.suspend().catch(() => {});
    else if (this.musicWanted) void this.musicCtx.resume().catch(() => {});
  };
  private endsAtMs: number | null = null;
  private skewMs = 0;
  private lastSeq = 0;
  private lastStatus: string | null = null;
  private lastRoundId: string | null = null;
  private lastPhaseKey = '';
  private countdownTimer: ReturnType<typeof setInterval> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private roundPollTimer: ReturnType<typeof setInterval> | null = null;
  private betsPollTimer: ReturnType<typeof setInterval> | null = null;
  private loadGraceTimer: ReturnType<typeof setTimeout> | null = null;
  private balanceChannel: ReturnType<typeof supabase.channel> | null = null;
  private roundsChannel: ReturnType<typeof supabase.channel> | null = null;
  private betsChannel: ReturnType<typeof supabase.channel> | null = null;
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
        console.error('[FootballController]', event, e);
      }
    });
  }

  async start() {
    const searchParams = new URLSearchParams(window.location.search);
    const token = searchParams.get('token');

    const session = await bootstrapPlayerSession(GAME_SLUG);
    if (session.apiKey && session.playerId) {
      this.userId = session.playerId;
      this.playerProfile = gamePlayerProfile(
        session.username,
        session.avatarUrl,
        session.playerId,
        'You',
      );
      this.balance = session.balance;
      this.emit('balance', this.balance);
    } else {
      let user = await applyWebViewAccessToken(token);
      if (!user) {
        const {
          data: { user: existing },
        } = await getAuthUser(supabase);
        user = existing;
      }
      if (user) {
        this.userId = user.id;
        const [{ data: profile }] = await Promise.all([
          supabase.from('users').select('username, avatar_url').eq('id', user.id).maybeSingle(),
          this.refreshBalance(),
        ]);
        this.playerProfile = gamePlayerProfile(
          profile?.username,
          profile?.avatar_url,
          user.id,
          'You',
        );
      }
    }

    this.loadRememberedBets();
    let round: GameRound | null = null;

    if (session.gameId) {
      this.gameId = session.gameId;
      // Past winners from /boot: the result strip is full on open.
      if (session.recentResults.length) this.history = session.recentResults.slice(-14);
      if (session.round?.id) {
        round = session.round as unknown as GameRound;
        this.currentRound = round;
        if (session.serverNow) {
          const serverMs = new Date(session.serverNow).getTime();
          if (Number.isFinite(serverMs)) this.skewMs = Date.now() - serverMs;
        }
        this.seedClockFromRound(round);
        this.applyLiveRound(round, true);
      }
    } else {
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

        if (this.userId) await this.refreshProfit();

        const { data: roundData } = await supabase
          .from('game_rounds')
          .select('*')
          .eq('game_id', configData.id)
          .neq('status', 'finished')
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (roundData) {
          round = roundData as GameRound;
          this.currentRound = round;
          this.seedClockFromRound(round);
        }
      }
    }

    if (!usingApiKeyAuth()) this.subscribeBalance();
    // Room pot updates (other players)
    this.subscribeBets();
    // Live phases for everyone (incl. API-key webview)
    this.connectSocket();
    this.startRoundFallback();
    this.startCountdownLoop();
    // Background music starts on the first touch anywhere (autoplay rules).
    for (const ev of FootballController.UNLOCK_EVENTS) {
      window.addEventListener(ev, this.onFirstPointer, true);
    }
    document.addEventListener('visibilitychange', this.onVisibility);
    this.startBetsPoll();
    if (this.currentRound?.id) void this.hydrateRoundBets(this.currentRound.id);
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
      playerProfile: this.playerProfile,
      gameId: this.gameId,
      balance: this.balance,
      history: [...this.history],
      todayProfit: this.todayProfit,
      round,
    });
  }

  destroy() {
    this.destroyed = true;
    this.stopMusic();
    void this.musicCtx?.close().catch(() => {});
    this.musicCtx = null;
    if (typeof window !== 'undefined') {
      this.removeUnlockListeners();
      document.removeEventListener('visibilitychange', this.onVisibility);
    }
    this.spinHandle?.cancel();
    this.spinHandle = null;
    this.clearSpinIntro();
    if (this.historySyncTimer) clearTimeout(this.historySyncTimer);
    if (this.countdownTimer) clearInterval(this.countdownTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    if (this.roundPollTimer) clearInterval(this.roundPollTimer);
    if (this.betsPollTimer) clearInterval(this.betsPollTimer);
    if (this.loadGraceTimer) clearTimeout(this.loadGraceTimer);
    this.socketCleanup?.();
    this.socketCleanup = null;
    if (this.balanceChannel) {
      void supabase.removeChannel(this.balanceChannel);
      this.balanceChannel = null;
    }
    if (this.roundsChannel) {
      void supabase.removeChannel(this.roundsChannel);
      this.roundsChannel = null;
    }
    if (this.betsChannel) {
      void supabase.removeChannel(this.betsChannel);
      this.betsChannel = null;
    }
    this.listeners.clear();
  }

  private emitBets() {
    this.emit('bets', {
      current: { ...this.currentBets },
      all: { ...this.allBets },
    });
  }

  private async hydrateRoundBets(roundId: string) {
    const { data, error } = await supabase
      .from('game_bets')
      .select('bet_option, amount, user_id')
      .eq('round_id', roundId);
    if (error || !data || this.destroyed) return;
    // A slow reply for a round that has since ended must not refill the board.
    if (this.currentRound?.id !== roundId) return;
    const all: Record<string, number> = {};
    const mine: Record<string, number> = {};
    for (const row of data) {
      const opt = row.bet_option as string | null;
      const amt = Number(row.amount) || 0;
      if (!opt || amt <= 0) continue;
      all[opt] = (all[opt] || 0) + amt;
      if (this.userId && row.user_id === this.userId) {
        mine[opt] = (mine[opt] || 0) + amt;
      }
    }
    // Keep optimistic local bets if server hasn't caught up yet
    const mergedMine = { ...mine };
    for (const [opt, amt] of Object.entries(this.currentBets)) {
      mergedMine[opt] = Math.max(mergedMine[opt] || 0, amt);
    }
    const mergedAll = { ...all };
    for (const [opt, amt] of Object.entries(mergedMine)) {
      mergedAll[opt] = Math.max(mergedAll[opt] || 0, amt);
    }
    this.allBets = mergedAll;
    this.currentBets = mergedMine;
    this.emitBets();
  }

  /** Poll room pots while betting so every player sees live totals. */
  private startBetsPoll() {
    this.betsPollTimer = setInterval(() => {
      if (this.destroyed) return;
      const round = this.currentRound;
      if (!round?.id || round.status !== 'betting') return;
      void this.hydrateRoundBets(round.id);
    }, 1200);
  }

  setMuted(muted: boolean) {
    this.isMuted = muted;
    this.emit('muted', muted);
    if (muted) this.stopMusic();
    else if (this.audioUnlocked) this.startMusic();
  }

  private loadMusic(ctx: AudioContext) {
    if (!this.musicBuf) {
      this.musicBuf = fetch(BG_MUSIC_URL)
        .then((r) => r.arrayBuffer())
        .then((ab) => ctx.decodeAudioData(ab))
        .then((buffer) => {
          // Skip the MP3 encoder-delay silence so the loop has no gap.
          const ch = buffer.getChannelData(0);
          const max = Math.min(ch.length, Math.floor(buffer.sampleRate * 0.1));
          let i = 0;
          while (i < max && Math.abs(ch[i]) < 1e-4) i++;
          return { buffer, start: i < max ? i / buffer.sampleRate : 0 };
        })
        .catch(() => {
          this.musicBuf = null;
          return null;
        });
    }
    return this.musicBuf;
  }

  /** Start the background loop (needs a user gesture first on mobile). */
  private startMusic() {
    if (this.isMuted || this.destroyed || typeof window === 'undefined') return;
    if (!this.musicCtx) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      this.musicCtx = new Ctx();
      this.musicGain = this.musicCtx.createGain();
      this.musicGain.gain.value = BG_MUSIC_VOLUME;
      this.musicGain.connect(this.musicCtx.destination);
    }
    const ctx = this.musicCtx;
    this.musicWanted = true;
    // Resume on every gesture: a source may exist on a still-suspended context.
    if (ctx.state !== 'running') void ctx.resume().catch(() => {});
    if (this.musicSrc) return;
    void this.loadMusic(ctx).then((res) => {
      if (!res || !this.musicWanted || this.musicSrc || this.destroyed || !this.musicGain) return;
      const src = ctx.createBufferSource();
      src.buffer = res.buffer;
      src.loop = true;
      src.loopStart = res.start + BG_MUSIC_LOOP_SECS;
      src.loopEnd = Math.min(res.buffer.duration, res.start + 2 * BG_MUSIC_LOOP_SECS);
      src.connect(this.musicGain);
      src.start(0, res.start);
      this.musicSrc = src;
    });
  }

  private stopMusic() {
    this.musicWanted = false;
    try {
      this.musicSrc?.stop();
    } catch {
      /* already stopped */
    }
    this.musicSrc?.disconnect();
    this.musicSrc = null;
  }

  toggleMute() {
    this.setMuted(!this.isMuted);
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
    this.startMusic();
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
      if (this.audioUnlocked) return;
      this.audioUnlocked = true;
      // Warm under user gesture — do NOT pause (that races chip play on mobile).
      const warm = this.chipSelectAudio;
      const prev = warm.volume;
      warm.volume = 0.001;
      void warm
        .play()
        .then(() => {
          warm.volume = prev || 0.55;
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
      // Round voices (start / stop-ready-go / last-3s cue) play loud, as in Bounty Racing.
      audio.volume =
        src.startsWith('/sounds/car/') || src.startsWith('/sounds/football/') ? 0.9 : 0.55;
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

  /** Place last round's bets again, once per betting round. */
  async repeatBets(): Promise<void> {
    this.unlockAudio();
    if (!this.userId) {
      this.toast('Open game from the app to bet');
      return;
    }
    const round = this.currentRound;
    if (!round || round.status !== 'betting' || this.isSpinning) {
      this.toast('Wait for next betting round');
      return;
    }
    if (this.repeating || this.repeatedRound === round.id) return;
    const entries = Object.entries(this.lastPlacedBets).filter(([, a]) => a > 0);
    if (entries.length === 0) {
      this.toast('No previous bets to repeat');
      return;
    }
    const need = entries.reduce((s, [, a]) => s + a, 0);
    if (this.balance < need) {
      this.toast('Not enough coins to repeat');
      return;
    }
    this.repeating = true;
    this.repeatedRound = round.id;
    this.emit('repeatState', undefined as void);
    try {
      // All at once: one by one could run past the betting close.
      const oks = await Promise.all(
        entries.map(([optionId, amount]) => this.placeBetAmount(optionId, amount)),
      );
      // Nothing went through → let the player try again this round.
      if (!oks.some(Boolean) && this.currentRound?.id === round.id) this.repeatedRound = null;
    } finally {
      this.repeating = false;
      this.emit('repeatState', undefined as void);
    }
  }

  /** True when the REPEAT button should be live. */
  canRepeat(): boolean {
    const r = this.currentRound;
    return (
      !!r &&
      r.status === 'betting' &&
      !this.isSpinning &&
      !this.repeating &&
      this.repeatedRound !== r.id &&
      Object.values(this.lastPlacedBets).some((a) => a > 0)
    );
  }

  private repeatKey(): string | null {
    return this.userId ? `fb_repeat_${GAME_SLUG}_${this.userId}` : null;
  }

  /** Save this round's bets for REPEAT (only rounds the player bet in). */
  private rememberBets() {
    const bets = Object.fromEntries(
      Object.entries(this.currentBets).filter(([, a]) => a > 0),
    );
    if (Object.keys(bets).length === 0) return;
    this.lastPlacedBets = bets;
    const key = this.repeatKey();
    if (key) {
      try {
        localStorage.setItem(key, JSON.stringify(bets));
      } catch {
        /* storage full / blocked */
      }
    }
  }

  private loadRememberedBets() {
    const key = this.repeatKey();
    if (!key) return;
    try {
      const raw = localStorage.getItem(key);
      const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
      if (!parsed || typeof parsed !== 'object') return;
      const bets: Record<string, number> = {};
      for (const [k, v] of Object.entries(parsed)) {
        const n = Number(v);
        if (Number.isFinite(n) && n > 0) bets[k] = n;
      }
      this.lastPlacedBets = bets;
    } catch {
      /* ignore */
    }
  }

  /** Refill the result strip from the server (rounds missed while away). */
  private scheduleHistorySync(delayMs: number) {
    if (!usingApiKeyAuth() || this.destroyed) return;
    if (this.historySyncTimer) clearTimeout(this.historySyncTimer);
    this.historySyncTimer = setTimeout(() => {
      this.historySyncTimer = null;
      void this.syncHistory();
    }, delayMs);
  }

  private async syncHistory() {
    const res = await fetchRecentResults(GAME_SLUG);
    if (this.destroyed || !res.ok || !res.data.results?.length) return;
    // Mid-spin the strip must not reveal the winner early.
    if (this.isSpinning || this.currentRound?.status !== 'betting') return;
    const next = res.data.results.slice(0, 14).reverse();
    if (next.join('|') === this.history.join('|')) return;
    this.history = next;
    this.emit('history', [...this.history]);
  }

  async placeBetAmount(optionId: string, amount: number): Promise<boolean> {
    const round = this.currentRound;
    if (!round || round.status !== 'betting' || this.isSpinning || amount <= 0) {
      return false;
    }
    if (this.balance < amount) return false;

    const prevAll = { ...this.allBets };

    this.balance -= amount;
    this.currentBets = {
      ...this.currentBets,
      [optionId]: (this.currentBets[optionId] || 0) + amount,
    };
    this.allBets = {
      ...this.allBets,
      [optionId]: (this.allBets[optionId] || 0) + amount,
    };
    this.emit('balance', this.balance);
    this.emitBets();
    this.emit('betPlaced', { optionId, amount });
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
      console.error('[Football] place_game_bet', error);
      // Undo only this bet; the snapshot would also wipe concurrent bets.
      this.balance += amount;
      this.currentBets = {
        ...this.currentBets,
        [optionId]: Math.max(0, (this.currentBets[optionId] || 0) - amount),
      };
      this.allBets = prevAll;
      this.emit('balance', this.balance);
      this.emitBets();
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
        this.todayProfit = res.data.win - res.data.bet;
        this.emit('profit', this.todayProfit);
      }
      return;
    }
    const today = new Date();
    today.setHours(0, 0, 0, 0);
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
        this.emit('countdown', 0);
        return;
      }
      const nowAligned = Date.now() - this.skewMs;
      const sec = Math.max(0, Math.ceil((this.endsAtMs - nowAligned) / 1000));
      // Last 3 seconds of betting: the "selection" cue (2.8 s, ends at the close).
      const roundId = this.currentRound?.id ?? null;
      if (
        sec === 3 &&
        this.lastCountdownSec > 3 &&
        roundId &&
        this.selectionCueRound !== roundId &&
        this.currentRound?.status === 'betting'
      ) {
        this.selectionCueRound = roundId;
        this.playSound('/sounds/football/selection-3s.mp3');
      }
      this.lastCountdownSec = sec;
      this.emit('countdown', sec);
    }, 200);
  }

  private subscribeBalance() {
    if (!this.userId) return;
    this.balanceChannel = supabase
      .channel(`football_phaser_user_${this.userId}`)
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

  private subscribeBets() {
    if (!this.gameId) return;
    this.betsChannel = supabase
      .channel('football_phaser_bets')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'game_bets' },
        (payload) => {
          const bet = payload.new as {
            round_id?: string;
            bet_option?: string;
            amount?: number;
            user_id?: string;
          };
          if (bet.round_id !== this.currentRound?.id || !bet.bet_option) return;
          const amt = bet.amount || 0;
          if (amt <= 0) return;
          const isSelf = !!this.userId && bet.user_id === this.userId;
          // Own bets already counted optimistically
          if (!isSelf) {
            this.allBets = {
              ...this.allBets,
              [bet.bet_option]: (this.allBets[bet.bet_option] || 0) + amt,
            };
            this.emitBets();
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
    let socketWarnOnce = false;
    const onConnectError = (err: Error) => {
      this.socketConnected = false;
      this.emit('socket', false);
      if (!socketWarnOnce) {
        socketWarnOnce = true;
        console.warn(
          '[gameSocket] connect timed out — polling fallback',
          err?.message || err,
        );
      }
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
    this.roundPollTimer = setInterval(() => {
      if (this.destroyed) return;
      void this.pollRoundFromDb();
    }, 900);

    if (usingApiKeyAuth()) return;

    this.roundsChannel = supabase
      .channel(`football_phaser_rounds_${this.gameId}`)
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
  }

  private async pollRoundFromDb() {
    if (!this.gameId || this.destroyed) return;

    if (usingApiKeyAuth()) {
      const res = await fetchGameRound(GAME_SLUG);
      if (!res.ok || !res.data.round || this.destroyed) return;
      if (res.data.server_now) {
        const serverMs = new Date(res.data.server_now).getTime();
        if (Number.isFinite(serverMs)) this.skewMs = Date.now() - serverMs;
      }
      this.applyLiveRound(res.data.round as unknown as GameRound, false);
      return;
    }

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

    if (snap.server_now) {
      const serverMs = new Date(snap.server_now).getTime();
      if (Number.isFinite(serverMs)) {
        this.skewMs = Date.now() - serverMs;
      }
    }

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
    const interruptedRound = this.spinningForRound;
    const interruptedWinner =
      this.currentRound?.winner_result || this.lastWinner;
    const wasSpinning = this.isSpinning || !!this.spinHandle;

    this.spinHandle?.cancel();
    this.spinHandle = null;
    this.clearSpinIntro();
    this.isSpinning = false;
    this.spinningForRound = null;

    // Next betting started before 9s spin finished → still show popup + credit once.
    if (
      wasSpinning &&
      interruptedRound &&
      interruptedWinner &&
      this.spinCompleteForRound !== interruptedRound
    ) {
      this.finishSpinResult(interruptedWinner, interruptedRound);
    }

    // Add the round just shown once (a skipped spin must not repeat the old
    // winner), then take the server's list as the truth.
    if (this.lastWinner && this.lastWinnerRound && this.lastWinnerRound !== this.historyRound) {
      this.historyRound = this.lastWinnerRound;
      this.history = [...this.history.slice(-13), this.lastWinner];
      this.emit('history', [...this.history]);
    }
    this.scheduleHistorySync(2500);

    void this.refreshProfit();
    void this.refreshBalance();

    this.rememberBets();
    this.currentBets = {};
    this.allBets = {};
    this.emitBets();
    this.emit('bettingCleared', undefined as void);

    window.setTimeout(() => {
      // The HUD plays the start voice with its band (after any result popup).
      this.emit('startBetting', undefined as void);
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
      this.rememberBets();
      this.triggerSpin(round.winner_result, round.id);
    }
  }

  /** Same pattern as Lucky77: bump HUD balance now, reconcile from server after. */
  private finishSpinResult(winnerId: string, roundId: string) {
    if (this.destroyed) return;
    if (this.spinCompleteForRound === roundId) return;
    this.spinCompleteForRound = roundId;
    this.lastWinner = winnerId;
    this.lastWinnerRound = roundId;
    this.isSpinning = false;
    this.spinHandle = null;
    this.playSound('win.mp3');

    const winningItem = teamById(winnerId);
    // Only this round's bets: currentBets is cleared only after this runs (see
    // onBettingPhase). Falling back to the previous round's bets showed a win
    // (popup + balance bump + host report) to players who sat this round out.
    const userBetOnWinner = this.currentBets[winnerId] || 0;
    const mult = winningItem?.multiplier || 0;
    const winCoins = userBetOnWinner * mult;

    if (winCoins > 0) {
      reportGameWin({
        gameSlug: GAME_SLUG,
        gameName: GAME_NAME,
        winCoins,
        multiplier: mult || 1,
        betAmount: userBetOnWinner,
      });
      // Instant HUD bump (Lucky77) — server settle can lag on merchant wallet.
      // Late reveal (next round already open) → the server balance fetched for
      // that round already includes this payout; adding it again would double it.
      if (this.currentRound?.id === roundId) this.balance += winCoins;
      this.emit('balance', this.balance);
      // The server pays this win when the spinning phase ends (just after
      // this reveal); the next betting phase re-syncs the balance. Fetching
      // now would return the pre-settlement balance and take the win away.
    }

    this.emit('spinComplete', {
      roundId,
      winnerId,
      winCoins,
      userBetOnWinner,
    });
  }

  async loadRoundWinners(roundId: string, winnerId: string): Promise<RoundRankRow[]> {
    if (usingApiKeyAuth()) {
      const result = await fetchRoundRank(GAME_SLUG, roundId);
      return result.ok ? result.data.rows : [];
    }
    if (!this.userId) return [];

    const { data: bets } = await supabase
      .from('game_bets')
      .select('user_id, amount, payout_amount, is_win')
      .eq('round_id', roundId)
      .eq('bet_option', winnerId);
    const multiplier = teamById(winnerId)?.multiplier ?? 0;
    const totals = new Map<string, { bet: number; win: number }>();
    for (const row of bets ?? []) {
      if (!row.user_id) continue;
      const total = totals.get(row.user_id) ?? { bet: 0, win: 0 };
      const bet = Number(row.amount) || 0;
      const payout = Number(row.payout_amount) || (row.is_win ? bet * multiplier : 0);
      total.bet += bet;
      total.win += payout;
      totals.set(row.user_id, total);
    }
    const leaders = [...totals.entries()]
      .filter(([, total]) => total.bet > 0 || total.win > 0)
      .sort(([leftId, left], [rightId, right]) =>
        (right.win || right.bet * multiplier) - (left.win || left.bet * multiplier)
        || leftId.localeCompare(rightId),
      )
      .slice(0, 3);
    if (!leaders.length) return [];

    const { data: profiles } = await supabase
      .from('users')
      .select('id, username, avatar_url')
      .in('id', leaders.map(([playerId]) => playerId));
    const profilesById = new Map((profiles ?? []).map((profile) => [profile.id, profile]));
    return leaders.map(([playerId, total], index) => {
      const profile = profilesById.get(playerId);
      return {
        rank: index + 1,
        playerId,
        amount: total.win || total.bet,
        bet: total.bet,
        win: total.win || null,
        username: profile?.username ?? '',
        avatarUrl: profile?.avatar_url ?? null,
      };
    });
  }

  private clearSpinIntro() {
    if (this.spinIntroTimer) clearTimeout(this.spinIntroTimer);
    this.spinIntroTimer = null;
  }

  private triggerSpin(winnerId: string, roundId: string) {
    if (this.spinningForRound === roundId) return;
    this.spinningForRound = roundId;
    this.spinHandle?.cancel();
    this.clearSpinIntro();

    const winIdx = pickWinSegmentIndex(winnerId);
    this.isSpinning = true;

    // Time left in the server's spin phase: the intro only runs if the whole
    // sequence (intro + wheel) still fits, e.g. not when the page opened late.
    const endsRaw =
      this.currentRound?.id === roundId ? this.currentRound.spinning_ends_at : null;
    const endsMs = endsRaw ? new Date(endsRaw).getTime() : NaN;
    const leftMs = Number.isFinite(endsMs)
      ? endsMs - (Date.now() - this.skewMs)
      : Number.POSITIVE_INFINITY;
    const intro = leftMs >= SPIN_INTRO_MS + SPIN_RUN_MS - 500;

    this.emit('spinStart', { winnerId, roundId, intro });

    const run = (durationMs: number) => {
      this.spinHandle = startSmoothBoardSpin({
        optionCount: 16,
        winIndex: winIdx,
        durationMs,
        loops: 4,
        onIndex: (idx) => this.emit('spinIndex', idx),
        onTick: () => this.playSound('spin_tick.mp3'),
        onComplete: () => {
          this.spinHandle = null;
          this.finishSpinResult(winnerId, roundId);
        },
      });
    };

    if (intro) {
      // "Stop selection … ready … go": the wheel starts on "go".
      this.playSound('/sounds/football/ready-go.mp3');
      this.spinIntroTimer = setTimeout(() => {
        this.spinIntroTimer = null;
        if (this.destroyed || this.spinningForRound !== roundId) return;
        run(SPIN_RUN_MS);
      }, SPIN_INTRO_MS);
    } else {
      run(Math.max(3000, Math.min(SPIN_RUN_MS, leftMs - 800)));
    }
  }
}
