'use client';

import React, { useState } from 'react';
import { clsx } from 'clsx';
import { ShieldCheck } from 'lucide-react';
import type { HistoryEntry } from '@/hooks/aviator/useGameEngine';

interface StatsAreaProps {
  history: HistoryEntry[];
}

const getMultiplierColor = (val: number) => {
  if (val >= 10) return 'text-[#ff1fb5]';
  if (val >= 2) return 'text-multiplier-purple';
  return 'text-multiplier-blue';
};

const StatsArea: React.FC<StatsAreaProps> = ({ history }) => {
  const [activeTab, setActiveTab] = useState<'All Bets' | 'Recent'>('All Bets');
  const tabs = ['All Bets', 'Recent'] as const;

  return (
    <div className="flex flex-col h-full bg-[#1b1c20] overflow-hidden">
      <div className="flex bg-black/30 m-2 p-1 gap-1 rounded-full border border-white/5">
        {tabs.map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setActiveTab(tab)}
            className={clsx(
              'flex-1 py-1 text-[11px] font-medium rounded-full transition-all tracking-tight',
              activeTab === tab ? 'bg-[#2c2d30] text-white shadow-sm' : 'text-zinc-500 hover:text-aviator-red',
            )}
          >
            {tab}
          </button>
        ))}
      </div>

      {activeTab === 'Recent' && (
        <div className="px-3 pb-2">
          <span className="text-zinc-500 text-[10px] font-bold uppercase tracking-widest">Top rounds</span>
          <div className="flex flex-wrap gap-2 mt-2 max-h-[120px] overflow-y-auto scrollbar-hide">
            {[...history]
              .sort((a, b) => b.crash_point - a.crash_point)
              .slice(0, 12)
              .map((item, i) => (
                <span
                  key={`${i}-${item.crash_point}`}
                  className={clsx(
                    'px-2.5 py-1 rounded-full text-[12px] font-black bg-black/40 border border-white/5',
                    getMultiplierColor(item.crash_point),
                  )}
                >
                  {item.crash_point.toFixed(2)}x
                </span>
              ))}
            {history.length === 0 && (
              <span className="text-zinc-600 text-xs">No history yet</span>
            )}
          </div>
        </div>
      )}

      <div className="flex-1 overflow-y-auto px-2 py-1 flex flex-col gap-2 scrollbar-hide">
        {activeTab === 'All Bets' ? (
          <div className="flex flex-col items-center justify-center py-16 opacity-40">
            <span className="text-white text-sm font-bold mb-1">All bets</span>
            <span className="text-zinc-500 text-[11px] text-center px-4">
              Live bet feed is not available in this build. Place bets from the panels below.
            </span>
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {history.slice(0, 20).map((item, i) => (
              <div
                key={`${i}-${item.crash_point}`}
                className="flex items-center justify-between pl-3 pr-3 py-2 rounded-full bg-black/30 border border-white/5"
              >
                <span className="text-zinc-500 text-[11px] font-medium">Round {history.length - i}</span>
                <span className={clsx('text-[14px] font-black', getMultiplierColor(item.crash_point))}>
                  {item.crash_point.toFixed(2)}x
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="p-3 border-t border-white/5 flex items-center justify-between bg-[#1b1c20]">
        <div className="flex items-center gap-1.5 text-[10px] font-bold text-zinc-500">
          <ShieldCheck size={14} className="text-aviator-green" />
          <span>Provably Fair Game</span>
        </div>
        <div className="text-[10px] font-bold text-zinc-600">
          Powered by <span className="text-zinc-400">SPRIBE</span>
        </div>
      </div>
    </div>
  );
};

export default StatsArea;