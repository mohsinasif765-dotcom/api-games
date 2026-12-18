'use client';

import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Star, X as CloseIcon } from 'lucide-react';
import { clsx } from 'clsx';
import Header from '@/components/aviator/Header';
import HistoryBar from '@/components/aviator/HistoryBar';
import GameArea from '@/components/aviator/GameArea';
import BettingPanel from '@/components/aviator/BettingPanel';
import StatsArea from '@/components/aviator/StatsArea';
import { useGameEngine } from '@/hooks/aviator/useGameEngine';

export default function AviatorPage() {
  const engine = useGameEngine();
  const [showSecondPanel, setShowSecondPanel] = useState(true);
  const [step, setStep] = useState(0);
  const [winToasts, setWinToasts] = useState<
    { id: string; amount: number; multiplier: number }[]
  >([]);

  useEffect(() => {
    const t1 = window.setTimeout(() => setStep(1), 900);
    const t2 = window.setTimeout(() => setStep(2), 1800);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, []);

  const addWinToast = (amount: number, multiplier: number) => {
    const id = Math.random().toString(36).slice(2, 9);
    setWinToasts((prev) => [{ id, amount, multiplier }, ...prev]);
    window.setTimeout(() => {
      setWinToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3000);
  };

  const loading = !engine.ready || engine.splash;
  const isCrashed = engine.status === 'crashed';

  return (
    <div className="game-viewport bg-black">
      <div className="game-viewport-content">
        {loading && (
          <div className="absolute inset-0 z-[80] bg-black flex items-center justify-center">
            {step === 0 && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src="/aviator/spribe.avif" alt="" className="w-48 h-24 object-contain" />
            )}
            {step === 1 && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src="/aviator/spribe-logo.png" alt="" className="w-56 h-auto object-contain" />
            )}
            {step >= 2 && (
              <p className="text-white text-[12px] tracking-[0.1em] uppercase animate-pulse">
                Connecting...
              </p>
            )}
          </div>
        )}

        <div
          className={clsx(
            'relative flex flex-col w-full h-full bg-black overflow-hidden select-none text-white',
            loading ? 'opacity-0' : 'opacity-100',
          )}
        >
          <Header
            balance={engine.balance}
            onBack={() => {
              void import('@/lib/flutter-bridge').then(({ closeGame }) => closeGame());
            }}
          />

          <main className="flex-1 flex overflow-hidden min-h-0">
            <aside className="hidden lg:flex w-[380px] flex-col bg-black overflow-hidden p-0.5">
              <div className="flex-1 bg-[#1b1c20] rounded-xl overflow-hidden border border-white/5">
                <StatsArea history={engine.history} />
              </div>
            </aside>

            <div className="flex-1 flex flex-col overflow-hidden relative min-w-0">
              <div className="absolute left-1/2 -translate-x-1/2 top-5 z-[40] flex flex-col gap-2 w-[90%] max-w-[340px] pointer-events-none">
                <AnimatePresence>
                  {winToasts.map((toast) => (
                    <motion.div
                      key={toast.id}
                      initial={{ y: -40, opacity: 0 }}
                      animate={{ y: 0, opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="pointer-events-auto bg-[#051e0e]/95 border border-[#1a4a2a] rounded-full px-4 py-2 flex items-center justify-between"
                    >
                      <div className="flex flex-col">
                        <span className="text-gray-400 text-[10px] font-bold uppercase">
                          You have cashed out!
                        </span>
                        <span className="text-white text-base font-black italic leading-none">
                          {toast.multiplier.toFixed(2)}x
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="bg-[#1a4a2a] rounded-full px-3 py-1 flex flex-col items-center">
                          <Star size={8} className="text-yellow-500/40" />
                          <span className="text-[#FFEA00] text-sm font-black leading-none">
                            {Math.floor(toast.amount).toLocaleString('en-US')}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setWinToasts((prev) => prev.filter((t) => t.id !== toast.id))
                          }
                          className="text-gray-400"
                        >
                          <CloseIcon size={14} />
                        </button>
                      </div>
                    </motion.div>
                  ))}
                </AnimatePresence>
              </div>

              {engine.toast && (
                <div className="absolute top-2 left-1/2 -translate-x-1/2 z-[50] bg-black/80 text-white text-xs px-3 py-1.5 rounded-full border border-white/10">
                  {engine.toast}
                </div>
              )}

              <HistoryBar history={engine.history} />

              <div className="flex-1 min-h-0 flex flex-col p-0.5 gap-1.5">
                <div className="flex-1 min-h-0 w-full">
                  <GameArea
                    multiplier={engine.multiplier}
                    isCrashed={isCrashed}
                    status={engine.status}
                    waitingProgress={engine.waitingProgress}
                    roundId={engine.roundId}
                  />
                </div>

                <div className="flex-shrink-0 flex flex-col sm:flex-row gap-1.5 w-full items-stretch px-1">
                  <div className="flex-1 w-full">
                    <BettingPanel
                      optionId="aviator"
                      multiplier={engine.multiplier}
                      gameStatus={engine.status}
                      roundId={engine.roundId}
                      balance={engine.balance}
                      onBalance={engine.setBalance}
                      setToast={engine.setToast}
                      refreshBalance={engine.refreshBalance}
                      showAdd={!showSecondPanel}
                      onAdd={() => setShowSecondPanel(true)}
                      onWin={(data) => addWinToast(data.amount, data.multiplier)}
                    />
                  </div>
                  {showSecondPanel && (
                    <div className="flex-1 w-full">
                      <BettingPanel
                        optionId="aviator2"
                        showClose
                        onClose={() => setShowSecondPanel(false)}
                        multiplier={engine.multiplier}
                        gameStatus={engine.status}
                        roundId={engine.roundId}
                        balance={engine.balance}
                        onBalance={engine.setBalance}
                        setToast={engine.setToast}
                        refreshBalance={engine.refreshBalance}
                        onWin={(data) => addWinToast(data.amount, data.multiplier)}
                      />
                    </div>
                  )}
                </div>

                {/* Stats strip only when there's real room — on a short
                    half-screen WebView it'd push the bet panel off-screen.
                    Desktop (lg) already shows it in the left aside. */}
                <div className="hidden flex-shrink-0 min-h-[160px] [@media(min-height:720px)_and_(max-width:1023px)]:block">
                  <StatsArea history={engine.history} />
                </div>
              </div>
            </div>
          </main>
        </div>
      </div>
    </div>
  );
}
