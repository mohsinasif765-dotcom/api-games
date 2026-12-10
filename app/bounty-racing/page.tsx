"use client";

import React, { useState, useEffect, useRef, useCallback, type CSSProperties } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { getSupabase } from '@/lib/supabaseLazy';
import { applyWebViewAccessToken } from '@/lib/webview-auth';
import { bootstrapPlayerSession } from '@/lib/bootstrapPlayerSession';
import { useGameRoundSocket } from '@/lib/useGameRoundSocket';
import { useGameViewport } from '@/components/useGameViewport';
import { BET_TAP_DEBOUNCE_MS, isMobileLite } from '@/lib/mobileLite';
import { parseBetRpcError } from '@/lib/betOptionCap';
import {
  fetchGameConfig,
  fetchGameRound,
  fetchMe,
  fetchRecentResults,
  fetchRoundRank,
  getApiKeyFromUrl,
  getStoredApiKey,
  placeGameBet,
  storeApiKey,
} from '@/lib/game-api-client';
import {
  CAR_BRANDS,
  RING_ICONS,
  pickWinRingIndex,
  ringIconForBrand,
  type CarBrand,
  type FlyingCoin,
  type PlacedChip,
  type WinnerInfo,
} from '@/components/car/constants';
import { CarWheel } from '@/components/car/CarWheel';
import { CarBetFooter } from '@/components/car/CarBetFooter';
import { CarWinnerBanner } from '@/components/car/CarWinnerBanner';
import { FlyingCoinsLayer } from '@/components/car/FlyingCoinsLayer';
import { CarHelpSheet } from '@/components/car/CarHelpSheet';
import { CarPlayerList } from '@/components/car/CarPlayerList';
import styles from './bounty-racing.module.css';

const MIN_FRAME_WIDTH = 390;
// Shortest stage before the whole game scales down. 560 keeps half-screen
// WebView sheets big; below ~540 the wheel labels start to overlap logos.
const MIN_FRAME_HEIGHT = 560;

/** Round music: one shared AudioContext and decoded loop for the page. */
/** STOP banner → "Go" (matches the voice in stop-ready-go.mp3); the wheel starts here. */
const SPIN_AFTER_CLOSE_MS = 3750;
/** Result sheet on screen; must end before the next round opens. */
const RESULT_SHEET_MS = 4000;
const BG_MUSIC_URL = '/sounds/car/bg-loop.mp3';
/** Exact loop length (end already crossfaded into the start). */
const BG_LOOP_SECS = 228659 / 44100;
let musicCtx: AudioContext | null = null;
let musicBuf: Promise<{ buffer: AudioBuffer; start: number } | null> | null = null;

function getMusicCtx(): AudioContext | null {
  if (musicCtx) return musicCtx;
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  try {
    musicCtx = new Ctx();
  } catch {
    return null;
  }
  return musicCtx;
}

function loadMusicBuffer(ctx: AudioContext) {
  if (!musicBuf) {
    musicBuf = fetch(BG_MUSIC_URL)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
      .then((data) => ctx.decodeAudioData(data))
      .then((buffer) => {
        // Some decoders keep the MP3 encoder delay as leading silence: skip it.
        const ch = buffer.getChannelData(0);
        let i = 0;
        const max = Math.min(ch.length, Math.floor(buffer.sampleRate * 0.1));
        while (i < max && Math.abs(ch[i]) < 1e-4) i += 1;
        const start = i >= max ? 0 : i / buffer.sampleRate;
        return { buffer, start };
      })
      .catch(() => {
        musicBuf = null;
        return null;
      });
  }
  return musicBuf;
}

export default function GamePage() {
  // Store key before any poll effect runs (URL → sessionStorage).
  if (typeof window !== 'undefined') {
    const k = new URLSearchParams(window.location.search).get('apiKey')?.trim();
    if (k) storeApiKey(k);
  }

  const { viewportRef, scale, width, height } = useGameViewport(
    MIN_FRAME_WIDTH,
    MIN_FRAME_HEIGHT,
    1,
  );
  const [balance, setBalance] = useState(0);
  const shownBalanceRef = useRef(0);
  const inFlightStakeRef = useRef(0);
  if (inFlightStakeRef.current === 0) shownBalanceRef.current = balance;
  const [currentBets, setCurrentBets] = useState<Record<string, number>>({});
  const [isSpinning, setIsSpinning] = useState(false);
  /** Newest first. */
  const [history, setHistory] = useState<string[]>([]);
  /** Last round the player bet in, for REPEAT (kept across reloads). */
  const [lastBets, setLastBets] = useState<Record<string, number>>({});
  const [repeatedRound, setRepeatedRound] = useState<string | null>(null);
  const repeatingRef = useRef(false);
  const [winningBrand, setWinningBrand] = useState<CarBrand | null>(null);
  const [currentRound, setCurrentRound] = useState<any>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [showSplash, setShowSplash] = useState(true);
  const [loadingProgress, setLoadingProgress] = useState(0);
  const [allBets, setAllBets] = useState<Record<string, number>>({});
  const [chipOnBox, setChipOnBox] = useState<Record<string, number>>({});
  const [selectedChip, setSelectedChip] = useState(200);
  const [showStartBetting, setShowStartBetting] = useState(false);
  /** Betting-closed sequence on the wheel: STOP BETTING → Ready → Go. */
  const [closePhase, setClosePhase] = useState<'stop' | 'ready' | 'go' | null>(null);
  const [roundBusy, setRoundBusy] = useState(false);
  const [winnerInfo, setWinnerInfo] = useState<WinnerInfo | null>(null);
  const [flyingCoins, setFlyingCoins] = useState<FlyingCoin[]>([]);
  const [placedChips, setPlacedChips] = useState<PlacedChip[]>([]);
  const [isMuted, setIsMuted] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [playersOpen, setPlayersOpen] = useState(false);
  const [helpTab, setHelpTab] = useState<'settings' | 'records' | 'rules'>('rules');
  const [sfxVolume, setSfxVolume] = useState(0.75);
  const [musicVolume, setMusicVolume] = useState(0.4);
  const ringRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const litRingRef = useRef<HTMLSpanElement | null>(null);
  /** Move the spin highlight without re-rendering the board (~11×/s). */
  const lightRing = useCallback((index: number | null) => {
    litRingRef.current?.classList.remove(styles.ringLogoActive);
    litRingRef.current = index == null ? null : (ringRefs.current[index] ?? null);
    litRingRef.current?.classList.add(styles.ringLogoActive);
  }, []);
  const [winLogoIndex, setWinLogoIndex] = useState<number | null>(null);
  const [pendingWinner, setPendingWinner] = useState<any>(null);
  const [authStatus, setAuthStatus] = useState("Initializing...");
  const [gameId, setGameId] = useState<string | null>(null);
  const [lite, setLite] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [countdownSecs, setCountdownSecs] = useState(0);
  const [ping] = useState(12);
  const gameIdRef = useRef<string | null>(null);
  const lastBetTapRef = useRef(0);
  const spinningForRoundRef = useRef<string | null>(null);
  const playedSpinRoundRef = useRef<string | null>(null);
  const owedSpinRoundRef = useRef<string | null>(null);
  const phaseLockRef = useRef(false);
  const spinIntervalRef = useRef<number | null>(null);
  const tickedRoundRef = useRef<string | null>(null);
  const spinAdvanceRoundRef = useRef<string | null>(null);
  const userIdRef = useRef<string | null>(null);
  const currentRoundRef = useRef<any>(null);
  const skewMsRef = useRef(0);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2200);
  }, []);

  const personIconRef = useRef<HTMLElement | null>(null);
  const brandRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const wheelWrapRef = useRef<HTMLDivElement | null>(null);
  const chipBtnRefs = useRef<Record<number, HTMLButtonElement | null>>({});
  const hudRef = useRef<HTMLDivElement | null>(null);
  const balanceRef = useRef<HTMLDivElement | null>(null);
  const placedChipsRef = useRef<PlacedChip[]>([]);
  const flyingRef = useRef<FlyingCoin[]>([]);
  const cancelledCoinsRef = useRef<Set<number>>(new Set());
  const landedIdsRef = useRef<Set<number>>(new Set());
  const coinSeqRef = useRef(1);
  placedChipsRef.current = placedChips;
  flyingRef.current = flyingCoins;
  const isPageJustLoaded = useRef(true);
  const showSplashRef = useRef(true);
  showSplashRef.current = showSplash;
  const isMutedRef = useRef(isMuted);
  isMutedRef.current = isMuted;
  const helpOpenRef = useRef(false);
  helpOpenRef.current = helpOpen;
  const sfxVolumeRef = useRef(sfxVolume);
  sfxVolumeRef.current = sfxVolume;
  const musicVolumeRef = useRef(musicVolume);
  musicVolumeRef.current = musicVolume;
  userIdRef.current = userId;
  currentRoundRef.current = currentRound;
  const currentBetsRef = useRef<Record<string, number>>({});
  currentBetsRef.current = currentBets;

  /** Server balance, skipped while a bet is in flight (it would not include it). */
  const refreshBalance = useCallback(async () => {
    if (!getStoredApiKey() || inFlightStakeRef.current > 0) return;
    const me = await fetchMe();
    if (!me.ok || inFlightStakeRef.current > 0) return;
    shownBalanceRef.current = me.data.player.coins;
    setBalance(me.data.player.coins);
  }, []);

  useEffect(() => {
    setLite(isMobileLite());
  }, []);

  const toStage = useCallback((clientX: number, clientY: number) => {
    const el = hudRef.current;
    if (!el) return { x: clientX, y: clientY };
    const rect = el.getBoundingClientRect();
    const sx = el.offsetWidth / (rect.width || 1);
    const sy = el.offsetHeight / (rect.height || 1);
    return {
      x: (clientX - rect.left) * sx,
      y: (clientY - rect.top) * sy,
    };
  }, []);

  const launchChip = useCallback(
    (brandId: string, value: number, sourceEl: HTMLElement | null): number | null => {
      const target = brandRefs.current[brandId];
      if (!target) return null;
      const sourceRect = sourceEl?.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      const ox = (Math.random() - 0.5) * 1.15;
      const oy = (Math.random() - 0.5) * 0.9;
      const from = sourceRect
        ? toStage(
            sourceRect.left + sourceRect.width / 2,
            sourceRect.top + sourceRect.height / 2,
          )
        : toStage(targetRect.left + targetRect.width / 2, targetRect.bottom + 36);
      const to = toStage(
        targetRect.left + targetRect.width * (0.5 + ox * 0.22),
        targetRect.top + targetRect.height * (0.46 + oy * 0.18),
      );
      const coin: FlyingCoin = {
        id: coinSeqRef.current++,
        brandId,
        value,
        x: from.x,
        y: from.y,
        tx: to.x,
        ty: to.y,
        phase: 'in',
        ox,
        oy,
      };
      setFlyingCoins((prev) => [...prev, coin].slice(-24));
      return coin.id;
    },
    [toStage],
  );

  /** Result strip from the server: rounds missed while away / joined late. */
  const historySyncTimerRef = useRef<number | null>(null);
  const scheduleHistorySync = useCallback((delayMs: number) => {
    if (!getStoredApiKey()) return;
    if (historySyncTimerRef.current != null) window.clearTimeout(historySyncTimerRef.current);
    historySyncTimerRef.current = window.setTimeout(async () => {
      historySyncTimerRef.current = null;
      const res = await fetchRecentResults('car_roulette');
      if (!res.ok || !res.data.results?.length) return;
      // Never reveal a winner before its race is shown.
      if (
        currentRoundRef.current?.status !== 'betting' ||
        phaseLockRef.current ||
        spinIntervalRef.current != null
      ) {
        return;
      }
      const next = res.data.results.slice(0, 10);
      setHistory((prev) => (prev.join('|') === next.join('|') ? prev : next));
    }, delayMs);
  }, []);
  useEffect(() => {
    const onShow = () => {
      if (!document.hidden) scheduleHistorySync(300);
    };
    document.addEventListener('visibilitychange', onShow);
    return () => {
      document.removeEventListener('visibilitychange', onShow);
      if (historySyncTimerRef.current != null) window.clearTimeout(historySyncTimerRef.current);
    };
  }, [scheduleHistorySync]);

  const loadRememberedBets = useCallback((uid: string) => {
    try {
      const raw = localStorage.getItem(`br_repeat_${uid}`);
      const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
      if (!parsed || typeof parsed !== 'object') return;
      const bets: Record<string, number> = {};
      for (const [k, v] of Object.entries(parsed)) {
        const n = Number(v);
        if (Number.isFinite(n) && n > 0 && CAR_BRANDS.some((b) => b.id === k)) bets[k] = n;
      }
      setLastBets(bets);
    } catch {
      /* ignore */
    }
  }, []);

  /**
   * Empty the board for a new round, once per round: the poll, the socket and
   * the post-spin hand-over can all announce it, and a second wipe would hide
   * a bet the player has already placed (and its win).
   */
  const clearedRoundRef = useRef<string | null>(null);
  const clearBoardFor = useCallback(
    (roundId: string) => {
      if (clearedRoundRef.current === roundId) return;
      clearedRoundRef.current = roundId;
      const played = Object.fromEntries(
        Object.entries(currentBetsRef.current).filter(([, a]) => a > 0),
      );
      if (Object.keys(played).length > 0) {
        setLastBets(played);
        const uid = userIdRef.current;
        if (uid) {
          try {
            localStorage.setItem(`br_repeat_${uid}`, JSON.stringify(played));
          } catch {
            /* storage blocked */
          }
        }
      }
      setCurrentBets({});
      setAllBets({});
      setChipOnBox({});
      setPlacedChips([]);
      setFlyingCoins([]);
      landedIdsRef.current.clear();
      void refreshBalance();
      // The finished round is committed before the next one opens.
      scheduleHistorySync(2500);
    },
    [refreshBalance, scheduleHistorySync],
  );

  const launchChipRef = useRef(launchChip);
  launchChipRef.current = launchChip;

  const onCoinDone = useCallback((id: number) => {
    if (landedIdsRef.current.has(id)) return;
    landedIdsRef.current.add(id);
    const coin = flyingRef.current.find((item) => item.id === id);
    setFlyingCoins((prev) => prev.filter((item) => item.id !== id));
    if (!coin || coin.phase !== 'in') return;
    if (cancelledCoinsRef.current.has(id)) {
      cancelledCoinsRef.current.delete(id);
      return;
    }
    const roundStatus = currentRoundRef.current?.status;
    const spinLive = phaseLockRef.current || spinIntervalRef.current != null;
    if (roundStatus !== 'betting' && !(spinLive && roundStatus === 'spinning')) return;
    setPlacedChips((prev) =>
      [
        ...prev,
        {
          id: coin.id,
          brandId: coin.brandId,
          value: coin.value,
          ox: coin.ox,
          oy: coin.oy,
        },
      ].slice(-40),
    );
  }, []);

  const releaseChips = useCallback(
    (winner: { brand?: { id: string }; isUserWin?: boolean } | null) => {
      const chips = placedChipsRef.current;
      const stillFlying = flyingRef.current.filter((coin) => coin.phase === 'in');
      if (chips.length === 0 && stillFlying.length === 0) return;

      const balanceRect = balanceRef.current?.getBoundingClientRect() ?? null;
      const winId = winner?.isUserWin ? winner.brand?.id : null;
      const outgoing: FlyingCoin[] = [];

      const pushOut = (
        brandId: string,
        value: number,
        ox: number,
        oy: number,
        startX: number,
        startY: number,
        cell: DOMRect | null,
      ) => {
        let tx = startX;
        let ty = startY - 90;
        if (winId && brandId === winId && balanceRect) {
          const dest = toStage(
            balanceRect.left + balanceRect.width * 0.72,
            balanceRect.top + balanceRect.height / 2,
          );
          tx = dest.x;
          ty = dest.y;
        } else if (cell) {
          const dest = toStage(
            cell.left + cell.width / 2 + (Math.random() - 0.5) * 24,
            cell.top - cell.height * 0.85,
          );
          tx = dest.x;
          ty = dest.y;
        }
        outgoing.push({
          id: coinSeqRef.current++,
          brandId,
          value,
          x: startX,
          y: startY,
          tx,
          ty,
          phase: 'out',
          ox,
          oy,
        });
      };

      for (const chip of chips.slice(-18)) {
        const cellEl = brandRefs.current[chip.brandId];
        const cell = cellEl?.getBoundingClientRect() ?? null;
        if (!cell) continue;
        const start = toStage(
          cell.left + cell.width * (0.5 + chip.ox * 0.22),
          cell.top + cell.height * (0.46 + chip.oy * 0.18),
        );
        pushOut(chip.brandId, chip.value, chip.ox, chip.oy, start.x, start.y, cell);
      }

      for (const coin of stillFlying) {
        cancelledCoinsRef.current.add(coin.id);
        const cellEl = brandRefs.current[coin.brandId];
        const cell = cellEl?.getBoundingClientRect() ?? null;
        pushOut(coin.brandId, coin.value, coin.ox, coin.oy, coin.tx, coin.ty, cell);
      }

      setPlacedChips([]);
      setChipOnBox({});
      setFlyingCoins(outgoing.slice(-20));
    },
    [toStage],
  );

  const releaseChipsRef = useRef(releaseChips);
  releaseChipsRef.current = releaseChips;

  const betAudioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const audio = new Audio('/sounds/bet.mp3');
    audio.preload = 'auto';
    audio.load();
    betAudioRef.current = audio;
    return () => {
      audio.pause();
      betAudioRef.current = null;
    };
  }, []);

  const playBetSound = useCallback(() => {
    if (isMutedRef.current || sfxVolumeRef.current <= 0.01) return;
    const audio = betAudioRef.current ?? new Audio('/sounds/bet.mp3');
    betAudioRef.current = audio;
    audio.volume = Math.min(1, 0.9 * sfxVolumeRef.current);
    try {
      audio.currentTime = 0;
    } catch {
      /* not seekable until the first bytes arrive */
    }
    void audio.play().catch(() => {});
  }, []);

  const liveAudiosRef = useRef<Set<HTMLAudioElement>>(new Set());

  const playSound = useCallback(
    (soundName: string, opts?: { loop?: boolean; volume?: number }) => {
      if (isMutedRef.current || sfxVolumeRef.current <= 0.01) return null;
      try {
        const audio = new Audio(`/sounds/${soundName}`);
        audio.loop = !!opts?.loop;
        audio.volume = Math.min(1, (opts?.volume ?? 0.6) * sfxVolumeRef.current);
        liveAudiosRef.current.add(audio);
        const drop = () => liveAudiosRef.current.delete(audio);
        audio.addEventListener('ended', drop, { once: true });
        const started = audio.play();
        if (started) {
          started
            .then(() => {
              if (isMutedRef.current) {
                audio.pause();
                drop();
              }
            })
            .catch(() => {
              drop();
            });
        }
        return audio;
      } catch (err) {
        console.error('Sound Error:', err);
        return null;
      }
    },
    [],
  );

  useEffect(() => {
    const unlock = () => {
      const spin = spinAudioRef.current;
      if (
        spin &&
        spin.paused &&
        !isMutedRef.current &&
        (spinningForRoundRef.current || idleRoundRef.current)
      ) {
        void spin.play().catch(() => {});
      }
      // Browsers start Web Audio suspended until the first tap.
      const ctx = getMusicCtx();
      if (ctx && ctx.state === 'suspended') void ctx.resume().catch(() => {});
      const round = currentRoundRef.current;
      if (round?.status === 'betting' && round.id && prevShownSecsRef.current > 0) {
        startTimerSoundRef.current(String(round.id), prevShownSecsRef.current);
      }
    };
    window.addEventListener('pointerdown', unlock);
    return () => window.removeEventListener('pointerdown', unlock);
  }, []);

  const spinAudioRef = useRef<HTMLAudioElement | null>(null);
  const timerAudioRef = useRef<{
    ctx: AudioContext;
    src: AudioBufferSourceNode;
    gain: GainNode;
  } | null>(null);
  const timerAudioGenRef = useRef(0);
  const timerAudioRoundRef = useRef<string | null>(null);
  const timerStartRoundRef = useRef<string | null>(null);
  const startSoundAtRef = useRef(0);
  const timerEndRoundRef = useRef<string | null>(null);
  const idleRoundRef = useRef<string | null>(null);
  const prevShownSecsRef = useRef(0);
  const winPopupTimerRef = useRef<number | null>(null);
  const advanceTimerRef = useRef<number | null>(null);

  const clearWinPopup = useCallback(() => {
    if (winPopupTimerRef.current != null) {
      window.clearTimeout(winPopupTimerRef.current);
      winPopupTimerRef.current = null;
    }
    setWinnerInfo(null);
  }, []);

  const stopSpinSound = useCallback(() => {
    const audio = spinAudioRef.current;
    if (!audio) return;
    audio.pause();
    audio.currentTime = 0;
    spinAudioRef.current = null;
  }, []);

  const stopTimerSound = useCallback(() => {
    timerAudioGenRef.current += 1;
    const node = timerAudioRef.current;
    if (!node) return;
    timerAudioRef.current = null;
    // Short fade instead of a hard cut.
    const t = node.ctx.currentTime;
    try {
      node.gain.gain.cancelScheduledValues(t);
      node.gain.gain.setValueAtTime(node.gain.gain.value, t);
      node.gain.gain.linearRampToValueAtTime(0, t + 0.15);
      node.src.stop(t + 0.16);
    } catch {
      /* already stopped */
    }
  }, []);

  const startTimerSound = useCallback((roundId: string, secs: number) => {
    void secs;
    if (phaseLockRef.current || spinningForRoundRef.current || spinIntervalRef.current != null) return;
    if (isMutedRef.current) return;
    if (musicVolumeRef.current <= 0.01) return;
    // Round music: never compete with the first screen for the network.
    if (showSplashRef.current || document.hidden) return;
    const ctx = getMusicCtx();
    if (!ctx) return;
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
    timerAudioRoundRef.current = roundId;
    // Already playing: the loop just carries on into the new round.
    if (timerAudioRef.current) return;
    const gen = ++timerAudioGenRef.current;
    void loadMusicBuffer(ctx).then((buf) => {
      if (!buf || gen !== timerAudioGenRef.current || timerAudioRef.current) return;
      if (isMutedRef.current || phaseLockRef.current || spinningForRoundRef.current) return;
      if (document.hidden) return;
      // Web Audio loops sample-exact; <audio loop> leaves a gap with MP3.
      const src = ctx.createBufferSource();
      src.buffer = buf.buffer;
      src.loop = true;
      src.loopStart = buf.start;
      src.loopEnd = buf.start + BG_LOOP_SECS;
      const gain = ctx.createGain();
      const t = ctx.currentTime;
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(musicVolumeRef.current, t + 0.3);
      src.connect(gain).connect(ctx.destination);
      src.start(t, buf.start);
      timerAudioRef.current = { ctx, src, gain };
    });
  }, []);
  const startTimerSoundRef = useRef(startTimerSound);
  startTimerSoundRef.current = startTimerSound;

  const startCarSound = useCallback(() => {
    if (isMutedRef.current || sfxVolumeRef.current <= 0.01) return;
    stopTimerSound();
    let audio = spinAudioRef.current;
    if (!audio) {
      const spin = new Audio('/sounds/car/spin.mp3');
      audio = spin;
      spin.preload = 'auto';
      spin.loop = false;
      spin.addEventListener('ended', () => {
        if (spinAudioRef.current !== spin) return;
        if (spinIntervalRef.current == null && !phaseLockRef.current) return;
        spin.currentTime = 0.2;
        void spin.play().catch(() => {});
      });
      spinAudioRef.current = spin;
    }
    audio.loop = false;
    audio.volume = Math.min(1, 0.9 * sfxVolumeRef.current);
    if (audio.paused || audio.ended) {
      if (audio.ended) audio.currentTime = 0;
      void audio.play().then(() => {
        if (isMutedRef.current) audio.pause();
      }).catch(() => {});
    }
  }, [stopTimerSound]);

  useEffect(() => {
    if (isMuted) {
      stopSpinSound();
      stopTimerSound();
      for (const audio of liveAudiosRef.current) {
        audio.pause();
        try {
          audio.currentTime = 0;
        } catch {
          /* stream may not be seekable yet */
        }
      }
      liveAudiosRef.current.clear();
      return;
    }
    const round = currentRoundRef.current;
    const secs = prevShownSecsRef.current;
      if (
        round?.status === 'betting' &&
        round.id &&
        secs > 0 &&
        !phaseLockRef.current &&
        !spinningForRoundRef.current
      ) {
      startTimerSound(String(round.id), secs);
    }
    if (spinIntervalRef.current != null) startCarSound();
  }, [isMuted, stopSpinSound, stopTimerSound, startTimerSound, startCarSound]);

  // App in background: no sound (the round music restarts by itself on return).
  useEffect(() => {
    const onVisibility = () => {
      if (!document.hidden) return;
      stopTimerSound();
      spinAudioRef.current?.pause();
      for (const audio of liveAudiosRef.current) audio.pause();
      liveAudiosRef.current.clear();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      stopTimerSound();
      stopSpinSound();
    };
  }, [stopTimerSound, stopSpinSound]);

  useEffect(() => {
    const music = timerAudioRef.current;
    if (music) {
      if (musicVolume <= 0.01) stopTimerSound();
      else music.gain.gain.setTargetAtTime(musicVolume, music.ctx.currentTime, 0.05);
    }
    const spin = spinAudioRef.current;
    if (spin) spin.volume = Math.min(1, 0.9 * sfxVolume);
  }, [musicVolume, sfxVolume, stopTimerSound]);

  const triggerSpin = useCallback(
    (winnerId: string, roundId: string) => {
      if (!winnerId || !roundId) return;
      if (playedSpinRoundRef.current === roundId) return;
      if (spinningForRoundRef.current === roundId) return;

      // Mid-round join: mark spun, skip animation.
      if (isPageJustLoaded.current) {
        playedSpinRoundRef.current = roundId;
        spinningForRoundRef.current = roundId;
        owedSpinRoundRef.current = null;
        setIsSpinning(true);
        return;
      }

      playedSpinRoundRef.current = roundId;
      owedSpinRoundRef.current = null;
      spinningForRoundRef.current = roundId;
      phaseLockRef.current = true;
      setRoundBusy(true);
      setShowStartBetting(false);
      if (spinIntervalRef.current != null) {
        window.clearInterval(spinIntervalRef.current);
        spinIntervalRef.current = null;
      }

      setIsSpinning(true);
      setWinningBrand(null);
      setPendingWinner(null);
      clearWinPopup();
      idleRoundRef.current = null;
      stopTimerSound();
      startCarSound();

      const winner = CAR_BRANDS.find((b) => b.id === winnerId) || CAR_BRANDS[0];
      const targetRing = pickWinRingIndex(winner.id);

      // The reveal comes before the server settles (15 s spin): `win` is null
      // until then, so derive it from the winning stake.
      const fetchWinner = async (myStake: number, myBet: number): Promise<WinnerInfo> => {
        const liveRound = currentRoundRef.current;
        const sameLive = String(liveRound?.id ?? '') === roundId;
        // Car rounds have no round_number: use the close time (UTC, same for
        // every player) as MMDDhhmmss, like the reference's long round no.
        const closeMs = sameLive ? Date.parse(String(liveRound?.betting_ends_at ?? '')) : NaN;
        const pad = (n: number) => String(n).padStart(2, '0');
        const roundNo =
          sameLive && liveRound?.round_number != null
            ? String(liveRound.round_number)
            : Number.isFinite(closeMs)
              ? (() => {
                  const d = new Date(closeMs);
                  return `${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
                })()
              : roundId.replace(/-/g, '').slice(-8).toUpperCase();
        const base = { brand: winner, myBet, roundNo, myWin: myStake * winner.multiplier };
        const none: WinnerInfo = {
          ...base,
          name: 'No Winner This Round',
          amount: 0,
          avatar: '/splash_logo.webp',
          isUserWin: false,
          top: [],
        };
        const mine: WinnerInfo = {
          ...base,
          name: 'You',
          amount: myStake * winner.multiplier,
          avatar: '/splash_logo.webp',
          isUserWin: true,
          top: [{ name: 'You', avatar: '/splash_logo.webp', amount: myStake * winner.multiplier }],
        };
        if (!getStoredApiKey()) return myStake > 0 ? mine : none;
        const res = await Promise.race([
          fetchRoundRank('car_roulette', roundId, 3),
          new Promise<null>((r) => window.setTimeout(() => r(null), 2500)),
        ]);
        const rows = res?.ok ? res.data.rows : [];
        const top = rows.slice(0, 3).map((row) => ({
          name: row.username,
          avatar: row.avatarUrl || '/splash_logo.webp',
          amount: Number(row.win ?? (row.bet ?? row.amount) * winner.multiplier),
        }));
        if (!top[0]) return myStake > 0 ? mine : none;
        return {
          ...base,
          name: top[0].name,
          amount: top[0].amount,
          avatar: top[0].avatar,
          isUserWin: rows[0].playerId === userIdRef.current || myStake > 0,
          top,
        };
      };

      // 4 laps: the spin starts at "Go", so it must end before the next round.
      const laps = 4;
      const steps = laps * RING_ICONS.length + targetRing;
      let step = 0;
      const tickMs = lite ? 70 : 90;
      setWinLogoIndex(null);
      lightRing(0);

      spinIntervalRef.current = window.setInterval(() => {
        step += 1;
        const idx = step % RING_ICONS.length;
        lightRing(idx);
        if (step % 8 === 0) startCarSound();
        if (step >= steps) {
          if (spinIntervalRef.current != null) {
            window.clearInterval(spinIntervalRef.current);
            spinIntervalRef.current = null;
          }
          lightRing(null);
          setWinLogoIndex(targetRing);
          setIsSpinning(false);
          setWinningBrand(winner);
          setHistory((prev) => [winner.id, ...prev].slice(0, 10));
          stopSpinSound();
          playSound('car/win.mp3', { volume: 0.9 });
          // Keep the next timer hidden until the wheel has stopped and the win popup is done.
          winPopupTimerRef.current = window.setTimeout(() => {
            winPopupTimerRef.current = null;
            // Read now, not at spin start: a bet refused at the close is undone.
            const myStake = currentBetsRef.current[winner.id] || 0;
            if (myStake > 0) {
              void import('@/lib/flutter-bridge').then(({ reportGameWin }) =>
                reportGameWin({
                  gameSlug: 'car_roulette',
                  gameName: 'Bounty Racing',
                  winCoins: myStake * winner.multiplier,
                  multiplier: winner.multiplier,
                  betAmount: myStake,
                }),
              );
            }
            const myBet = Object.values(currentBetsRef.current).reduce(
              (sum: number, v) => sum + (Number(v) || 0),
              0,
            );
            void fetchWinner(myStake, myBet).then((winnerData) => {
              setWinnerInfo(winnerData);
              releaseChipsRef.current(winnerData);
              window.setTimeout(() => {
                setWinnerInfo(null);
                phaseLockRef.current = false;
                spinningForRoundRef.current = null;
                setRoundBusy(false);
                void advanceAfterSpinRef.current?.(roundId);
              }, RESULT_SHEET_MS);
            });
          }, 700);
        }
      }, tickMs);
    },
    [lite, lightRing, playSound, stopSpinSound, stopTimerSound, startCarSound, clearWinPopup],
  );

  const maybeStartSpin = useCallback(
    (round: {
      id?: string | null;
      status?: string | null;
      winner_result?: string | null;
    } | null) => {
      if (!round?.id || round.status !== 'spinning' || !round.winner_result) return;
      if (helpOpenRef.current) return;
      const roundId = String(round.id);
      if (playedSpinRoundRef.current === roundId) return;
      if (phaseLockRef.current) return;
      if (spinningForRoundRef.current != null) return;

      // Timer already hit 00 here: no need to wait for betting_ends_at.
      const owed = owedSpinRoundRef.current === roundId;
      const sameRound = String(currentRoundRef.current?.id || '') === roundId;
      const endRaw = sameRound ? currentRoundRef.current?.betting_ends_at : null;
      const endMs = endRaw ? new Date(String(endRaw)).getTime() : NaN;
      const now = Date.now() - skewMsRef.current;
      let waitMs = !owed && Number.isFinite(endMs) ? endMs - now : 0;
      // Watched the betting close: the wheel waits for "Go" of STOP → Ready → Go.
      if (openSeenRoundRef.current === roundId) {
        const shown = stopShownRef.current;
        waitMs =
          shown && shown.id === roundId
            ? shown.at + SPIN_AFTER_CLOSE_MS - Date.now()
            : Number.isFinite(endMs)
              ? endMs + SPIN_AFTER_CLOSE_MS - now
              : 0;
      }
      if (waitMs > 150) {
        if (spinDelayRoundRef.current === roundId) return;
        spinDelayRoundRef.current = roundId;
        window.setTimeout(() => {
          if (spinDelayRoundRef.current === roundId) spinDelayRoundRef.current = null;
          const live = currentRoundRef.current;
          if (!live || String(live.id) !== roundId) return;
          if (live.status !== 'spinning' || !live.winner_result) return;
          triggerSpin(String(live.winner_result), roundId);
        }, waitMs);
        return;
      }

      triggerSpin(String(round.winner_result), roundId);
    },
    [triggerSpin],
  );

  const maybeStartSpinRef = useRef(maybeStartSpin);
  maybeStartSpinRef.current = maybeStartSpin;
  const spinDelayRoundRef = useRef<string | null>(null);
  // Round whose betting clock we have seen counting (> 0). A new round
  // arrives while the clock still shows the old 00, which is not a close.
  const openSeenRoundRef = useRef<string | null>(null);
  const stopShownRef = useRef<{ id: string; at: number } | null>(null);
  const advanceAfterSpinRef = useRef<
    ((roundId?: string | null) => Promise<void>) | null
  >(null);

  const { clock, clockActive, seedClockFromRound, pollNow } =
    useGameRoundSocket({
      slug: 'car_roulette',
      enabled: true,
      onRound: (round) => {
        const gid = (round as { game_id?: string }).game_id;
        if (gid) {
          setGameId(String(gid));
          gameIdRef.current = String(gid);
        }
        const prevId = currentRoundRef.current?.id ? String(currentRoundRef.current.id) : '';
        const prevEnd = currentRoundRef.current?.betting_ends_at
          ? new Date(String(currentRoundRef.current.betting_ends_at)).getTime()
          : NaN;
        const prevEnded =
          currentRoundRef.current?.status === 'betting' &&
          Number.isFinite(prevEnd) &&
          Date.now() - skewMsRef.current >= prevEnd - 400;
        if (
          round.status === 'betting' &&
          prevId &&
          String(round.id) !== prevId &&
          prevEnded &&
          playedSpinRoundRef.current !== prevId
        ) {
          // Missed that spin (network gap): drop it and join the open round —
          // waiting for it would freeze the board.
          owedSpinRoundRef.current = null;
        }
        if (
          round.status === 'betting' &&
          (phaseLockRef.current || spinIntervalRef.current != null)
        ) {
          return;
        }
        if (round.status === 'betting') {
          seedClockFromRound(round);
        }
        setCurrentRound((prev: any) => ({
          ...(prev || {}),
          ...round,
          game_id: gameIdRef.current || gid || prev?.game_id,
        }));
        // Fallback if onSpinning was skipped (winner arrived late / race).
        maybeStartSpinRef.current(round);
      },
      onBetting: (round) => {
        try {
          if (phaseLockRef.current || spinIntervalRef.current != null) return;
          // Don't abort an in-flight ring animation — let it finish.
          const midSpin = spinIntervalRef.current != null;
          if (!midSpin) {
            spinningForRoundRef.current = null;
            setIsSpinning(false);
            lightRing(null);
            setWinLogoIndex(null);
          }
          setWinningBrand(null);
          // Keep winner banner a moment if spin UI still showing; otherwise clear.
          if (!midSpin) setWinnerInfo(null);
          setPendingWinner(null);
          clearBoardFor(String(round.id));
          setShowStartBetting(true);
          setTimeout(() => setShowStartBetting(false), 2000);
        } catch (err) {
          console.error('[GamePage] onBetting error:', err);
        }
      },
      onSpinning: (round) => {
        try {
          maybeStartSpinRef.current(round);
        } catch (err) {
          console.error('[GamePage] onSpinning error:', err);
        }
      },
    });

  skewMsRef.current = clock.skewMsRef.current;

  /** Open next betting as soon as spinning phase is done (animation or server end). */
  const advanceAfterSpin = useCallback(
    async (roundId?: string | null) => {
      const id = roundId || currentRoundRef.current?.id;
      if (!id || phaseLockRef.current || spinAdvanceRoundRef.current === String(id)) return;

      const res0 = await fetchGameRound('car_roulette');
      if (advanceTimerRef.current != null) window.clearTimeout(advanceTimerRef.current);
      if (!res0.ok || !res0.data.round) {
        // Network blip: keep trying, or the board stays on the old round.
        advanceTimerRef.current = window.setTimeout(
          () => void advanceAfterSpinRef.current?.(String(id)),
          1500,
        );
        return;
      }
      const cur = res0.data.round as Record<string, unknown>;

      // Already on next betting — just sync UI clock.
      if (cur.status === 'betting' && String(cur.id) !== String(id)) {
        spinAdvanceRoundRef.current = String(id);
        setCurrentRound((prev: any) => ({
          ...(prev || {}),
          ...cur,
          game_id: gameIdRef.current || prev?.game_id,
        }));
        seedClockFromRound(cur as { status?: string; betting_ends_at?: string });
        clearBoardFor(String(cur.id));
        return;
      }

      // Still spinning on the server: look again just after its phase ends.
      const spinEnds = cur.spinning_ends_at
        ? new Date(String(cur.spinning_ends_at)).getTime()
        : NaN;
      const left = spinEnds - (Date.now() - skewMsRef.current);
      advanceTimerRef.current = window.setTimeout(
        () => void advanceAfterSpinRef.current?.(String(id)),
        Number.isFinite(left) && left > 0 ? left + 300 : 1000,
      );
    },
    [seedClockFromRound, clearBoardFor],
  );
  advanceAfterSpinRef.current = advanceAfterSpin;

  useEffect(
    () => () => {
      if (spinIntervalRef.current != null) window.clearInterval(spinIntervalRef.current);
      if (advanceTimerRef.current != null) window.clearTimeout(advanceTimerRef.current);
      if (winPopupTimerRef.current != null) window.clearTimeout(winPopupTimerRef.current);
      spinIntervalRef.current = null;
    },
    [],
  );

  const handleCloseGame = () => {
    void import('@/lib/flutter-bridge').then(({ closeGame }) => closeGame());
  };


  // Splash: CSS fill is the source of truth (survives Strict Mode remounts).
  useEffect(() => {
    const forceDone = window.setTimeout(() => {
      setLoadingProgress(100);
      setShowSplash(false);
      // Allow spins shortly after splash — don't wait on slow auth.
      window.setTimeout(() => {
        isPageJustLoaded.current = false;
      }, 800);
    }, 2800);
    return () => window.clearTimeout(forceDone);
  }, []);

  // Auth + first round seed — independent of splash animation. Mount-once.
  useEffect(() => {
    let cancelled = false;

    const withTimeout = async <T,>(promise: Promise<T>, ms: number): Promise<T | null> => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      try {
        return await Promise.race([
          promise,
          new Promise<null>((resolve) => {
            timer = setTimeout(() => resolve(null), ms);
          }),
        ]);
      } finally {
        if (timer) clearTimeout(timer);
      }
    };

    const init = async () => {
      setAuthStatus('Loading...');
      setLoadingProgress((p) => (p < 15 ? 15 : p));

      const params = new URLSearchParams(window.location.search);
      const token = params.get('token');
      const urlKey = getApiKeyFromUrl();
      if (urlKey) storeApiKey(urlKey);
      const apiKey = urlKey || getStoredApiKey();

      let currentUserId: string | null = null;

      try {
        if (apiKey) {
          setAuthStatus('Verifying API key...');
          const boot = await withTimeout(bootstrapPlayerSession('car_roulette'), 10000);
          if (cancelled) return;
          if (boot?.playerId) {
            currentUserId = boot.playerId;
            setUserId(boot.playerId);
            loadRememberedBets(boot.playerId);
            setBalance(boot.balance);
            setAuthStatus('Authorized!');
            if (boot.gameId) {
              setGameId(boot.gameId);
              gameIdRef.current = boot.gameId;
            }
            // Past winners (newest first here): results strip is full on open.
            if (boot.recentResults.length) {
              setHistory([...boot.recentResults].reverse().slice(0, 10));
            }
            if (boot.round) {
              setCurrentRound(boot.round);
              seedClockFromRound(boot.round);
            }
          } else {
            setAuthStatus('Connection problem, retrying...');
          }
        } else if (token) {
          const cleanToken = token.trim();
          setAuthStatus(`Verifying... (${cleanToken.length} chars)`);
          const currentUser = await withTimeout(
            applyWebViewAccessToken(cleanToken),
            8000,
          );
          if (cancelled) return;
          if (!currentUser) {
            setAuthStatus('Rejected: session failed');
          } else {
            currentUserId = currentUser.id;
            setUserId(currentUser.id);
            loadRememberedBets(currentUser.id);
            setAuthStatus('User Verified!');
            const { data: userData } = await (await getSupabase())
              .from('users')
              .select('coins')
              .eq('id', currentUser.id)
              .single();
            if (userData) setBalance(userData.coins);
          }
        }

        if (!currentUserId && !apiKey) {
          const supabase = await getSupabase();
          const authRes = await withTimeout(supabase.auth.getUser(), 5000);
          if (cancelled) return;
          const user = authRes?.data?.user;
          if (user) {
            currentUserId = user.id;
            setUserId(user.id);
            loadRememberedBets(user.id);
            const { data: userData } = await (await getSupabase())
              .from('users')
              .select('coins')
              .eq('id', user.id)
              .single();
            if (userData) setBalance(userData.coins);
            setAuthStatus('Authorized!');
          }
        }

        if (!currentUserId) {
          console.warn('[AuthDebug] No user found after all checks.');
          setAuthStatus(apiKey || token ? 'Invalid Session' : 'Guest Mode');
        }

        setLoadingProgress((p) => (p < 55 ? 55 : p));

        const config = gameIdRef.current
          ? null
          : await withTimeout(fetchGameConfig('car_roulette'), 10000);
        if (cancelled) return;
        if (config?.ok) {
          setGameId(config.data.id);
          gameIdRef.current = config.data.id;
          const round = await withTimeout(fetchGameRound('car_roulette'), 10000);
          if (cancelled) return;
          if (round?.ok && round.data.round) {
            setCurrentRound(round.data.round);
            seedClockFromRound(round.data.round);
          }
        }
        setLoadingProgress((p) => (p < 90 ? 90 : p));
      } catch (err) {
        console.error('[AuthDebug] Init error:', err);
        setAuthStatus('Load error — continuing');
      }

      // Fallback if splash effect already cleared this.
      window.setTimeout(() => {
        isPageJustLoaded.current = false;
      }, 500);
    };

    void init();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-once boot
  }, []);

  /** Betting is open on the server round and on the local clock. */
  const bettingOpenNow = useCallback(() => {
    if (isSpinning || !currentRound || currentRound.status !== 'betting') return false;
    // Local timer ended — stop bets immediately (don't wait for server status lag).
    const endMs = clock.endsAtMsRef.current;
    if (endMs != null && Number.isFinite(endMs)) {
      const nowAligned = Date.now() - clock.skewMsRef.current;
      if (nowAligned >= endMs) return false;
    }
    return true;
  }, [isSpinning, currentRound, clock]);

  /** One bet of `stake` on a brand (chip flight + server call). True if placed. */
  const placeStake = useCallback(async (brandId: string, stake: number): Promise<boolean> => {
    if (!currentRound) return false;
    const before = shownBalanceRef.current;
    inFlightStakeRef.current += stake;
    const nextShown = Math.max(0, shownBalanceRef.current - stake);
    shownBalanceRef.current = nextShown;
    setBalance(nextShown);
    setCurrentBets(prev => ({
      ...prev,
      [brandId]: (prev[brandId] || 0) + stake
    }));
    setChipOnBox((prev) => ({ ...prev, [brandId]: stake }));
    playBetSound();

    const coinId = launchChip(
      brandId,
      stake,
      chipBtnRefs.current[stake] || personIconRef.current,
    );
    const undoChip = () => {
      if (coinId == null) return;
      cancelledCoinsRef.current.add(coinId);
      setFlyingCoins((prev) => prev.filter((coin) => coin.id !== coinId));
      setPlacedChips((prev) => prev.filter((chip) => chip.id !== coinId));
      setChipOnBox((prev) => {
        if ((currentBets[brandId] || 0) > 0) return prev;
        const next = { ...prev };
        delete next[brandId];
        return next;
      });
    };
    const releaseStake = () => {
      inFlightStakeRef.current = Math.max(0, inFlightStakeRef.current - stake);
    };
    const showAfterServer = (serverCoins: number) => {
      const next = Math.max(0, serverCoins - inFlightStakeRef.current);
      if (next > shownBalanceRef.current) return;
      shownBalanceRef.current = next;
      setBalance(next);
    };
    const undoStake = () => {
      setCurrentBets(prev => ({
        ...prev,
        [brandId]: (prev[brandId] || 0) - stake
      }));
      undoChip();
    };

    if (getStoredApiKey()) {
      const betRes = await placeGameBet({
        slug: 'car_roulette',
        option: brandId,
        amount: stake,
        roundId: currentRound.id,
      });
      if (!betRes.ok) {
        releaseStake();
        const clockOver = (() => {
          const endMs = clock.endsAtMsRef.current;
          if (endMs == null || !Number.isFinite(endMs)) return false;
          return Date.now() - clock.skewMsRef.current >= endMs;
        })();
        const quiet =
          clockOver ||
          /betting closed|timed out|network error/i.test(betRes.error || '');
        if (!betRes.status) {
          const me = await fetchMe();
          if (me.ok) {
            showAfterServer(me.data.player.coins);
            if (me.data.player.coins > before - stake) {
              undoStake();
              if (!quiet) showToast(betRes.error);
              return false;
            }
            // Debited after all: the bet went through.
            return true;
          }
        }
        shownBalanceRef.current += stake;
        setBalance(shownBalanceRef.current);
        undoStake();
        if (!quiet) showToast(betRes.error);
        return false;
      } else {
        releaseStake();
        showAfterServer(betRes.data.balance);
        if (inFlightStakeRef.current === 0) {
          const me = await fetchMe();
          if (me.ok && inFlightStakeRef.current === 0) {
            shownBalanceRef.current = me.data.player.coins;
            setBalance(me.data.player.coins);
          }
        }
      }
      return true;
    }

    const { error } = await (await getSupabase()).rpc('place_game_bet', {
      p_round_id: currentRound.id,
      p_option: brandId,
      p_amount: stake
    });

    if (error) {
      setBalance(prev => prev + stake);
      setCurrentBets(prev => ({
        ...prev,
        [brandId]: (prev[brandId] || 0) - stake
      }));
      undoChip();
      showToast(parseBetRpcError(error));
      return false;
    }
    return true;
  }, [currentRound, currentBets, showToast, clock, launchChip, playBetSound]);

  const placeBet = useCallback(async (brandId: string) => {
    if (!bettingOpenNow()) return;
    const now = Date.now();
    if (now - lastBetTapRef.current < BET_TAP_DEBOUNCE_MS) return;
    lastBetTapRef.current = now;

    if (balance < selectedChip) {
      console.log('[GamePage] Insufficient balance. Redirecting to wallet...');
      void import('@/lib/flutter-bridge').then(({ openWallet }) => openWallet());
      return;
    }
    await placeStake(brandId, selectedChip);
  }, [bettingOpenNow, balance, selectedChip, placeStake]);

  /** REPEAT: last round's bets again, once per betting round. */
  const repeatBets = useCallback(async () => {
    const roundId = currentRound?.id ? String(currentRound.id) : null;
    if (!roundId || !bettingOpenNow()) {
      showToast('Wait for next betting round');
      return;
    }
    if (repeatingRef.current || repeatedRound === roundId) return;
    const entries = Object.entries(lastBets).filter(([, a]) => a > 0);
    if (entries.length === 0) {
      showToast('No previous bets to repeat');
      return;
    }
    const need = entries.reduce((sum, [, a]) => sum + a, 0);
    if (balance < need) {
      showToast('Not enough coins to repeat');
      return;
    }
    repeatingRef.current = true;
    setRepeatedRound(roundId);
    try {
      // All at once: one by one could run past the betting close.
      const oks = await Promise.all(entries.map(([brandId, amount]) => placeStake(brandId, amount)));
      if (!oks.some(Boolean) && String(currentRoundRef.current?.id) === roundId) {
        setRepeatedRound(null);
      }
    } finally {
      repeatingRef.current = false;
    }
  }, [currentRound, bettingOpenNow, repeatedRound, lastBets, balance, showToast, placeStake]);

  // Sounds follow the number on screen, not the late server tick.
  const onShownSecsRef = useRef<
    (secs: number, roundId: string | null, status: string | null) => void
  >(() => {});
  onShownSecsRef.current = (secs, roundId, status) => {
    const prev = prevShownSecsRef.current;
    prevShownSecsRef.current = secs;
    if (phaseLockRef.current || spinIntervalRef.current != null) return;
    if (!roundId || status !== 'betting') {
      stopTimerSound();
      return;
    }

    if (secs > 0) {
      startTimerSound(roundId, secs);
      if (roundId !== timerStartRoundRef.current && (secs > prev + 1 || prev === 0)) {
        timerStartRoundRef.current = roundId;
        if (spinningForRoundRef.current == null) stopSpinSound();
        const nowMs = Date.now();
        if (nowMs - startSoundAtRef.current > 2500) {
          startSoundAtRef.current = nowMs;
          playSound('car/start.mp3', { volume: 0.9 });
        }
        setShowStartBetting(true);
        window.setTimeout(() => setShowStartBetting(false), 1800);
      }
    }

    if (secs === 0 && prev > 0 && timerEndRoundRef.current !== roundId) {
      const endRaw = currentRoundRef.current?.betting_ends_at;
      const endMs = endRaw ? new Date(endRaw).getTime() : NaN;
      const nowAligned = Date.now() - skewMsRef.current;
      if (Number.isFinite(endMs) && nowAligned < endMs - 400) return;
      timerEndRoundRef.current = roundId;
      stopTimerSound();
      playSound('car/stop-ready-go.mp3', { volume: 0.95 });
    }
  };

  // Previous win highlight stays dim until the next spin. Clear it as soon
  // as the next betting window is actually open, so every car can be bet.
  useEffect(() => {
    if (roundBusy || countdownSecs <= 0) return;
    if (currentRound?.status !== 'betting') return;
    if (winningBrand) setWinningBrand(null);
    setWinLogoIndex(null);
  }, [currentRound?.id, currentRound?.status, roundBusy, countdownSecs, winningBrand]);
  useEffect(() => {
    maybeStartSpin(currentRound);
  }, [currentRound?.id, currentRound?.status, currentRound?.winner_result, maybeStartSpin]);

  // "STOP BETTING" once per round: when the clock shows 00 while betting, or
  // when the server's spin arrives first (whichever comes first).
  const stopBannerRoundRef = useRef<string | null>(null);
  useEffect(() => {
    const id = currentRound?.id ? String(currentRound.id) : null;
    if (!id || stopBannerRoundRef.current === id) return;
    if (currentRound?.status === 'betting' && countdownSecs > 0) {
      openSeenRoundRef.current = id;
      return;
    }
    const closed =
      (currentRound?.status === 'betting' && countdownSecs === 0 && !roundBusy) ||
      currentRound?.status === 'spinning';
    if (!closed) return;
    // Never saw this round open (page opened late): no banner.
    if (openSeenRoundRef.current !== id) {
      if (currentRound?.status === 'spinning') stopBannerRoundRef.current = id;
      return;
    }
    stopBannerRoundRef.current = id;
    stopShownRef.current = { id, at: Date.now() };
    setShowStartBetting(false);
    setClosePhase('stop');
    // Not cleared on re-run: the status flips to spinning right after, and
    // the sequence must still run to the end.
    window.setTimeout(() => setClosePhase('ready'), 2700);
    window.setTimeout(() => setClosePhase('go'), SPIN_AFTER_CLOSE_MS);
    window.setTimeout(() => setClosePhase(null), 4500);
  }, [currentRound?.id, currentRound?.status, countdownSecs, roundBusy]);

  // Timer hit 0 — wait for the server's spin.
  useEffect(() => {
    if (phaseLockRef.current) return;
    if (countdownSecs !== 0) return;
    if (currentRound?.status !== 'betting' || !currentRound?.id) return;

    const roundId = String(currentRound.id);
    // Stale 00 with a still-open betting window → re-seed clock, do not tick.
    if (currentRound.betting_ends_at) {
      const endMs = new Date(currentRound.betting_ends_at).getTime();
      const nowAligned = Date.now() - clock.skewMsRef.current;
      if (Number.isFinite(endMs) && nowAligned < endMs - 400) {
        seedClockFromRound(currentRound);
        return;
      }
    }
    if (tickedRoundRef.current === roundId) return;
    tickedRoundRef.current = roundId;
    owedSpinRoundRef.current = roundId;

    // The gateway pushes the spin; this only covers a missed push. The round
    // engine runs on the server — a client never advances it.
    const id = window.setInterval(() => void pollNow(), 1000);
    return () => {
      window.clearInterval(id);
      if (playedSpinRoundRef.current !== roundId) tickedRoundRef.current = null;
    };
  }, [
    countdownSecs,
    currentRound?.id,
    currentRound?.status,
    currentRound?.betting_ends_at,
    clock,
    seedClockFromRound,
    pollNow,
  ]);

  // Always re-seed from the React round — do not depend on socket connected flag.
  useEffect(() => {
    if (!currentRound || currentRound.status !== 'betting') return;
    seedClockFromRound(currentRound);
  }, [currentRound?.id, currentRound?.status, currentRound?.betting_ends_at, seedClockFromRound]);

  // Spinning phase ended on server — force next betting (cron can lag several seconds).
  useEffect(() => {
    if (currentRound?.status !== 'spinning' || !currentRound?.id) return;
    const endsAt =
      currentRound.spinning_ends_at || currentRound.round_ends_at || null;
    if (!endsAt) return;

    const endMs = new Date(endsAt).getTime();
    if (!Number.isFinite(endMs)) return;

    const delay = Math.max(
      0,
      endMs - (Date.now() - skewMsRef.current) - 400,
    );
    const timer = window.setTimeout(() => {
      void advanceAfterSpin(String(currentRound.id));
    }, delay);
    return () => window.clearTimeout(timer);
  }, [
    currentRound?.id,
    currentRound?.status,
    currentRound?.spinning_ends_at,
    currentRound?.round_ends_at,
    advanceAfterSpin,
  ]);

  const timerActive =
    currentRound?.status === 'betting' || clockActive;

  // Stable refs — do NOT restart rAF on every poll/setState (that froze the timer).
  const endsAtMsRef = clock.endsAtMsRef;
  const clockSkewRef = clock.skewMsRef;

  useEffect(() => {
    const tick = () => {
      if (phaseLockRef.current || spinIntervalRef.current != null) {
        setCountdownSecs((prev) => (prev === 0 ? prev : 0));
        return;
      }
      if (helpOpenRef.current) {
        return;
      }
      const round = currentRoundRef.current;
      let secs = 0;
      if (round?.status === 'betting' && round?.betting_ends_at) {
        const endMs = new Date(round.betting_ends_at).getTime();
        if (Number.isFinite(endMs)) {
          endsAtMsRef.current = endMs;
          skewMsRef.current = clockSkewRef.current;
          const nowAligned = Date.now() - clockSkewRef.current;
          const left = endMs - nowAligned;
          secs = Math.max(0, Math.floor(left / 1000));
          if (secs === 0 && left > 400) secs = 1;
        }
      }
      onShownSecsRef.current(
        secs,
        round?.id ? String(round.id) : null,
        round?.status ? String(round.status) : null,
      );
      setCountdownSecs((prev) => (prev === secs ? prev : secs));
    };
    tick();
    // Whole seconds only: 10 Hz instead of every frame, none while hidden.
    const id = window.setInterval(() => {
      if (!document.hidden) tick();
    }, 100);
    return () => window.clearInterval(id);
  }, [endsAtMsRef, clockSkewRef]);

  const canRepeat =
    !!userId &&
    !roundBusy &&
    !isSpinning &&
    currentRound?.status === 'betting' &&
    countdownSecs > 0 &&
    repeatedRound !== String(currentRound?.id) &&
    Object.values(lastBets).some((a) => a > 0);
  const timerLabel = roundBusy
    ? '00'
    : String(Math.max(0, countdownSecs)).padStart(2, '0');

  const frameStyle = {
    '--available-frame-w': `${width ? width / scale : MIN_FRAME_WIDTH}px`,
    '--frame-h': `${height ? height / scale : MIN_FRAME_HEIGHT}px`,
    transform: `scale(${scale})`,
  } as CSSProperties;

  return (
    <div
      data-loading={showSplash}
      className={`game-viewport ${styles.root}`}
    >
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className={styles.toast}
          >
            {toast}
          </motion.div>
        )}
      </AnimatePresence>

      {showSplash && (
        <div className="fixed inset-0 z-[200] bg-[#12081c]">
          {/* Full screen at any size (half-screen sheets too); logo sits ~37% down. */}
          <div className="absolute inset-0">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/assets/splach-screen.jpeg"
              alt="Bounty Racing Splash"
              className="absolute inset-0 h-full w-full object-cover"
              style={{ objectPosition: '50% 32%' }}
              draggable={false}
            />
            <div className="absolute inset-x-0 bottom-10 z-10 flex flex-col items-center px-6">
              <div className="w-48 h-2 rounded-full bg-white/15 overflow-hidden">
                <div
                  className={styles.splashBarFill}
                  onAnimationEnd={() => {
                    setLoadingProgress(100);
                    setShowSplash(false);
                  }}
                />
              </div>
              <p className="mt-3 text-[10px] font-black uppercase tracking-[0.35em] text-white/70">
                {authStatus}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Always mounted — same as football — so mobile frame measures correctly */}
      <div ref={viewportRef} className="game-viewport-content">
        <div className={styles.frame} style={frameStyle}>
          <div ref={hudRef} className={styles.hud} style={{ pointerEvents: 'auto' }}>
            <div className={styles.topBar}>
              <div className={styles.gameLogo} aria-hidden />

              <div className={styles.hudStrip}>
                <div className={styles.stripLeft}>
                  <button
                    type="button"
                    className={styles.sideIconBtn}
                    aria-label="Back"
                    onClick={handleCloseGame}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src="/footbal2/back_button.webp" alt="" draggable={false} />
                  </button>
                  <button
                    type="button"
                    ref={(el) => {
                      personIconRef.current = el;
                    }}
                    className={styles.sideIconBtn}
                    aria-label="Players"
                    onClick={() => setPlayersOpen(true)}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src="/footbal2/players_button.webp" alt="" draggable={false} />
                  </button>
                </div>

                <div ref={balanceRef} className={styles.balanceBar} aria-label="Balance">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/football/balance.webp"
                    alt=""
                    className={styles.balanceBarImg}
                    draggable={false}
                  />
                  <span className={styles.balanceValue}>
                    {balance.toLocaleString()}
                  </span>
                </div>

                <div className={styles.stripRight}>
                  <div className={styles.stripRightTop}>
                    <button
                      type="button"
                      className={`${styles.sideIconBtn} ${styles.sideIconBtnLg}`}
                      aria-label="Help"
                      onClick={() => {
                        helpOpenRef.current = true;
                        setHelpTab('rules');
                        setHelpOpen(true);
                      }}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src="/football/help_button.webp" alt="" draggable={false} />
                    </button>
                    <button
                      type="button"
                      className={`${styles.sideIconBtn} ${styles.sideIconBtnLg} ${isMuted ? styles.sideIconMuted : ''}`}
                      aria-label={isMuted ? 'Unmute' : 'Mute'}
                      onClick={() => setIsMuted((muted) => !muted)}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src="/football/volume_button.webp" alt="" draggable={false} />
                      {isMuted && <span className={styles.muteSlash} />}
                    </button>
                  </div>
                  <div className={styles.wifiStatus} aria-label={`Ping ${ping}ms`}>
                    <span className={styles.wifiPing}>{ping}ms</span>
                  </div>
                  <div
                    className={`${styles.alarmTimer} ${
                      timerActive && countdownSecs > 0 && countdownSecs <= 5
                        ? styles.alarmTimerUrgent
                        : ''
                    }`}
                    aria-label={`Time ${timerLabel}`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src="/football/taimer.webp"
                      alt=""
                      className={styles.alarmTimerImg}
                      draggable={false}
                    />
                    <span className={styles.alarmTimerValue}>{timerLabel}</span>
                  </div>
                </div>
              </div>

              <div className={styles.metaCol}>
                <div className={styles.roundLabel}>
                  Round:{currentRound?.id?.toString().slice(-4) || '000'}
                </div>
              </div>
            </div>

            <section className="relative flex min-h-0 w-full flex-1 flex-col items-center justify-center px-2">
              <div className={styles.wheelWrap} ref={wheelWrapRef}>
              <CarWheel
                brands={CAR_BRANDS}
                currentBets={currentBets}
                allBets={allBets}
                chipOnBox={chipOnBox}
                placedChips={placedChips}
                winningBrand={winningBrand}
                isSpinning={isSpinning}
                ringRefs={ringRefs}
                winLogoIndex={winLogoIndex}
                lite={lite}
                roundBetting={
                  !roundBusy &&
                  currentRound?.status === 'betting' &&
                  countdownSecs > 0
                }
                onBet={placeBet}
                brandRefs={brandRefs}
              />
              {/* Round-start banner across the wheel's middle */}
              {showStartBetting && !roundBusy && (
                <div className={styles.startBanner} aria-live="polite">
                  <span className={styles.startBannerSweep} aria-hidden />
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/assets/car/banner-car.webp"
                    alt=""
                    className={styles.startBannerCar}
                    draggable={false}
                  />
                  <span className={styles.startBannerText}>
                    <span className={styles.startBannerLine1}>START</span>
                    <span className={styles.startBannerLine2}>BETTING</span>
                  </span>
                </div>
              )}
              {/* Betting closed: blue band with crossed race flags */}
              {closePhase === 'stop' && (
                <div
                  className={`${styles.startBanner} ${styles.stopBanner}`}
                  aria-live="polite"
                >
                  <span className={styles.startBannerSweep} aria-hidden />
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/assets/car/banner-flags.webp"
                    alt=""
                    className={styles.stopBannerFlags}
                    draggable={false}
                  />
                  <span className={`${styles.startBannerText} ${styles.stopBannerText}`}>
                    <span>STOP</span>
                    <span>BETTING</span>
                  </span>
                </div>
              )}
              {closePhase === 'ready' && (
                <div key="ready" className={styles.callout} aria-live="polite">
                  <span className={styles.calloutText}>Ready</span>
                </div>
              )}
              {closePhase === 'go' && (
                <div key="go" className={`${styles.callout} ${styles.calloutGo}`} aria-live="polite">
                  <span className={styles.calloutBurst} aria-hidden />
                  <span className={styles.calloutText}>Go</span>
                </div>
              )}
              </div>

              <div className={styles.historyBlock}>
                <button
                  type="button"
                  className={styles.repeatBtn}
                  disabled={!canRepeat}
                  aria-label="Repeat bets"
                  onClick={() => void repeatBets()}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/football/repeat.webp"
                    alt=""
                    className={styles.repeatBtnImg}
                    draggable={false}
                  />
                </button>
                <div className={styles.historyRow} aria-label="Result history">
                  <div className={styles.historyStrip}>
                    {history.map((brandId, i) => {
                      const ring = ringIconForBrand(brandId);
                      const brand = CAR_BRANDS.find((b) => b.id === brandId);
                      return (
                        <div
                          key={`${brandId}-${i}`}
                          className={`${styles.historyDot} ${i === 0 ? styles.historyDotNew : ''}`}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={ring?.src || brand?.logo || '/splash_logo.webp'}
                            alt={ring?.name || brand?.name || ''}
                            draggable={false}
                          />
                          {i === 0 && <span className={styles.historyNew}>NEW</span>}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </section>

            <CarBetFooter
              selectedChip={selectedChip}
              onSelectChip={setSelectedChip}
              lite={lite}
              chipRefs={chipBtnRefs}
            />


            <CarWinnerBanner
              winnerInfo={winnerInfo}
              lite={lite}
              anchorRef={wheelWrapRef}
              durationMs={RESULT_SHEET_MS}
            />

            <FlyingCoinsLayer
              coins={flyingCoins}
              lite={lite}
              onDone={onCoinDone}
            />

            {playersOpen && <CarPlayerList onClose={() => setPlayersOpen(false)} />}

            {helpOpen && (
              <CarHelpSheet
                tab={helpTab}
                onTab={setHelpTab}
                onClose={() => {
                  helpOpenRef.current = false;
                  setHelpOpen(false);
                  const live = currentRoundRef.current;
                  if (
                    live?.status === 'spinning' &&
                    live.winner_result &&
                    spinningForRoundRef.current !== String(live.id)
                  ) {
                    maybeStartSpinRef.current({
                      id: live.id,
                      status: live.status,
                      winner_result: live.winner_result,
                    });
                  }
                }}
                sfxVolume={sfxVolume}
                musicVolume={musicVolume}
                onSfx={setSfxVolume}
                onMusic={setMusicVolume}
                history={history}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
