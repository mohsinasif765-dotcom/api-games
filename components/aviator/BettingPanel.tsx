'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Minus, Plus, CopyPlus, X } from 'lucide-react';
import { clsx } from 'clsx';
import { RoundStatus } from '@/hooks/aviator/useGameEngine';
import { crashCashOut, getStoredApiKey, placeGameBet } from '@/lib/game-api-client';

const SLUG = 'aviator';
const QUICK_AMOUNTS = [200, 500, 1000, 5000];
const MAX_BET = 100_000;
const MAX_MULT = 100;

type MyRound = {
  roundId: string;
  staked: number;
  auto: number | null;
  cashed: { mult: number; payout: number } | null;
  lost: boolean;
};

interface BettingPanelProps {
  optionId: 'aviator' | 'aviator2';
  balance: number;
  onBalance: (n: number | ((prev: number) => number)) => void;
  gameStatus: RoundStatus;
  multiplier: number;
  roundId: string | null;
  onWin?: (data: { amount: number; multiplier: number }) => void;
  setToast: (msg: string) => void;
  refreshBalance: () => Promise<void>;
  showClose?: boolean;
  onClose?: () => void;
  showAdd?: boolean;
  onAdd?: () => void;
}

const BettingPanel: React.FC<BettingPanelProps> = ({
  optionId,
  balance,
  onBalance,
  gameStatus,
  multiplier,
  roundId,
  onWin,
  setToast,
  refreshBalance,
  showClose,
  onClose,
  showAdd,
  onAdd,
}) => {
  const [amount, setAmount] = useState(200);
  const [isAuto, setIsAuto] = useState(false);
  const [myRound, setMyRound] = useState<MyRound | null>(null);
  const [loading, setLoading] = useState(false);
  const [isAutoBet, setIsAutoBet] = useState(false);
  const [isAutoCashOut, setIsAutoCashOut] = useState(false);
  const [autoMultiplier, setAutoMultiplier] = useState(1.1);
  const cashingRef = useRef(false);
  const myRef = useRef<MyRound | null>(null);

  useEffect(() => {
    myRef.current = myRound;
  }, [myRound]);

  useEffect(() => {
    if (!roundId || !myRound || myRound.roundId !== roundId) return;
    if (gameStatus === 'waiting') return;
    if (gameStatus === 'crashed' && !myRound.cashed && !myRound.lost) {
      setMyRound((m) => (m ? { ...m, lost: true } : m));
    }
  }, [gameStatus, myRound, roundId]);

  useEffect(() => {
    if (!roundId) return;
    setMyRound((m) => (m && m.roundId !== roundId ? null : m));
    cashingRef.current = false;
  }, [roundId]);

  const hasOpenBet =
    !!myRound && myRound.roundId === roundId && !myRound.cashed && !myRound.lost;

  const handlePlaceBet = useCallback(async () => {
    if (!roundId || loading || hasOpenBet) return;
    if (gameStatus !== 'waiting') return;
    if (!getStoredApiKey()) {
      setToast('Open the game from the app to play');
      return;
    }
    if (balance < amount) {
      setToast('Not enough coins');
      void import('@/lib/flutter-bridge').then(({ openWallet }) => openWallet());
      return;
    }
    const auto = isAuto && isAutoCashOut ? autoMultiplier : null;
    setLoading(true);
    onBalance((b) => b - amount);
    const res = await placeGameBet({
      slug: SLUG,
      option: optionId,
      amount,
      roundId,
      autoCashout: auto,
    });
    setLoading(false);
    if (res.ok) {
      onBalance(res.data.balance);
      setMyRound({
        roundId,
        staked: amount,
        auto,
        cashed: null,
        lost: false,
      });
    } else {
      onBalance((b) => b + amount);
      if (!/betting closed/i.test(res.error || '')) setToast(res.error || 'Bet failed');
      void refreshBalance();
    }
  }, [
    amount,
    balance,
    gameStatus,
    hasOpenBet,
    isAuto,
    isAutoCashOut,
    autoMultiplier,
    loading,
    onBalance,
    optionId,
    refreshBalance,
    roundId,
    setToast,
  ]);

  const handleCashOut = useCallback(async () => {
    const my = myRef.current;
    if (!my || !roundId || my.roundId !== roundId || my.cashed || my.lost || cashingRef.current)
      return;
    if (gameStatus !== 'in_flight') return;
    cashingRef.current = true;
    setLoading(true);
    const res = await crashCashOut(SLUG, roundId, optionId);
    setLoading(false);
    if (res.ok) {
      onBalance(res.data.balance);
      setMyRound({
        ...my,
        cashed: { mult: res.data.multiplier, payout: res.data.payout },
      });
      onWin?.({ amount: res.data.payout, multiplier: res.data.multiplier });
      void import('@/lib/flutter-bridge').then(({ reportGameWin }) =>
        reportGameWin({
          gameSlug: SLUG,
          gameName: 'Aviator',
          winCoins: res.data.payout,
          multiplier: res.data.multiplier,
          betAmount: my.staked,
        }),
      );
    } else {
      cashingRef.current = false;
      if (res.status !== 409) setToast(res.error || 'Cash out failed');
    }
  }, [gameStatus, onBalance, onWin, optionId, roundId, setToast]);

  useEffect(() => {
    if (isAutoBet && gameStatus === 'waiting' && !hasOpenBet && !loading) {
      void handlePlaceBet();
    }
  }, [gameStatus, handlePlaceBet, hasOpenBet, isAutoBet, loading]);

  useEffect(() => {
    if (
      isAutoCashOut &&
      hasOpenBet &&
      gameStatus === 'in_flight' &&
      multiplier >= autoMultiplier &&
      !cashingRef.current
    ) {
      void handleCashOut();
    }
  }, [autoMultiplier, gameStatus, handleCashOut, hasOpenBet, isAutoCashOut, multiplier]);

  const canCashOut = hasOpenBet && gameStatus === 'in_flight';
  const canBet = !hasOpenBet && gameStatus === 'waiting';
  const waitingForRound = hasOpenBet && gameStatus === 'waiting';

  return (
    <div className="bg-panel p-1 sm:p-2 pt-0.5 sm:pt-1.5 [@media(max-height:500px)]:p-0.5 [@media(max-height:500px)]:pt-0.5 rounded-xl sm:rounded-2xl flex flex-col items-center justify-start gap-0.5 sm:gap-1.5 [@media(max-height:500px)]:gap-0 border border-white/5 relative min-h-[88px] sm:min-h-[140px] [@media(max-height:500px)]:min-h-[62px] h-full w-full">
      <div className="absolute top-2 right-2 flex gap-2">
        {showAdd && onAdd && (
          <button
            type="button"
            onClick={onAdd}
            className="w-7 h-7 rounded-full bg-zinc-800/80 border border-white/10 flex items-center justify-center text-aviator-green hover:bg-zinc-700 transition-colors shadow-lg group"
          >
            <CopyPlus size={16} className="group-hover:scale-110 transition-transform" />
          </button>
        )}
        {showClose && onClose && (
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-full bg-[#1b1c20] border border-white/5 flex items-center justify-center text-zinc-500 hover:text-white transition-colors shadow-lg group"
          >
            <div className="w-4 h-3.5 rounded-[3px] border-[1.5px] border-current flex items-center justify-center">
              <div className="w-1.5 h-[1.5px] bg-current" />
            </div>
          </button>
        )}
      </div>

      <div className="flex bg-black/40 rounded-full p-0.5 w-full max-w-[128px] sm:max-w-[140px] mb-0.5 sm:mb-1 [@media(max-height:500px)]:hidden">
        <button
          type="button"
          onClick={() => setIsAuto(false)}
          className={clsx(
            'flex-1 py-0.5 sm:py-1 text-[10px] sm:text-[11px] font-bold rounded-full transition-all',
            !isAuto ? 'bg-zinc-700 text-white' : 'text-zinc-500 hover:text-zinc-300',
          )}
        >
          Bet
        </button>
        <button
          type="button"
          onClick={() => setIsAuto(true)}
          className={clsx(
            'flex-1 py-0.5 sm:py-1 text-[10px] sm:text-[11px] font-bold rounded-full transition-all',
            isAuto ? 'bg-zinc-700 text-white' : 'text-zinc-500 hover:text-zinc-300',
          )}
        >
          Auto
        </button>
      </div>

      <div className="w-full max-w-[400px] px-1 sm:px-2 flex flex-col gap-1.5 sm:gap-3">
        <div className="flex gap-1.5 sm:gap-3 items-center w-full">
          <div className="flex flex-col gap-1 sm:gap-1.5 flex-1">
            <div className="flex items-center justify-between bg-[#101113] rounded-full px-2 py-0.5 border border-white/5">
              <button
                type="button"
                disabled={hasOpenBet}
                onClick={() => setAmount((prev) => Math.max(QUICK_AMOUNTS[0], prev - 50))}
                className="w-5 h-5 rounded-full bg-zinc-800/50 flex items-center justify-center text-zinc-400 hover:text-white border border-white/10 disabled:opacity-50"
              >
                <Minus size={12} />
              </button>
              <AmountText amount={amount} />
              <button
                type="button"
                disabled={hasOpenBet}
                onClick={() => setAmount((prev) => Math.min(MAX_BET, prev + 50))}
                className="w-5 h-5 rounded-full bg-zinc-800/50 flex items-center justify-center text-zinc-400 hover:text-white border border-white/10 disabled:opacity-50"
              >
                <Plus size={12} />
              </button>
            </div>

            <div className="grid grid-cols-2 [@media(max-height:500px)]:grid-cols-4 gap-0.5 sm:gap-1">
              {QUICK_AMOUNTS.map((val) => (
                <button
                  key={val}
                  type="button"
                  disabled={hasOpenBet}
                  onClick={() => setAmount(val)}
                  className="bg-[#101113] hover:bg-zinc-800/50 text-white text-[10px] [@media(max-height:500px)]:text-[9px] font-black py-1 sm:py-1.5 [@media(max-height:500px)]:py-0.5 rounded-lg sm:rounded-xl border border-white/5 transition-colors disabled:opacity-50"
                >
                  {val}
                </button>
              ))}
            </div>
          </div>

          {canCashOut ? (
            <button
              type="button"
              onClick={() => void handleCashOut()}
              disabled={loading}
              className="flex-[1.8] h-[62px] sm:h-[75px] [@media(max-height:500px)]:h-[44px] bg-[#d9a404] hover:bg-[#c29204] rounded-xl flex flex-col items-center justify-center gap-0.5 shadow-[0_4px_0px_#8b6500] transition-all group active:translate-y-[2px] active:shadow-none"
            >
              <span className="text-white text-[11px] sm:text-[13px] font-black uppercase tracking-tight">
                CASHOUT
              </span>
              <span className="text-white font-bold text-sm sm:text-lg tracking-tight">
                {Math.floor((myRound?.staked ?? amount) * multiplier).toLocaleString('en-US')}
              </span>
            </button>
          ) : waitingForRound ? (
            <button
              type="button"
              disabled
              className="flex-[1.8] h-[62px] sm:h-[75px] [@media(max-height:500px)]:h-[44px] rounded-xl flex flex-col items-center justify-center gap-0.5 bg-zinc-700 opacity-60 cursor-not-allowed"
            >
              <span className="text-white text-base sm:text-xl font-black uppercase tracking-tight leading-none mb-0.5">
                WAITING
              </span>
              <span className="text-white font-bold text-xs sm:text-base tracking-tight">
                {amount} <span className="text-[9px] sm:text-[10px]">coins</span>
              </span>
            </button>
          ) : myRound?.cashed ? (
            <button
              type="button"
              disabled
              className="flex-[1.8] h-[62px] sm:h-[75px] [@media(max-height:500px)]:h-[44px] rounded-xl flex flex-col items-center justify-center gap-0.5 bg-aviator-green/80"
            >
              <span className="text-white text-[11px] font-black uppercase">WON</span>
              <span className="text-white font-bold text-sm">
                +{myRound.cashed.payout.toLocaleString('en-US')}
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handlePlaceBet()}
              disabled={!canBet || loading}
              className={clsx(
                'flex-[1.8] h-[62px] sm:h-[75px] [@media(max-height:500px)]:h-[44px] rounded-xl flex flex-col items-center justify-center gap-0.5 transition-all group active:translate-y-[2px] active:shadow-none',
                'bg-aviator-green bet-button-shadow hover:bg-[#2fb34a]',
                (!canBet || loading) && 'opacity-50 cursor-not-allowed',
              )}
            >
              <span className="text-white text-base sm:text-xl font-black uppercase tracking-tight leading-none mb-0.5">
                BET
              </span>
              <span className="text-white font-bold text-xs sm:text-base tracking-tight">
                {amount} <span className="text-[9px] sm:text-[10px]">coins</span>
              </span>
            </button>
          )}
        </div>

        {isAuto && (
          <div className="flex items-center justify-between gap-4 animate-in fade-in slide-in-from-top-1">
            <div className="flex items-center gap-2">
              <span className="text-zinc-400 text-[11px] font-bold">Auto bet</span>
              <button
                type="button"
                onClick={() => setIsAutoBet(!isAutoBet)}
                className={clsx(
                  'w-9 h-5 rounded-full relative transition-colors duration-200 focus:outline-none',
                  isAutoBet ? 'bg-aviator-green' : 'bg-zinc-800',
                )}
              >
                <div
                  className={clsx(
                    'absolute top-1 w-3 h-3 rounded-full bg-white transition-all duration-200',
                    isAutoBet ? 'left-5' : 'left-1',
                  )}
                />
              </button>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-zinc-400 text-[11px] font-bold whitespace-nowrap">Auto Cash Out</span>
              <button
                type="button"
                onClick={() => setIsAutoCashOut(!isAutoCashOut)}
                className={clsx(
                  'w-9 h-5 rounded-full relative transition-colors duration-200 focus:outline-none',
                  isAutoCashOut ? 'bg-aviator-green' : 'bg-zinc-800',
                )}
              >
                <div
                  className={clsx(
                    'absolute top-1 w-3 h-3 rounded-full bg-white transition-all duration-200',
                    isAutoCashOut ? 'left-5' : 'left-1',
                  )}
                />
              </button>

              <div className="flex items-center bg-[#101113] rounded-full px-2 py-1 border border-white/5 ml-1">
                <input
                  type="number"
                  step="0.01"
                  min="1.01"
                  max={MAX_MULT}
                  value={autoMultiplier}
                  onChange={(e) =>
                    setAutoMultiplier(
                      Math.min(MAX_MULT, Math.max(1.01, parseFloat(e.target.value) || 1.1)),
                    )
                  }
                  className="bg-transparent text-white text-[11px] font-bold w-12 text-center outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                />
                <X
                  size={10}
                  className="text-zinc-600 ml-1 cursor-pointer hover:text-white"
                  onClick={() => setAutoMultiplier(1.1)}
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

function AmountText({ amount }: { amount: number }) {
  return (
    <div className="text-center">
      <span className="text-white font-black text-sm">{amount.toLocaleString('en-US')}</span>
    </div>
  );
}

export default BettingPanel;