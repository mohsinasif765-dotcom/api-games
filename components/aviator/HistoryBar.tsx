'use client';

import React, { useState } from 'react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { motion, AnimatePresence } from 'framer-motion';

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

interface HistoryBarProps {
  history: Array<{ crash_point: number }>;
}

const HistoryBar: React.FC<HistoryBarProps> = ({ history }) => {
  const [isExpanded, setIsExpanded] = useState(false);

  const getMultiplierColor = (val: number) => {
    if (val >= 10) return 'text-[#ff1fb5]';
    if (val >= 2) return 'text-[#9b59b6]';
    return 'text-[#3498db]';
  };

  return (
    <div className="relative">
      <div className="flex items-center gap-2 px-3 py-1">
        {!isExpanded ? (
          <>
            <div className="flex gap-4 overflow-x-auto scrollbar-hide flex-1 items-center py-0.5 pr-4">
              {history.slice(0, 40).map((item, i) => {
                const val = Number(item.crash_point);
                return (
                  <div
                    key={`${i}-${val}`}
                    className={cn(
                      'px-2 py-0.5 rounded-full text-[13px] font-medium whitespace-nowrap transition-all hover:brightness-125 cursor-default',
                      getMultiplierColor(val),
                    )}
                  >
                    {val.toFixed(2)}x
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setIsExpanded(true)}
              className="flex flex-col gap-0.5 p-1.5 px-3 rounded-lg hover:bg-white/5 transition-all opacity-60"
            >
              <div className="w-1 h-1 bg-white rounded-full" />
              <div className="w-1 h-1 bg-white rounded-full" />
              <div className="w-1 h-1 bg-white rounded-full" />
            </button>
          </>
        ) : (
          <div className="h-[32px] flex-1" />
        )}
      </div>

      <AnimatePresence>
        {isExpanded && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsExpanded(false)}
              className="fixed inset-0 z-40 bg-black/40 backdrop-blur-[2px]"
            />
            <motion.div
              initial={{ opacity: 0, y: -10, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -10, scale: 0.98 }}
              className="absolute left-0 right-0 top-full z-50 bg-[#141516] border-t border-white/5 shadow-2xl pt-2 pb-3 px-5 rounded-b-xl"
            >
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-white/30 text-[10px] font-bold uppercase tracking-widest">
                  Round History
                </h3>
                <button
                  type="button"
                  onClick={() => setIsExpanded(false)}
                  className="p-1 hover:bg-white/5 rounded-full transition-colors"
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="text-white/30"
                  >
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </button>
              </div>

              <div className="grid grid-cols-6 sm:grid-cols-8 md:grid-cols-10 lg:grid-cols-12 gap-x-3 gap-y-1 max-h-[180px] overflow-y-auto scrollbar-hide">
                {history.map((item, i) => {
                  const val = Number(item.crash_point);
                  return (
                    <div
                      key={`${i}-${val}`}
                      className={cn(
                        'text-[13px] font-medium whitespace-nowrap py-1 transition-colors cursor-default',
                        getMultiplierColor(val),
                      )}
                    >
                      {val.toFixed(2)}x
                    </div>
                  );
                })}
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
};

export default HistoryBar;