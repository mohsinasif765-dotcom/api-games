"use client";

import React, { useState, useEffect, useRef, useCallback, type CSSProperties } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { supabase } from '@/lib/supabase';
import { applyWebViewAccessToken } from '@/lib/webview-auth';
import { useGameRoundSocket } from '@/lib/useGameRoundSocket';
import { useGameViewport } from '@/components/useGameViewport';
import { BET_TAP_DEBOUNCE_MS, isMobileLite } from '@/lib/mobileLite';
import { wouldExceedOptionCap, betCapToast, parseBetRpcError } from '@/lib/betOptionCap';
import {
  fetchGameConfig,
  fetchGameRound,
  fetchMe,
  getApiKeyFromUrl,
  getStoredApiKey,
  placeGameBet,
  storeApiKey,
  tickGameRounds,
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
const MIN_FRAME_HEIGHT = 720;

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
  const [history, setHistory] = useState<string[]>([]);
  const [winningBrand, setWinningBrand] = useState<CarBrand | null>(null);
  const [currentRound, setCurrentRound] = useState<any>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [showSplash, setShowSplash] = useState(true);
  const [loadingProgress, setLoadingProgress] = useState(0);
  const [allBets, setAllBets] = useState<Record<string, number>>({});
  const [chipOnBox, setChipOnBox] = useState<Record<string, number>>({});
  const [selectedChip, setSelectedChip] = useState(200);
  const [showStartBetting, setShowStartBetting] = useState(false);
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
  const [spinIndex, setSpinIndex] = useState<number | null>(null);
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
    };
    window.addEventListener('pointerdown', unlock);
    return () => window.removeEventListener('pointerdown', unlock);
  }, []);

  const spinAudioRef = useRef<HTMLAudioElement | null>(null);
  const timerAudioRef = useRef<HTMLAudioElement | null>(null);
  const timerAudioGenRef = useRef(0);
  const timerAudioRoundRef = useRef<string | null>(null);
  const timerStartRoundRef = useRef<string | null>(null);
  const startSoundAtRef = useRef(0);
  const timerEndRoundRef = useRef<string | null>(null);
  const idleRoundRef = useRef<string | null>(null);
  const prevShownSecsRef = useRef(0);
  const winPopupTimerRef = useRef<number | null>(null);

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
    const audio = timerAudioRef.current;
    if (!audio) return;
    audio.pause();
    audio.currentTime = 0;
    timerAudioRef.current = null;
  }, []);

  const startTimerSound = useCallback((roundId: string, secs: number) => {
    if (phaseLockRef.current || spinningForRoundRef.current || spinIntervalRef.current != null) return;
    if (isMutedRef.current) return;
    if (musicVolumeRef.current <= 0.01) return;
    let existing = timerAudioRef.current;
    if (existing && timerAudioRoundRef.current === roundId) {
      if (existing.paused) void existing.play().catch(() => {});
      return;
    }
    if (existing) {
      existing.pause();
      existing.currentTime = 0;
    }
    timerAudioRoundRef.current = roundId;
    const gen = ++timerAudioGenRef.current;
    const audio = new Audio('/sounds/timer_bed.mp3?v=6');
    audio.loop = true;
    audio.volume = musicVolumeRef.current;
    timerAudioRef.current = audio;
    const begin = () => {
      if (gen !== timerAudioGenRef.current || timerAudioRef.current !== audio) return;
      if (isMutedRef.current || phaseLockRef.current || spinningForRoundRef.current) {
        audio.pause();
        return;
      }
      void audio.play().then(() => {
        if (gen !== timerAudioGenRef.current || phaseLockRef.current || spinningForRoundRef.current) {
          audio.pause();
        }
      }).catch(() => {});
    };
    if (audio.readyState >= 1) begin();
    else audio.addEventListener('loadedmetadata', begin, { once: true });
  }, []);

  const startCarSound = useCallback(() => {
    if (isMutedRef.current || sfxVolumeRef.current <= 0.01) return;
    stopTimerSound();
    let audio = spinAudioRef.current;
    if (!audio) {
      audio = new Audio('/sounds/car_spin.mp3?v=4');
      audio.preload = 'auto';
      audio.loop = false;
      audio.addEventListener('ended', () => {
        if (spinAudioRef.current !== audio) return;
        if (spinIntervalRef.current == null && !phaseLockRef.current) return;
        audio.currentTime = 0.45;
        void audio.play().catch(() => {});
      });
      spinAudioRef.current = audio;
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

  useEffect(() => {
    const music = timerAudioRef.current;
    if (music) {
      music.volume = musicVolume;
      if (musicVolume <= 0.01) music.pause();
    }
    const spin = spinAudioRef.current;
    if (spin) spin.volume = Math.min(1, 0.9 * sfxVolume);
  }, [musicVolume, sfxVolume]);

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

      const fetchWinner = async () => {
        try {
          const { data: winners } = await supabase
            .from('game_bets')
            .select('payout_amount, user_id, amount')
            .eq('round_id', roundId)
            .eq('is_win', true)
            .order('payout_amount', { ascending: false })
            .limit(1);

          if (winners && winners.length > 0) {
            const w = winners[0];
            const { data: u } = await supabase
              .from('users')
              .select('username, avatar_url')
              .eq('id', w.user_id)
              .single();
            return {
              name: u?.username || 'Lucky Player',
              amount: w.payout_amount,
              avatar: u?.avatar_url || '/splash_logo.webp',
              brand: winner,
              isUserWin: w.user_id === userIdRef.current,
            };
          }

          const { data: fallbackWinners } = await supabase
            .from('game_bets')
            .select('amount, user_id')
            .eq('round_id', roundId)
            .eq('bet_option', winnerId)
            .order('amount', { ascending: false })
            .limit(1);

          if (fallbackWinners && fallbackWinners.length > 0) {
            const w = fallbackWinners[0];
            const { data: u } = await supabase
              .from('users')
              .select('username, avatar_url')
              .eq('id', w.user_id)
              .single();
            return {
              name: u?.username || 'Lucky Player',
              amount: w.amount * winner.multiplier,
              avatar: u?.avatar_url || '/splash_logo.webp',
              brand: winner,
              isUserWin: w.user_id === userIdRef.current,
            };
          }
        } catch (e) {
          console.error('[GamePage] Fetch Winner Error:', e);
        }
        return {
          name: 'No Winner This Round',
          amount: 0,
          avatar: '/splash_logo.webp',
          brand: winner,
          isUserWin: false,
        };
      };

      const winnerDataPromise = fetchWinner();
      const laps = lite ? 4 : 5;
      const steps = laps * RING_ICONS.length + targetRing;
      let step = 0;
      const tickMs = lite ? 70 : 90;
      setWinLogoIndex(null);
      setSpinIndex(0);

      spinIntervalRef.current = window.setInterval(() => {
        step += 1;
        const idx = step % RING_ICONS.length;
        setSpinIndex(idx);
        if (step % 8 === 0) startCarSound();
        if (step >= steps) {
          if (spinIntervalRef.current != null) {
            window.clearInterval(spinIntervalRef.current);
            spinIntervalRef.current = null;
          }
          setSpinIndex(null);
          setWinLogoIndex(targetRing);
          setIsSpinning(false);
          setWinningBrand(winner);
          setHistory((prev) => [winner.id, ...prev].slice(0, 10));
          stopSpinSound();
          // Keep the next timer hidden until the wheel has stopped and the win popup is done.
          winPopupTimerRef.current = window.setTimeout(() => {
            winPopupTimerRef.current = null;
            playSound('win.mp3', { volume: 0.75 });
            void winnerDataPromise.then((winnerData) => {
              setWinnerInfo(winnerData);
              releaseChipsRef.current(winnerData);
              window.setTimeout(() => {
                setWinnerInfo(null);
                phaseLockRef.current = false;
                spinningForRoundRef.current = null;
                setRoundBusy(false);
                void advanceAfterSpinRef.current?.(roundId);
              }, 2500);
            });
          }, 700);
        }
      }, tickMs);
    },
    [lite, playSound, stopSpinSound, stopTimerSound, startCarSound, clearWinPopup],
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

      if (owedSpinRoundRef.current === roundId) {
        triggerSpin(String(round.winner_result), roundId);
        return;
      }

      const sameRound = String(currentRoundRef.current?.id || '') === roundId;
      const endRaw = sameRound ? currentRoundRef.current?.betting_ends_at : null;
      const endMs = endRaw ? new Date(String(endRaw)).getTime() : NaN;
      const now = Date.now() - skewMsRef.current;
      if (Number.isFinite(endMs) && now < endMs - 150) {
        if (spinDelayRoundRef.current === roundId) return;
        spinDelayRoundRef.current = roundId;
        window.setTimeout(() => {
          if (spinDelayRoundRef.current === roundId) spinDelayRoundRef.current = null;
          const live = currentRoundRef.current;
          if (!live || String(live.id) !== roundId) return;
          if (live.status !== 'spinning' || !live.winner_result) return;
          triggerSpin(String(live.winner_result), roundId);
        }, Math.max(0, endMs - now));
        return;
      }

      triggerSpin(String(round.winner_result), roundId);
    },
    [triggerSpin],
  );

  const maybeStartSpinRef = useRef(maybeStartSpin);
  maybeStartSpinRef.current = maybeStartSpin;
  const spinDelayRoundRef = useRef<string | null>(null);
  const advanceAfterSpinRef = useRef<
    ((roundId?: string | null) => Promise<void>) | null
  >(null);

  const { clock, clockActive, seedClockFromRound, connected: gameSocketConnected } =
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
          owedSpinRoundRef.current = prevId;
          return;
        }
        if (
          round.status === 'betting' &&
          (phaseLockRef.current || spinIntervalRef.current != null || spinningForRoundRef.current || owedSpinRoundRef.current)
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
          if (phaseLockRef.current || spinIntervalRef.current != null || spinningForRoundRef.current) return;
          // Don't abort an in-flight ring animation — let it finish.
          const midSpin = spinIntervalRef.current != null;
          if (!midSpin) {
            spinningForRoundRef.current = null;
            setIsSpinning(false);
            setSpinIndex(null);
            setWinLogoIndex(null);
          }
          setWinningBrand(null);
          // Keep winner banner a moment if spin UI still showing; otherwise clear.
          if (!midSpin) setWinnerInfo(null);
          setPendingWinner(null);
          setCurrentBets({});
          setAllBets({});
          if (!midSpin) {
            setChipOnBox({});
            setPlacedChips([]);
            setFlyingCoins([]);
            landedIdsRef.current.clear();
          }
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
      if (!res0.ok || !res0.data.round) return;
      const cur = res0.data.round as Record<string, unknown>;

      // Already on next betting — just sync UI clock.
      if (cur.status === 'betting') {
        spinAdvanceRoundRef.current = String(id);
        setCurrentRound((prev: any) => ({
          ...(prev || {}),
          ...cur,
          game_id: gameIdRef.current || prev?.game_id,
        }));
        seedClockFromRound(cur as { status?: string; betting_ends_at?: string });
        return;
      }

      if (cur.status !== 'spinning') return;

      const spinEnds = cur.spinning_ends_at
        ? new Date(String(cur.spinning_ends_at)).getTime()
        : null;
      const nowAligned = Date.now() - skewMsRef.current;
      // Wait until phase end (or 0.8s early) so payouts can settle.
      if (spinEnds != null && nowAligned < spinEnds - 800) {
        const waitMs = Math.max(200, spinEnds - 800 - nowAligned);
        window.setTimeout(() => {
          void advanceAfterSpinRef.current?.(String(id));
        }, waitMs);
        return;
      }

      spinAdvanceRoundRef.current = String(id);
      await tickGameRounds('car_roulette');
      const res = await fetchGameRound('car_roulette');
      if (!res.ok || !res.data.round) return;
      const r = res.data.round as Record<string, unknown>;
      setCurrentRound((prev: any) => ({
        ...(prev || {}),
        ...r,
        game_id: gameIdRef.current || prev?.game_id,
      }));
      if (r.status === 'betting') {
        seedClockFromRound(r as { status?: string; betting_ends_at?: string });
      }
    },
    [seedClockFromRound],
  );
  advanceAfterSpinRef.current = advanceAfterSpin;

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

    const applyMe = (me: Awaited<ReturnType<typeof fetchMe>>) => {
      if (!me?.ok) return false;
      setUserId(me.data.player.id);
      setBalance(me.data.player.coins);
      setAuthStatus('Authorized!');
      return true;
    };

    const init = async () => {
      console.log('[AuthDebug] Init started. URL:', window.location.href);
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
          // Retry once — first call can race SSL/pool warmup.
          let me = await withTimeout(fetchMe(apiKey), 10000);
          if (!me?.ok) me = await withTimeout(fetchMe(apiKey), 10000);
          if (cancelled) return;
          if (applyMe(me!)) {
            currentUserId = me!.ok ? me!.data.player.id : null;
            console.log('[AuthDebug] API key player:', currentUserId);
          } else if (me && !me.ok) {
            setAuthStatus(`API key rejected: ${me.error}`);
          } else {
            setAuthStatus('API timeout — continuing');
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
            setAuthStatus('User Verified!');
            const { data: userData } = await supabase
              .from('users')
              .select('coins')
              .eq('id', currentUser.id)
              .single();
            if (userData) setBalance(userData.coins);
          }
        }

        if (!currentUserId) {
          const authRes = await withTimeout(supabase.auth.getUser(), 5000);
          if (cancelled) return;
          const user = authRes?.data?.user;
          if (user) {
            currentUserId = user.id;
            setUserId(user.id);
            const { data: userData } = await supabase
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

        const config = await withTimeout(fetchGameConfig('car_roulette'), 10000);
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

  useEffect(() => {
    if (!userId || !gameId) return;

    const betsSub = supabase
      .channel('bets_realtime_car')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'game_bets' }, (payload) => {
        const bet = payload.new as any;
        if (bet.round_id === currentRound?.id) {
          setAllBets(prev => ({
            ...prev,
            [bet.bet_option]: (prev[bet.bet_option] || 0) + bet.amount
          }));
          if (
            bet.user_id &&
            String(bet.user_id) !== String(userIdRef.current) &&
            currentRoundRef.current?.status === 'betting'
          ) {
            launchChipRef.current(
              String(bet.bet_option),
              Number(bet.amount) || 200,
              personIconRef.current,
            );
          }
        }
      })
      .subscribe();

    return () => {
      betsSub.unsubscribe();
    };
  }, [userId, gameId, currentRound?.id]);

  useEffect(() => {
    if (!userId || getStoredApiKey()) return;
    const userSub = supabase
      .channel('user_balance')
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'users', filter: `id=eq.${userId}` }, (payload) => {
        setBalance(payload.new.coins);
      })
      .subscribe();
    return () => { userSub.unsubscribe(); };
  }, [userId]);

  const placeBet = useCallback(async (brandId: string) => {
    if (isSpinning || !currentRound || currentRound.status !== 'betting') return;
    // Local timer ended — stop bets immediately (don't wait for server status lag).
    const endMs = clock.endsAtMsRef.current;
    if (endMs != null && Number.isFinite(endMs)) {
      const nowAligned = Date.now() - clock.skewMsRef.current;
      if (nowAligned >= endMs) return;
    }
    const now = Date.now();
    if (now - lastBetTapRef.current < BET_TAP_DEBOUNCE_MS) return;
    lastBetTapRef.current = now;

    if (balance < selectedChip) {
      console.log('[GamePage] Insufficient balance. Redirecting to wallet...');
      void import('@/lib/flutter-bridge').then(({ openWallet }) => openWallet());
      return;
    }

    if (wouldExceedOptionCap(currentBets, brandId, CAR_BRANDS.length)) {
      showToast(betCapToast(CAR_BRANDS.length));
      return;
    }

    const stake = selectedChip;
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

    if (getApiKeyFromUrl() || (typeof window !== 'undefined' && window.sessionStorage.getItem('game_api_key'))) {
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
            }
            return;
          }
        }
        shownBalanceRef.current += stake;
        setBalance(shownBalanceRef.current);
        undoStake();
        if (!quiet) showToast(betRes.error);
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
      return;
    }

    const { error } = await supabase.rpc('place_game_bet', {
      p_round_id: currentRound.id,
      p_option: brandId,
      p_amount: selectedChip
    });

    if (error) {
      setBalance(prev => prev + selectedChip);
      setCurrentBets(prev => ({
        ...prev,
        [brandId]: (prev[brandId] || 0) - selectedChip
      }));
      undoChip();
      showToast(parseBetRpcError(error));
    }
  }, [isSpinning, currentRound, balance, selectedChip, currentBets, showToast, clock, launchChip, playBetSound]);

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
          playSound('start_betting.mp3', { volume: 0.85 });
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
      playSound('timer_end.mp3', { volume: 0.95 });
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

  // Timer hit 0 — tick THIS round once, then poll until spinning (never re-tick a fresh betting round).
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

    let cancelled = false;
    let didTick = false;
    let pulling = false;
    const waitFrom = Date.now();
    const pull = async () => {
      if (pulling || cancelled || playedSpinRoundRef.current === roundId) return;
      pulling = true;
      try {
        if (!didTick) {
          // Coins already on the board are still saving. Close the round
          // after they land, otherwise the server rejects them mid-spin.
          if (inFlightStakeRef.current > 0 && Date.now() - waitFrom < 3000) return;
          didTick = true;
          await tickGameRounds('car_roulette');
        }
        const res = await fetchGameRound('car_roulette', undefined, { closed: true });
        if (cancelled || !res.ok || phaseLockRef.current || playedSpinRoundRef.current === roundId) return;
        const r = res.data.round as Record<string, unknown> | null;
        const closed = res.data.closed_round;
        if (r && String(r.status) === 'spinning' && r.winner_result) {
          setCurrentRound((prev: any) => ({
            ...(prev || {}),
            ...r,
            game_id: gameIdRef.current || prev?.game_id,
          }));
          maybeStartSpinRef.current({
            id: r.id as string,
            status: 'spinning',
            winner_result: r.winner_result as string,
          });
          return;
        }
        if (closed && String(closed.id) === roundId && closed.winner_result) {
          maybeStartSpinRef.current({
            id: roundId,
            status: 'spinning',
            winner_result: closed.winner_result,
          });
          return;
        }
        if (r && String(r.status) === 'betting' && String(r.id) === roundId) {
          // Same round is still open, so the tick was skipped. Try again.
          didTick = false;
        }
      } finally {
        pulling = false;
      }
    };

    void pull();
    const id = window.setInterval(() => {
      void pull();
    }, 200);
    return () => {
      cancelled = true;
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
    let raf = 0;
    const tick = () => {
      if (phaseLockRef.current || spinIntervalRef.current != null) {
        setCountdownSecs((prev) => (prev === 0 ? prev : 0));
        raf = requestAnimationFrame(tick);
        return;
      }
      if (helpOpenRef.current) {
        raf = requestAnimationFrame(tick);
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
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [endsAtMsRef, clockSkewRef]);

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
        <div className="absolute inset-0 z-[200] flex items-center justify-center bg-[#12081c]">
          <div
            className={styles.frame}
            style={{
              ...frameStyle,
              maxWidth: '24.375rem',
            }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/assets/splach-screen.jpeg"
              alt="Bounty Racing Splash"
              className="absolute inset-0 h-full w-full object-cover object-top"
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
              <CarWheel
                brands={CAR_BRANDS}
                currentBets={currentBets}
                allBets={allBets}
                chipOnBox={chipOnBox}
                placedChips={placedChips}
                winningBrand={winningBrand}
                isSpinning={isSpinning}
                spinIndex={spinIndex}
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

              <div className={styles.historyBlock}>
                <div className={styles.historyRow} aria-label="Result history">
                  <div className={styles.historyStrip}>
                    {[...history].reverse().map((brandId, i) => {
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

            {showStartBetting && !roundBusy && (
              <div className={`${styles.phaseBanner} ${styles.phaseStart}`}>
                START BETTING
              </div>
            )}

            <CarWinnerBanner
              winnerInfo={winnerInfo}
              lite={lite}
              roundNo={currentRound?.id?.toString().slice(-4) || '000'}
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
