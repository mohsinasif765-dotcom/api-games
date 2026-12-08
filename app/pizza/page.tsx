"use client";

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Trophy,
  Settings,
  Users,
  Home,
  History,
  RotateCcw,
  Zap,
  User,
  Plus,
  Coins,
  Music,
  Volume2,
  VolumeX,
  TrendingUp,
  ChevronLeft,
  HelpCircle,
  X,
} from 'lucide-react';
import { getAuthUser, getSupabase } from '@/lib/supabaseLazy';
import { applyWebViewAccessToken } from '@/lib/webview-auth';
import { useRouter } from 'next/navigation';
import { useGameRoundSocket } from '@/lib/useGameRoundSocket';
import { GameCountdown } from '@/components/GameCountdown';
import { BET_TAP_DEBOUNCE_MS, MAX_FLYING_COINS, isMobileLite } from '@/lib/mobileLite';
import { wouldExceedOptionCap, betCapToast, parseBetRpcError } from '@/lib/betOptionCap';
import { placeBetUnified } from '@/lib/placeBet';
import styles from './pizza.module.css';
import { ResultSheet } from './ResultSheet';
import { RecordSheet } from './RecordSheet';
import { bootstrapPlayerSession } from '@/lib/bootstrapPlayerSession';
import {
  fetchMe,
  fetchRoundRank,
  fetchTodayStats,
  getApiKeyFromUrl,
  getStoredApiKey,
  storeApiKey,
} from '@/lib/game-api-client';

const SLUG = 'pizza_express';
const CHIP_AMOUNTS = [200, 1000, 10000, 50000];
/* Layout, in design px of the 880-wide reference (measured). */
const CELL_D = 158;
const CELL_X = [190, 364, 539, 714];
const CELL_Y = [207, 410];
const CHIP_X = [66, 266, 465, 664];
/** Board outline (centre of its white rim). */
const BOARD_PATH =
  'M160 109 C300 105 380 116 450 115 C540 114 600 103 700 107 C790 111 851 200 853 330 C855 440 840 522 760 546 C650 557 250 557 140 546 C60 536 41 450 42 340 C43 200 80 113 160 109 Z';

/** Filled clipboard for the records button. */
function ClipboardIcon() {
  return (
    <svg viewBox="0 0 24 24" width="100%" height="100%" aria-hidden>
      <rect x="4" y="4" width="16" height="18" rx="2.6" fill="currentColor" />
      <rect x="8" y="2" width="8" height="4.4" rx="1.4" fill="currentColor" stroke="#eef8dd" strokeWidth="1.4" />
      <path d="M8 11.5h8M8 15h8M8 18.5h5" stroke="#eef8dd" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

/** Zig-zag "trend" arrow for the results button. */
function TrendIcon() {
  return (
    <svg viewBox="0 0 48 40" width="100%" height="100%" aria-hidden>
      <path
        d="M4 32 L17 17 L25 25 L38 10"
        fill="none"
        stroke="#fff"
        strokeWidth="5.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M30 6 L44 4 L42 18 Z" fill="#fff" stroke="#fff" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}
/** How long the result panel stays. */
const RESULT_MS = 4000;
/** Betting window of one round (game meta). */
const BETTING_SECS = 30;
const MUSIC_URL = '/sounds/bigeater/bg-loop.mp3';
/** Exact loop length of bg-loop.mp3 (samples / rate); its seam is pre-crossfaded. */
const MUSIC_LOOP_SECS = 665469 / 44100;
const MUSIC_VOLUME = 0.8;
const SPIN_SFX = '/sounds/bigeater/spin.mp3';
const RESULT_SFX = '/sounds/bigeater/result.mp3';

let spinAudio: HTMLAudioElement | null = null;
let spinFade: number | null = null;

/** Spinner sound: loops while the light runs. */
function playSpinAudio() {
  if (!spinAudio) {
    spinAudio = new Audio(SPIN_SFX);
    spinAudio.loop = true;
  }
  if (spinFade != null) window.clearInterval(spinFade);
  spinFade = null;
  spinAudio.volume = 0.9;
  spinAudio.currentTime = 0;
  void spinAudio.play().catch(() => {});
}

/** Stops it with a short fade so it doesn't click off. */
function stopSpinAudio(fade = true) {
  const a = spinAudio;
  if (!a || a.paused) return;
  if (!fade) {
    a.pause();
    return;
  }
  if (spinFade != null) window.clearInterval(spinFade);
  spinFade = window.setInterval(() => {
    const v = a.volume - 0.15;
    if (v <= 0) {
      if (spinFade != null) window.clearInterval(spinFade);
      spinFade = null;
      a.pause();
    } else {
      a.volume = v;
    }
  }, 25);
}

let musicCtx: AudioContext | null = null;
function getMusicCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!musicCtx) {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    musicCtx = new Ctx();
  }
  return musicCtx;
}

let musicBuf: Promise<{ buffer: AudioBuffer; start: number } | null> | null = null;
/** Decode once. `start` skips the MP3 encoder-delay silence some decoders keep. */
function loadMusicBuffer(ctx: AudioContext) {
  if (!musicBuf) {
    musicBuf = fetch(MUSIC_URL)
      .then((r) => r.arrayBuffer())
      .then((ab) => ctx.decodeAudioData(ab))
      .then((buffer) => {
        const ch = buffer.getChannelData(0);
        const max = Math.min(ch.length, Math.floor(buffer.sampleRate * 0.1));
        let i = 0;
        while (i < max && Math.abs(ch[i]) < 1e-4) i++;
        return { buffer, start: i < max ? i / buffer.sampleRate : 0 };
      })
      .catch(() => {
        musicBuf = null;
        return null;
      });
  }
  return musicBuf;
}
const MUSIC_KEY = 'bigEater.music';
const SFX_KEY = 'bigEater.sfx';

function readSetting(key: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function Toggle({ on, onClick, label }: { on: boolean; onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={onClick}
      className={`${styles.toggle} ${on ? styles.toggleOn : ''}`}
    >
      <span className={styles.toggleText}>{on ? 'on' : 'off'}</span>
      <span className={styles.toggleKnob}>
        <i />
        <i />
        <i />
      </span>
    </button>
  );
}
/** Betting + spinning seconds of one round (game meta). */
const ROUND_CYCLE_SECS = 42;

/** Round no. for the header: server number, else today's round count (UTC). */
function roundLabel(round: any): number | null {
  if (!round) return null;
  if (round.round_number != null) return Number(round.round_number);
  const t = Date.parse(round.created_at || round.betting_ends_at || '');
  if (!Number.isFinite(t)) return null;
  const d = new Date(t);
  const midnight = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return Math.floor((t - midnight) / (ROUND_CYCLE_SECS * 1000)) + 1;
}

/** Today's net (payouts − stakes) for this player, via the gateway. */
async function fetchTodayProfit(): Promise<number | null> {
  const res = await fetchTodayStats(SLUG);
  return res.ok ? Math.round(res.data.win - res.data.bet) : null;
}

// --- Types ---
type FoodItem = {
  id: string;
  name: string;
  multiplier: number;
  color: string;
  image: string;
};

// Option ids are the server's (game_configs meta) — keep them; only art/names changed.
const FOOD_ITEMS: FoodItem[] = [
  { id: 'pizza', name: 'Sausages', multiplier: 10, color: '#E8553A', image: '/pizza/icons/sausages.webp' },
  { id: 'burger', name: 'Drumsticks', multiplier: 15, color: '#F08A3C', image: '/pizza/icons/drumsticks.webp' },
  { id: 'fries', name: 'Shrimp', multiplier: 25, color: '#F27A2E', image: '/pizza/icons/shrimp.webp' },
  { id: 'icecream', name: 'Steak', multiplier: 45, color: '#D9534F', image: '/pizza/icons/steak.webp' },
  { id: 'water', name: 'Tomato', multiplier: 5, color: '#E5392B', image: '/pizza/icons/tomato.webp' },
  { id: 'soda', name: 'Radish', multiplier: 5, color: '#E8338A', image: '/pizza/icons/radish.webp' },
  { id: 'donut', name: 'Mushroom', multiplier: 5, color: '#9B59B6', image: '/pizza/icons/mushrooms.webp' },
  { id: 'taco', name: 'Corn', multiplier: 5, color: '#F1C40F', image: '/pizza/icons/corn.webp' },
];

export default function PizzaGamePage() {
  // Store key before any effect runs (URL → sessionStorage).
  if (typeof window !== 'undefined') {
    const k = getApiKeyFromUrl();
    if (k) storeApiKey(k);
  }

  const [balance, setBalance] = useState(0);
  const [currentBets, setCurrentBets] = useState<Record<string, number>>({});
  const [isSpinning, setIsSpinning] = useState(false);
  const [history, setHistory] = useState<string[]>([]);
  const [winningId, setWinningId] = useState<string | null>(null);
  const [currentRound, setCurrentRound] = useState<any>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [showSplash, setShowSplash] = useState(true);
  const [loadingProgress, setLoadingProgress] = useState(0);
  const [selectedChip, setSelectedChip] = useState(200);
  const [highlightedIndex, setHighlightedIndex] = useState<number | null>(null);
  const [flyingCoins, setFlyingCoins] = useState<{ id: number, targetX: number, targetY: number, value: number, x: number, y: number }[]>([]);
  // Sound effects / music switches (saved on the device).
  const [isMuted, setIsMuted] = useState(() => readSetting(SFX_KEY) === 'off');
  const [musicOn, setMusicOn] = useState(() => readSetting(MUSIC_KEY) !== 'off');
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const musicRef = useRef<{ src: AudioBufferSourceNode; gain: GainNode } | null>(null);
  const musicWantedRef = useRef(false);
  const [authStatus, setAuthStatus] = useState("Initializing...");
  const [showResult, setShowResult] = useState(false);
  const [roundWinners, setRoundWinners] = useState<any[]>([]);
  const [userWinAmount, setUserWinAmount] = useState(0);
  const [todayProfit, setTodayProfit] = useState(0);
  const [gameHistory, setGameHistory] = useState<string[]>([]);
  const [gameId, setGameId] = useState<string | null>(null);
  const [lite, setLite] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const currentRoundRef = useRef<any>(null);
  const [resultOf, setResultOf] = useState<{ winnerId: string; roundNo: number | null } | null>(null);
  const [sheet, setSheet] = useState<'records' | 'results' | 'rules' | 'settings' | null>(null);
  const gameIdRef = useRef<string | null>(null);
  const currentBetsRef = useRef<Record<string, number>>({});
  const lastBetTapRef = useRef(0);
  const userIdRef = useRef<string | null>(null);
  const lastWinnerRef = useRef<string | null>(null);
  const spinningForRoundRef = useRef<string | null>(null);
  const spinTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const router = useRouter();
  const personIconRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const isPageJustLoaded = useRef(true);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2200);
  }, []);

  /** Server balance (API key players only). */
  const refreshBalance = useCallback(async () => {
    if (!getStoredApiKey()) return;
    const me = await fetchMe();
    if (me.ok) setBalance(me.data.player.coins);
  }, []);

  useEffect(() => {
    setLite(isMobileLite());
  }, []);

  useEffect(() => {
    userIdRef.current = userId;
  }, [userId]);

  useEffect(() => {
    currentRoundRef.current = currentRound;
  }, [currentRound]);

  // --- Audio ---
  useEffect(() => {
    // Browsers only allow audio after the first tap.
    const unlock = () => setAudioUnlocked(true);
    window.addEventListener('pointerdown', unlock, { once: true });
    return () => window.removeEventListener('pointerdown', unlock);
  }, []);

  // Background music: Web Audio loop (gapless, unlike <audio loop>).
  useEffect(() => {
    const ctx = getMusicCtx();
    const want = musicOn && audioUnlocked;
    musicWantedRef.current = want;
    if (!ctx) return;
    if (!want) {
      const m = musicRef.current;
      musicRef.current = null;
      if (m) {
        const t = ctx.currentTime;
        m.gain.gain.cancelScheduledValues(t);
        m.gain.gain.setTargetAtTime(0, t, 0.05);
        try { m.src.stop(t + 0.25); } catch {}
      }
      return;
    }
    if (musicRef.current) return;
    void ctx.resume().catch(() => {});
    void loadMusicBuffer(ctx).then((res) => {
      if (!res || !musicWantedRef.current || musicRef.current) return;
      const src = ctx.createBufferSource();
      src.buffer = res.buffer;
      src.loop = true;
      src.loopStart = res.start;
      src.loopEnd = Math.min(res.buffer.duration, res.start + MUSIC_LOOP_SECS);
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(gain).connect(ctx.destination);
      src.start(0, res.start);
      gain.gain.setTargetAtTime(MUSIC_VOLUME, ctx.currentTime, 0.12);
      musicRef.current = { src, gain };
    });
  }, [musicOn, audioUnlocked]);

  useEffect(
    () => () => {
      musicWantedRef.current = false;
      try { musicRef.current?.src.stop(); } catch {}
      musicRef.current = null;
      stopSpinAudio(false);
    },
    [],
  );

  const toggleSfx = useCallback(() => {
    setIsMuted((m) => {
      try { localStorage.setItem(SFX_KEY, m ? 'on' : 'off'); } catch {}
      return !m;
    });
  }, []);

  const toggleMusic = useCallback(() => {
    setMusicOn((on) => {
      try { localStorage.setItem(MUSIC_KEY, on ? 'off' : 'on'); } catch {}
      return !on;
    });
  }, []);

  const playSound = useCallback((soundName: string) => {
    if (isMuted) return;
    const audio = new Audio(`/sounds/${soundName}`);
    audio.play().catch(() => { });
  }, [isMuted]);

  const startSpinSound = useCallback(() => {
    if (!isMuted) playSpinAudio();
  }, [isMuted]);
  const stopSpinSound = useCallback(() => stopSpinAudio(), []);
  useEffect(() => {
    if (isMuted) stopSpinAudio(false);
  }, [isMuted]);

  const clearDomHighlight = useCallback(() => {
    Object.values(itemRefs.current).forEach((el) => {
      el?.classList.remove(styles.cellHot);
    });
  }, []);

  const applyDomHighlight = useCallback((idx: number) => {
    clearDomHighlight();
    const item = FOOD_ITEMS[idx % FOOD_ITEMS.length];
    itemRefs.current[item.id]?.classList.add(styles.cellHot);
  }, [clearDomHighlight]);

  const triggerSpinAnimation = useCallback((winnerId: string, roundId: string) => {
    if (spinningForRoundRef.current === roundId) return;
    spinningForRoundRef.current = roundId;
    if (spinTimerRef.current) clearTimeout(spinTimerRef.current);

    setIsSpinning(true);
    setShowResult(false);
    setWinningId(null);
    startSpinSound();

    const winnerIndex = Math.max(0, FOOD_ITEMS.findIndex((i) => i.id === winnerId));
    const totalSteps = (lite ? 24 : 40) + winnerIndex;
    let step = 0;
    let speed = lite ? 70 : 50;
    let currentIdx = 0;

    const finish = async () => {
      // Freeze what the result panel shows; the next round may start under it.
      setResultOf({ winnerId, roundNo: roundLabel(currentRoundRef.current) });
      clearDomHighlight();
      setHighlightedIndex(winnerIndex);
      setWinningId(winnerId);
      lastWinnerRef.current = winnerId;
      stopSpinSound();
      if (!isMuted) {
        const r = new Audio(RESULT_SFX);
        r.volume = 0.95;
        void r.play().catch(() => {});
      }
      setIsSpinning(false);

      if (getStoredApiKey()) {
        const rank = await fetchRoundRank(SLUG, roundId, 3);
        if (rank.ok) {
          setRoundWinners(
            rank.data.rows.map((r) => ({
              payout_amount: Math.round(r.win ?? r.amount),
              users: { id: r.playerId, display_name: r.username, avatar_url: r.avatarUrl },
            })),
          );
        }
        // Payout is credited by the server; pick it up once it has settled.
        window.setTimeout(() => void refreshBalance(), 1500);
      } else {
        const supabase = await getSupabase();
        const { data: winners } = await supabase
          .from('game_bets')
          .select('amount, payout_amount, is_win, users(display_name, avatar_url, id)')
          .eq('round_id', roundId)
          .eq('is_win', true)
          .order('payout_amount', { ascending: false })
          .limit(3);

        if (winners) setRoundWinners(winners);
      }

      const winningItem = FOOD_ITEMS.find((i) => i.id === winnerId);
      const userBetOnWinner = currentBetsRef.current[winnerId] || 0;
      setUserWinAmount(userBetOnWinner * (winningItem?.multiplier || 0));

      setTimeout(() => {
        setShowResult(true);
        setTimeout(() => setShowResult(false), RESULT_MS);
      }, 1200);
    };

    const run = () => {
      applyDomHighlight(currentIdx % FOOD_ITEMS.length);
      // Tick every other step — avoids audio decode storm on WebView

      step++;
      if (step < totalSteps) {
        if (step > totalSteps - 8) speed += lite ? 35 : 30;
        else if (step > totalSteps - 16) speed += lite ? 12 : 10;
        currentIdx++;
        spinTimerRef.current = setTimeout(run, speed);
      } else {
        void finish();
      }
    };
    run();
  }, [applyDomHighlight, clearDomHighlight, isMuted, lite, refreshBalance, startSpinSound, stopSpinSound]);

  const { clock, clockActive, seedClockFromRound, connected: gameSocketConnected } =
    useGameRoundSocket({
      slug: SLUG,
      enabled: !!gameId,
      onRound: (round) => {
        setCurrentRound((prev: any) => ({
          ...(prev || {}),
          ...round,
          game_id: gameIdRef.current || prev?.game_id,
        }));
      },
      onSpinning: (round) => {
        if (isPageJustLoaded.current) {
          setIsSpinning(true);
          return;
        }
        if (round.winner_result && round.id) {
          triggerSpinAnimation(round.winner_result, round.id);
        }
      },
      onBetting: () => {
        spinningForRoundRef.current = null;
        setIsSpinning(false);
        const prevWinner = lastWinnerRef.current;
        if (prevWinner) {
          setGameHistory((prev) => [prevWinner, ...prev].slice(0, 20));
          const uid = userIdRef.current;
          const gid = gameIdRef.current;
          if (getStoredApiKey()) {
            void fetchTodayProfit().then((p) => {
              if (p != null) setTodayProfit(p);
            });
            void refreshBalance();
          } else if (uid && gid) {
            const today = new Date();
            today.setHours(0, 0, 0, 0);
            void getSupabase().then((supabase) => supabase
              .from('game_bets')
              .select('amount, payout_amount, game_rounds!inner(game_id)')
              .eq('user_id', uid)
              .eq('game_rounds.game_id', gid)
              .gte('created_at', today.toISOString())
              .then(({ data }) => {
                if (data) {
                  const profit = data.reduce(
                    (acc, b) => acc + (b.payout_amount || 0) - b.amount,
                    0,
                  );
                  setTodayProfit(profit);
                }
              }));
          }
        }
        currentBetsRef.current = {};
        setTimeout(() => {
          setShowResult(false);
          setWinningId(null);
          setHighlightedIndex(null);
          clearDomHighlight();
          setCurrentBets({});
          setRoundWinners([]);
        }, 400);
      },
    });

  // --- Auth & Init ---
  useEffect(() => {
    const splashTimer = window.setTimeout(() => setShowSplash(false), 4000);
    const init = async () => {
      if (getStoredApiKey()) {
        setAuthStatus('Verifying API key...');
        const startedAt = Date.now();
        // Creep toward 90% while loading; jump to 100% when done.
        const creep = window.setInterval(() => {
          setLoadingProgress((p) => (p < 90 ? p + Math.max(1, Math.round((90 - p) / 8)) : p));
        }, 120);
        // Warm the food images while the splash shows (max 2.5s).
        const warm = Promise.race([
          Promise.all(
            [...FOOD_ITEMS.map((f) => f.image), '/pizza/big_eater_splash.webp'].map(
              (src) =>
                new Promise<void>((done) => {
                  const img = new Image();
                  img.onload = img.onerror = () => done();
                  img.src = src;
                }),
            ),
          ),
          new Promise<void>((done) => window.setTimeout(done, 2500)),
        ]);
        try {
          const [boot] = await Promise.all([bootstrapPlayerSession(SLUG), warm]);
          if (boot.playerId) {
            setUserId(boot.playerId);
            setBalance(boot.balance);
            setAuthStatus('Ready');
          } else {
            setAuthStatus('Invalid Session');
          }
          if (boot.gameId) {
            setGameId(boot.gameId);
            gameIdRef.current = boot.gameId;
          }
          // Past winners (newest first here): results strip is full on open.
          if (boot.recentResults.length) {
            setGameHistory([...boot.recentResults].reverse().slice(0, 20));
          }
          if (boot.round) {
            setCurrentRound(boot.round);
            seedClockFromRound(boot.round as any);
          }
          if (boot.playerId) {
            const p = await fetchTodayProfit();
            if (p != null) setTodayProfit(p);
          }
        } catch (err) {
          console.error('[BigEater] boot failed', err);
          setAuthStatus('Load error');
        }
        window.clearInterval(creep);
        setLoadingProgress(100);
        // Keep the splash up long enough to be seen (min ~1.4s).
        window.setTimeout(
          () => setShowSplash(false),
          Math.max(450, 1400 - (Date.now() - startedAt)),
        );
        return;
      }

      setAuthStatus("Checking Session...");
      const supabase = await getSupabase();
      const { data: { session } } = await Promise.race([
        supabase.auth.getSession(),
        new Promise<{ data: { session: null } }>((resolve) => {
          window.setTimeout(() => resolve({ data: { session: null } }), 2500);
        }),
      ]);

      const searchParams = new URLSearchParams(window.location.search);
      const token = searchParams.get('token');

      if (token && !session) {
        setAuthStatus("Connecting...");
        await applyWebViewAccessToken(token);
      }

      const { data: { user } } = await getAuthUser(supabase);
      if (user) {
        setUserId(user.id);
        setAuthStatus("Ready");
        const { data: userData } = await supabase.from('users').select('coins').eq('id', user.id).single();
        if (userData) setBalance(userData.coins);
      }

      // Fetch Config & Round
      const { data: configData } = await supabase.from('game_configs').select('id').eq('slug', 'pizza_express').single();
      if (configData) {
        setGameId(configData.id);
        gameIdRef.current = configData.id;

        // Fetch History
        const { data: histData } = await supabase
          .from('game_rounds')
          .select('winner_result')
          .eq('game_id', configData.id)
          .eq('status', 'finished')
          .order('created_at', { ascending: false })
          .limit(20);
        if (histData) setGameHistory(histData.map(h => h.winner_result));

        // Fetch Today's Profit
        if (user?.id) {
          const today = new Date();
          today.setHours(0, 0, 0, 0);
          const { data: profitData } = await supabase
            .from('game_bets')
            .select('amount, payout_amount, game_rounds!inner(game_id)')
            .eq('user_id', user.id)
            .eq('game_rounds.game_id', configData.id)
            .gte('created_at', today.toISOString());

          if (profitData) {
            const profit = profitData.reduce((acc, b) => acc + (b.payout_amount || 0) - b.amount, 0);
            setTodayProfit(profit);
          }
        }

        const { data: roundData } = await supabase
          .from('game_rounds')
          .select('*')
          .eq('game_id', configData.id)
          .neq('status', 'finished')
          .order('created_at', { ascending: false })
          .limit(1)
          .single();

        if (roundData) {
          setCurrentRound(roundData);
          seedClockFromRound(roundData);
        }
      }

      // Simulate loading
      let progress = 0;
      const interval = setInterval(() => {
        progress += Math.random() * 15;
        if (progress >= 100) {
          progress = 100;
          setLoadingProgress(100);
          clearInterval(interval);
          setTimeout(() => setShowSplash(false), 1000);
        } else {
          setLoadingProgress(Math.floor(progress));
        }
      }, 150);
    };
    init();
    return () => window.clearTimeout(splashTimer);
  }, []);

  // Seed rAF clock from DB round when gateway is offline
  useEffect(() => {
    if (gameSocketConnected) return;
    if (!currentRound || currentRound.status !== 'betting') return;
    seedClockFromRound(currentRound);
  }, [currentRound?.id, currentRound?.status, currentRound?.betting_ends_at, gameSocketConnected, seedClockFromRound]);

  // --- Spin: prefer socket onSpinning; fallback if round already spinning from DB ---
  useEffect(() => {
    if (currentRound?.status === 'spinning' && currentRound?.winner_result && currentRound?.id) {
      if (isPageJustLoaded.current) {
        setIsSpinning(true);
        return;
      }
      triggerSpinAnimation(currentRound.winner_result, currentRound.id);
    }
  }, [currentRound?.status, currentRound?.id, currentRound?.winner_result, triggerSpinAnimation]);

  useEffect(() => {
    const t = setTimeout(() => {
      isPageJustLoaded.current = false;
    }, 1500);
    return () => {
      clearTimeout(t);
      if (spinTimerRef.current) clearTimeout(spinTimerRef.current);
    };
  }, []);

  const placeBet = async (optionId: string) => {
    if (balance < selectedChip || isSpinning || currentRound?.status !== 'betting') return;
    const now = Date.now();
    if (now - lastBetTapRef.current < BET_TAP_DEBOUNCE_MS) return;
    lastBetTapRef.current = now;

    if (wouldExceedOptionCap(currentBetsRef.current, optionId, FOOD_ITEMS.length)) {
      showToast(betCapToast(FOOD_ITEMS.length));
      return;
    }

    setBalance(prev => prev - selectedChip);
    setCurrentBets(prev => {
      const newVal = {
        ...prev,
        [optionId]: (prev[optionId] || 0) + selectedChip
      };
      currentBetsRef.current = newVal;
      return newVal;
    });
    playSound('bet.mp3');

    // Flying Coin (capped on mobile WebView)
    if (personIconRef.current && itemRefs.current[optionId]) {
      const sourceRect = personIconRef.current.getBoundingClientRect();
      const targetRect = itemRefs.current[optionId]!.getBoundingClientRect();
      const newCoin = {
        id: Date.now(),
        value: selectedChip,
        x: sourceRect.left + sourceRect.width / 2,
        y: sourceRect.top + sourceRect.height / 2,
        targetX: targetRect.left + targetRect.width / 2,
        targetY: targetRect.top + targetRect.height / 2,
      };
      setFlyingCoins(prev => [...prev, newCoin].slice(-MAX_FLYING_COINS));
      setTimeout(() => setFlyingCoins(prev => prev.filter(c => c.id !== newCoin.id)), lite ? 500 : 800);
    }

    const { error, balance: nextBalance } = await placeBetUnified({
      slug: SLUG,
      roundId: currentRound.id,
      option: optionId,
      amount: selectedChip,
    });

    if (error) {
      // Undo only this bet; the snapshots would also wipe concurrent bets.
      setBalance(prev => prev + selectedChip);
      const undone = {
        ...currentBetsRef.current,
        [optionId]: Math.max(0, (currentBetsRef.current[optionId] || 0) - selectedChip),
      };
      setCurrentBets(undone);
      currentBetsRef.current = undone;
      showToast(parseBetRpcError(error));
    } else if (nextBalance != null) {
      setBalance(nextBalance);
    }
  };

  return (
    <div className={styles.page}>
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="fixed top-14 left-1/2 -translate-x-1/2 z-[300] bg-black/85 text-amber-200 text-xs font-bold px-4 py-2 rounded-full border border-amber-400/40 shadow-xl max-w-[90%] text-center"
          >
            {toast}
          </motion.div>
        )}
      </AnimatePresence>
      {/* Background bokeh */}
      {!lite && <span className={`${styles.bokeh} ${styles.bokehTR}`} />}

      <AnimatePresence>
        {showSplash ? (
          <motion.div
            key="splash"
            exit={{ opacity: 0 }}
            transition={{ duration: lite ? 0.3 : 0.6, ease: 'easeInOut' }}
            className={styles.splash}
          >
            {!lite && (
              <>
                <span className={styles.bokeh} style={{ width: 140, height: 140, top: '10%', left: '-8%' }} />
                <span className={styles.bokeh} style={{ width: 90, height: 90, top: '22%', right: '6%' }} />
                <span className={styles.bokeh} style={{ width: 110, height: 110, bottom: '18%', right: '-6%' }} />
              </>
            )}
            <motion.img
              initial={{ scale: 0.85, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ type: 'spring', stiffness: 160, damping: 14 }}
              src="/pizza/big_eater_splash.webp"
              className={styles.splashLogo}
              alt="Big Eater"
              draggable={false}
            />
            <div className={styles.splashLoad}>
              <span className={styles.splashText}>Loading... {loadingProgress}%</span>
              <div className={styles.splashBar}>
                <div className={styles.splashFill} style={{ width: `${loadingProgress}%` }} />
              </div>
            </div>
          </motion.div>
        ) : (
          <motion.main initial={{ opacity: 0 }} animate={{ opacity: 1 }} className={styles.main}>

            {/* Stage: one fixed 880×860 design, scaled to the screen (--u = 1 design px). */}
            <div className={styles.stage}>
              {/* Top bar */}
              <button type="button" onClick={() => window.history.back()} className={styles.back}>
                <span className={styles.backIcon}>
                  <ChevronLeft strokeWidth={2.4} />
                </span>
                Round {roundLabel(currentRound) ?? '—'}
              </button>
              <button
                type="button"
                aria-label="Records"
                onClick={() => setSheet('records')}
                className={`${styles.topIcon} ${styles.topIconRecord}`}
              >
                <ClipboardIcon />
              </button>
              <button
                type="button"
                aria-label="Settings"
                onClick={() => setSheet('settings')}
                className={`${styles.topIcon} ${styles.topIconMusic}`}
              >
                <Music strokeWidth={2.6} />
              </button>
              <button
                type="button"
                aria-label="Rules"
                onClick={() => setSheet('rules')}
                className={`${styles.topIcon} ${styles.topIconHelp}`}
              >
                ?
              </button>

              {/* Timer tab + bubbles */}
              <div className={styles.timerTab}>
                {currentRound?.status === 'betting' &&
                !isSpinning &&
                (clockActive || !gameSocketConnected) ? (
                  <GameCountdown
                    clock={clock}
                    active={clockActive || (!gameSocketConnected && currentRound?.status === 'betting')}
                    className="!static !p-0 !rounded-none !shadow-none !border-0 !bg-transparent !items-center !gap-0 [&>span:first-child]:!hidden"
                    label=""
                  />
                ) : (
                  <span className={styles.timerWord}>Drawing</span>
                )}
              </div>
              <span className={`${styles.bubble} ${styles.bubbleLeft}`}>
                <img src="/pizza/icons/tomato.webp" alt="" />
              </span>
              <span className={`${styles.bubble} ${styles.bubbleRight}`}>
                <img src="/pizza/icons/sausages.webp" alt="" />
              </span>

              {/* Board */}
              <svg className={styles.boardShape} viewBox="0 0 880 860" aria-hidden>
                <defs>
                  <filter id="bigEaterGlow" x="-20%" y="-20%" width="140%" height="140%">
                    <feGaussianBlur stdDeviation="30" />
                  </filter>
                  <clipPath id="bigEaterBoardClip">
                    <path d={BOARD_PATH} />
                  </clipPath>
                </defs>
                <path d={BOARD_PATH} fill="#fedb45" />
                <g clipPath="url(#bigEaterBoardClip)">
                  <rect x="92" y="146" width="712" height="368" rx="110" fill="#feff77" filter="url(#bigEaterGlow)" />
                </g>
                <path d={BOARD_PATH} fill="none" stroke="#fdfde6" strokeWidth="7" />
              </svg>

              {FOOD_ITEMS.map((item, idx) => {
                const isHighlighted = highlightedIndex === idx;
                const isWinner = winningId === item.id;
                const betAmount = currentBets[item.id] || 0;
                const cx = CELL_X[idx % 4];
                const cy = CELL_Y[Math.floor(idx / 4)];
                return (
                  <React.Fragment key={item.id}>
                    <button
                      type="button"
                      ref={(el) => { itemRefs.current[item.id] = el; }}
                      onClick={() => placeBet(item.id)}
                      className={`${styles.cellBtn} ${isWinner ? styles.cellWin : isHighlighted ? styles.cellHot : ''}`}
                      style={{ left: `calc(${cx - CELL_D / 2} * var(--u))`, top: `calc(${cy - CELL_D / 2} * var(--u))` }}
                    >
                      <img src={item.image} alt={item.name} draggable={false} />
                      {betAmount > 0 && (
                        <span className={styles.betTag}>
                          {betAmount >= 1000 ? `${betAmount / 1000}K` : betAmount}
                        </span>
                      )}
                    </button>
                    <span
                      className={styles.cellLabel}
                      style={{ left: `calc(${cx - 80} * var(--u))`, top: `calc(${cy + 99 - 15} * var(--u))` }}
                    >
                      win {item.multiplier}X
                    </span>
                  </React.Fragment>
                );
              })}

              {/* Chips */}
              {CHIP_AMOUNTS.map((amount, i) => (
                <button
                  key={amount}
                  type="button"
                  onClick={() => setSelectedChip(amount)}
                  className={`${styles.chip} ${selectedChip === amount ? styles.chipOn : ''}`}
                  style={{ left: `calc(${CHIP_X[i] - 4} * var(--u))` }}
                >
                  <span className={styles.chipFace}>{amount}</span>
                </button>
              ))}

              {/* Balance / recharge / profit */}
              <div ref={personIconRef} className={styles.balance}>
                <span className={styles.bean} />
                <span className={styles.balanceNum}>{balance.toLocaleString()}</span>
              </div>
              <button
                type="button"
                className={styles.recharge}
                onClick={() => {
                  void import('@/lib/flutter-bridge').then(({ openWallet }) => openWallet());
                }}
              >
                Recharge
              </button>
              <div className={styles.profit}>
                <div className={styles.profitHead}>Today&apos;s profits</div>
                <div className={`${styles.profitVal} ${todayProfit < 0 ? styles.profitNeg : ''}`}>
                  {todayProfit.toLocaleString()}
                </div>
              </div>

              {/* Results strip (newest first) */}
              <div className={styles.results}>
                <div className={styles.resultsList}>
                  {gameHistory.slice(0, 10).map((winnerId, i) => {
                    const item = FOOD_ITEMS.find((f) => f.id === winnerId);
                    return (
                      <span key={`${winnerId}-${i}`} className={styles.resultItem}>
                        <img src={item?.image} alt={item?.name || ''} />
                        {i === 0 && <span className={styles.newTag}>NEW</span>}
                      </span>
                    );
                  })}
                </div>
                <button type="button" className={styles.resultsCap} aria-label="All results" onClick={() => setSheet('results')}>
                  <TrendIcon />
                </button>
              </div>
            </div>

            {/* Records / rules sheet */}
            <AnimatePresence>
              {sheet === 'results' && (
                <motion.div
                  className={styles.sheetBack}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  onClick={() => setSheet(null)}
                >
                  <motion.div
                    className={styles.sheet}
                    initial={{ y: 60 }}
                    animate={{ y: 0 }}
                    exit={{ y: 60 }}
                    onClick={(e) => e.stopPropagation()}
                  >

                      <>
                        <div className={styles.sheetTitle}>Results</div>
                        {gameHistory.length === 0 ? (
                          <p style={{ textAlign: 'center' }}>No results yet.</p>
                        ) : (
                          <div className={styles.recordGrid}>
                            {gameHistory.map((winnerId, i) => {
                              const item = FOOD_ITEMS.find((f) => f.id === winnerId);
                              return (
                                <span key={`${winnerId}-${i}`} className={styles.recordCell}>
                                  <img src={item?.image} alt={item?.name || ''} />
                                </span>
                              );
                            })}
                          </div>
                        )}
                      </>
                  </motion.div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Flying Coins */}
            <div className="fixed inset-0 pointer-events-none z-[300]">
              <AnimatePresence>
                {flyingCoins.map(coin => (
                  <motion.div
                    key={coin.id}
                    initial={{ x: coin.x, y: coin.y, scale: 0.5, opacity: 0 }}
                    animate={{ x: coin.targetX, y: coin.targetY, scale: 1, opacity: 1 }}
                    exit={{ opacity: 0, scale: 0 }}
                    className="absolute w-6 h-6 bg-yellow-400 rounded-full border-2 border-white shadow-lg flex items-center justify-center"
                  >
                    <Coins size={10} className="text-white" />
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>

            {/* Record popup (player's own bets) */}
            <AnimatePresence>
              {sheet === 'records' && (
                <RecordSheet
                  slug={SLUG}
                  foods={FOOD_ITEMS}
                  roundNoOf={(r) =>
                    r.roundNumber ??
                    roundLabel({ created_at: new Date(Date.parse(r.playedAt) - ROUND_CYCLE_SECS * 1000).toISOString() })
                  }
                  onClose={() => setSheet(null)}
                />
              )}
            </AnimatePresence>

            {/* Rules panel */}
            <AnimatePresence>
              {sheet === 'rules' && (
                <motion.div
                  className={styles.ruleBack}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  onClick={() => setSheet(null)}
                >
                  <motion.div
                    className={styles.rulePanel}
                    initial={{ y: 30, opacity: 0 }}
                    animate={{ y: 0, opacity: 1 }}
                    exit={{ y: 30, opacity: 0 }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className={styles.ruleHead}>
                      <span>Rule</span>
                      <button type="button" className={styles.ruleClose} aria-label="Close" onClick={() => setSheet(null)}>
                        <X size={18} strokeWidth={3.2} />
                      </button>
                    </div>
                    <div className={styles.ruleBody}>
                      <p>
                        Welcome to Big Eater! Every round the board holds eight foods, and one of
                        them becomes the winning food of the round. Guess which one it will be.
                      </p>
                      <p>
                        1. Pick a chip at the bottom, then tap a food to place a bet on it. Each
                        tap uses coins equal to the chip you picked. You can bet on more than one
                        food in the same round.
                      </p>
                      <p>
                        {`2. Each round you have ${BETTING_SECS} seconds to bet. `}When the timer ends it
                        shows &quot;Drawing&quot;, and the light runs around the board until it
                        stops on the winning food.
                      </p>
                      <p>3. Multiples of each food:</p>
                      <ul className={styles.ruleList}>
                        {FOOD_ITEMS.map((f) => (
                          <li key={f.id}>
                            <img src={f.image} alt="" />
                            <span>{f.name.replace(/^(Premium|French|Glazed|Mexican) /, '').replace(/ (Slice|Bottle|Can)$/, '')}</span>
                            <b>×{f.multiplier}</b>
                          </li>
                        ))}
                      </ul>
                      <p>
                        4. Reward settlement:
                        <br />
                        Reward coins = coins bet on the winning food × multiple of the winning
                        food. Bets on the other foods are lost.
                      </p>
                      <p>
                        5. Your reward is added to your balance as soon as the round is settled.
                        &quot;Today&apos;s profits&quot; shows what you won minus what you bet today.
                      </p>
                      <p>
                        6. Results shows the winning foods of the latest rounds, newest first.
                      </p>
                      <p>Emulators and other plug-ins may cause you losses. Please play the game in the official app.</p>
                    </div>
                  </motion.div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Settings popup */}
            <AnimatePresence>
              {sheet === 'settings' && (
                <motion.div
                  className={styles.setBack}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  onClick={() => setSheet(null)}
                >
                  <motion.div
                    className={styles.setPanel}
                    initial={{ scale: 0.85, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    exit={{ scale: 0.9, opacity: 0 }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className={styles.setHead}>
                      <span>Settings</span>
                      <button type="button" className={styles.ruleClose} aria-label="Close" onClick={() => setSheet(null)}>
                        <X size={18} strokeWidth={3.2} />
                      </button>
                    </div>
                    <div className={styles.setBody}>
                      <div className={styles.setRow}>
                        <span>Music</span>
                        <Toggle on={musicOn} onClick={toggleMusic} label="Music" />
                      </div>
                      <div className={styles.setRow}>
                        <span>Sound Effects</span>
                        <Toggle on={!isMuted} onClick={toggleSfx} label="Sound Effects" />
                      </div>
                    </div>
                  </motion.div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Result panel */}
            <AnimatePresence>
              {showResult && (
                <ResultSheet
                  roundNo={resultOf?.roundNo ?? null}
                  food={FOOD_ITEMS.find((i) => i.id === resultOf?.winnerId)}
                  myWin={userWinAmount}
                  myBet={Object.values(currentBets).reduce((a, v) => a + (v || 0), 0)}
                  winners={roundWinners}
                  durationMs={RESULT_MS}
                  onClose={() => setShowResult(false)}
                />
              )}
            </AnimatePresence>

          </motion.main>
        )}
      </AnimatePresence>

      <style jsx global>{`
        .no-scrollbar::-webkit-scrollbar { display: none; }
        .no-scrollbar { -ms-overflow-style: none; scrollbar-width: none; }
      `}</style>
    </div>
  );
}
