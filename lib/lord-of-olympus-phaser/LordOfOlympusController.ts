import { getAuthUser, supabase } from '@/lib/supabase';
import { applyWebViewAccessToken } from '@/lib/webview-auth';
import { getAuthTokenFromUrl } from '@/lib/gameGateway';
import { reportGameWin } from '@/lib/flutter-bridge';
import { fetchUserCoins } from '@/lib/applyWinBalance';
import {
  BET_STEPS,
  GAME_NAME,
  GAME_SLUG,
  evaluateSpin,
  generateGrid,
  type ClusterWin,
  type SymbolId,
} from './config';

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
  spinStart: {
    grid: SymbolId[];
    totalWin: number;
    clusterWins: ClusterWin[];
  };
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

  async start() {
    const token = getAuthTokenFromUrl();
    await applyWebViewAccessToken(token);

    const { data } = await getAuthUser(supabase);
    this.userId = data.user?.id ?? null;
    this.balance = this.userId ? (await fetchUserCoins(this.userId)) ?? 0 : 0;

    this.loadPrefs();

    this.emit('ready', {
      userId: this.userId,
      balance: this.balance,
      bet: this.bet,
    });
  }

  destroy() {
    this.destroyed = true;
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
    if (!this.userId) {
      this.emit('toast', 'Open from the app to play');
      return;
    }
    if (this.balance < this.bet) {
      this.emit('toast', 'Not enough coins');
      return;
    }

    this.isSpinning = true;
    this.emit('spinning', true);

    const prev = this.balance;
    this.balance -= this.bet;
    this.emit('balance', this.balance);

    const { error: debitErr } = await supabase
      .from('users')
      .update({ coins: this.balance })
      .eq('id', this.userId);

    if (debitErr) {
      this.balance = prev;
      this.emit('balance', this.balance);
      this.isSpinning = false;
      this.emit('spinning', false);
      this.emit('toast', 'Bet failed — try again');
      console.error('[LordOfOlympus] debit', debitErr);
      return;
    }

    const grid = generateGrid();
    const { clusterWins, totalWin } = evaluateSpin(grid, this.bet);

    const result = { grid, totalWin, clusterWins };
    this._pendingResult = result;
    this.emit('spinStart', result);
  }

  /** Called by MainScene after reel animation ends. */
  async finishSpin() {
    const result = this._pendingResult;
    this._pendingResult = null;
    if (!result) {
      this.isSpinning = false;
      this.emit('spinning', false);
      return;
    }

    if (result.totalWin > 0 && this.userId) {
      this.balance += result.totalWin;
      this.emit('balance', this.balance);
      void supabase
        .from('users')
        .update({ coins: this.balance })
        .eq('id', this.userId)
        .then(({ error }) => {
          if (error) console.error('[LordOfOlympus] credit', error);
        });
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
