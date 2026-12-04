import { bootstrapPlayerSession } from '@/lib/bootstrapPlayerSession';
import { fetchMe, gameApiFetch, getStoredApiKey } from '@/lib/game-api-client';
import { openWallet, reportGameWin } from '@/lib/flutter-bridge';
import { BET_STEPS, GAME_NAME, GAME_SLUG, type ClusterWin, type SymbolId } from './config';

type SpinResponse = {
  round_id: string;
  bet_id: string;
  amount: number;
  grid: SymbolId[];
  wins: ClusterWin[];
  total_win: number;
  /** Balance after the stake AND this spin's win. */
  balance: number;
};

type Listener<T = unknown> = (payload: T) => void;

export type ControllerEvents = {
  ready: {
    userId: string | null;
    balance: number;
    bet: number;
  };
  balance: number;
  bet: number;
  toast: string;
  muted: boolean;
  rules: true;
  fast: boolean;
  spinning: boolean;
  /** Reels start at once; the server's result follows as spinResult. */
  spinStart: { bet: number };
  /** Server result, or null when the spin failed (stake restored). */
  spinResult: {
    grid: SymbolId[];
    totalWin: number;
    clusterWins: ClusterWin[];
  } | null;
  spinComplete: {
    grid: SymbolId[];
    totalWin: number;
    clusterWins: ClusterWin[];
  };
};

export class LordOfOlympusController {
  private listeners = new Map<string, Set<Listener>>();
  userId: string | null = null;
  balance = 0;
  bet: number = BET_STEPS[2]!; // 1000
  isMuted = false;
  musicOn = true;
  soundOn = true;
  records: { at: number; bet: number; win: number }[] = [];
  isFast = false;
  isSpinning = false;
  private destroyed = false;
  private _pendingResult: ControllerEvents['spinComplete'] | null = null;
  /** Server balance after the pending spin's win (shown once the reels land). */
  private _balanceAfterWin: number | null = null;
  private onVisible = () => {
    if (document.visibilityState === 'visible' && !this.isSpinning) void this.refreshBalance();
  };
  private music: HTMLAudioElement | null = null;

  on<K extends keyof ControllerEvents>(
    event: K,
    fn: Listener<ControllerEvents[K]>,
  ) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(fn as Listener);
    return () => this.listeners.get(event)?.delete(fn as Listener);
  }

  private emit<K extends keyof ControllerEvents>(
    event: K,
    payload: ControllerEvents[K],
  ) {
    this.listeners.get(event)?.forEach((fn) => {
      try {
        (fn as Listener<ControllerEvents[K]>)(payload);
      } catch (e) {
        console.error(`[LordOfOlympus] listener ${event}`, e);
      }
    });
  }

  /**
   * Gateway session (player API key, like every other game). Spins are drawn,
   * debited and paid by the gateway — the browser never writes coins.
   */
  async start() {
    const session = await bootstrapPlayerSession(GAME_SLUG);
    if (this.destroyed) return;
    this.userId = session.apiKey ? session.playerId : null;
    this.balance = session.balance;

    this.loadPrefs();
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisible);
    }

    this.emit('ready', {
      userId: this.userId,
      balance: this.balance,
      bet: this.bet,
    });
  }

  /** Re-read the wallet (e.g. back from a top-up, or after a lost reply). */
  async refreshBalance() {
    if (!getStoredApiKey()) return;
    const me = await fetchMe();
    if (this.destroyed || this.isSpinning || !me.ok) return;
    this.balance = me.data.player.coins;
    this.emit('balance', this.balance);
  }

  destroy() {
    this.destroyed = true;
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisible);
    }
    this.music?.pause();
    this.music = null;
    this.listeners.clear();
  }

  unlockAudio() {
    if (this.musicOn) this.startMusic();
  }

  toggleMute() {
    this.soundOn = !this.soundOn;
    this.isMuted = !this.soundOn;
    this.emit('muted', this.isMuted);
    this.savePrefs();
  }

  setMusic(on: boolean) {
    this.musicOn = on;
    if (on) this.startMusic();
    else this.music?.pause();
    this.savePrefs();
  }

  setSound(on: boolean) {
    this.soundOn = on;
    this.isMuted = !on;
    this.emit('muted', this.isMuted);
    this.savePrefs();
    if (on) this.playSfx('/fruit-party/sounds/chip_select.mp3');
  }

  openRules() {
    this.emit('rules', true);
  }

  playSfx(src: string) {
    if (!this.soundOn || this.destroyed || typeof window === 'undefined') return;
    const audio = new Audio(src);
    audio.volume = 0.45;
    void audio.play().catch(() => {});
  }

  pushRecord(bet: number, win: number) {
    this.records.unshift({ at: Date.now(), bet, win: Math.max(0, Math.round(win)) });
    this.records = this.records.slice(0, 12);
    this.savePrefs();
  }

  private startMusic() {
    if (!this.musicOn || this.destroyed || typeof window === 'undefined') return;
    if (!this.music) {
      this.music = new Audio('/teen-patti/sounds/bgm.mp3');
      this.music.loop = true;
      this.music.volume = 0.28;
    }
    void this.music.play().catch(() => {});
  }

  private loadPrefs() {
    if (typeof window === 'undefined') return;
    try {
      const raw = window.localStorage.getItem('lord-olympus-menu');
      if (!raw) return;
      const saved = JSON.parse(raw) as {
        musicOn?: boolean;
        soundOn?: boolean;
        records?: { at: number; bet: number; win: number }[];
      };
      if (typeof saved.musicOn === 'boolean') this.musicOn = saved.musicOn;
      if (typeof saved.soundOn === 'boolean') {
        this.soundOn = saved.soundOn;
        this.isMuted = !saved.soundOn;
      }
      if (Array.isArray(saved.records)) this.records = saved.records.slice(0, 12);
    } catch {
      /* ignore a bad saved menu */
    }
  }

  private savePrefs() {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(
        'lord-olympus-menu',
        JSON.stringify({
          musicOn: this.musicOn,
          soundOn: this.soundOn,
          records: this.records,
        }),
      );
    } catch {
      /* private mode can block storage */
    }
  }

  toggleFast() {
    this.isFast = !this.isFast;
    this.emit('fast', this.isFast);
  }

  setBet(amount: number) {
    if (this.isSpinning) return;
    if (!BET_STEPS.includes(amount as (typeof BET_STEPS)[number])) return;
    this.bet = amount;
    this.emit('bet', this.bet);
  }

  bumpBet(dir: 1 | -1) {
    if (this.isSpinning) return;
    const idx = BET_STEPS.indexOf(this.bet as (typeof BET_STEPS)[number]);
    const next = BET_STEPS[Math.max(0, Math.min(BET_STEPS.length - 1, idx + dir))];
    if (next != null) this.setBet(next);
  }

  async spin() {
    if (this.destroyed || this.isSpinning) return;
    if (!this.userId || !getStoredApiKey()) {
      this.emit('toast', 'Open from the app to play');
      return;
    }
    if (this.balance < this.bet) {
      this.emit('toast', 'Not enough coins');
      openWallet();
      return;
    }

    const bet = this.bet;
    this.isSpinning = true;
    this.emit('spinning', true);
    const prev = this.balance;
    this.balance -= bet;
    this.emit('balance', this.balance);
    // Reels start now; the server's grid lands them (no wait on the network).
    this.emit('spinStart', { bet });

    const res = await gameApiFetch<SpinResponse>(
      `/games/${encodeURIComponent(GAME_SLUG)}/spin`,
      { method: 'POST', body: { amount: bet }, timeoutMs: 15000 },
    );
    if (this.destroyed) return;

    if (!res.ok) {
      this._pendingResult = null;
      this._balanceAfterWin = null;
      this.balance = prev;
      this.emit('balance', this.balance);
      this.emit('spinResult', null);
      this.emit('toast', res.status === 0 ? 'Network error — check your balance' : res.error || 'Spin failed');
      if (res.status === 402) openWallet();
      // A lost reply may still have been a played spin: trust the server.
      if (res.status === 0) {
        window.setTimeout(() => void this.refreshBalance(), 1500);
      }
      return;
    }

    const result = {
      grid: res.data.grid,
      totalWin: res.data.total_win,
      clusterWins: res.data.wins,
    };
    this._pendingResult = result;
    this._balanceAfterWin = res.data.balance;
    // Stake is gone now; the win is added when the reels land.
    this.balance = res.data.balance - res.data.total_win;
    this.emit('balance', this.balance);
    this.emit('spinResult', result);
  }

  /** Called by MainScene after the reels land (or after a failed spin). */
  async finishSpin() {
    const result = this._pendingResult;
    const after = this._balanceAfterWin;
    this._pendingResult = null;
    this._balanceAfterWin = null;
    if (!result) {
      this.isSpinning = false;
      this.emit('spinning', false);
      return;
    }

    if (result.totalWin > 0) {
      this.balance = after ?? this.balance + result.totalWin;
      this.emit('balance', this.balance);
      reportGameWin({
        gameSlug: GAME_SLUG,
        gameName: GAME_NAME,
        winCoins: result.totalWin,
        multiplier: 1,
        betAmount: this.bet,
      });
    }

    this.pushRecord(this.bet, result.totalWin);
    this.emit('spinComplete', result);
    this.isSpinning = false;
    this.emit('spinning', false);
  }
}
