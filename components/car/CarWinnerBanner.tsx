'use client';

import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import type { WinnerInfo } from './constants';
import styles from '@/app/bounty-racing/bounty-racing.module.css';

type CarWinnerBannerProps = {
  winnerInfo: WinnerInfo | null;
  lite: boolean;
  roundNo?: string;
};

function formatChip(n: number) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(n % 1000 === 0 ? 0 : 1)}K`;
  return String(n);
}

function CarWinnerBannerInner({ winnerInfo, roundNo }: CarWinnerBannerProps) {
  return (
    <AnimatePresence>
      {winnerInfo && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className={styles.winPopupOverlay}
          role="dialog"
          aria-label="Round result"
        >
          <div className={styles.winPopup}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/football/popup.webp"
              alt=""
              className={styles.winPopupBg}
              draggable={false}
            />

            <div className={styles.winPopupTitle}>
              NO. {roundNo || '000'}
            </div>

            <div className={styles.winPopupBody}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={winnerInfo.brand?.logo || ''}
                alt={winnerInfo.brand?.name || ''}
                className={styles.winPopupLogo}
                draggable={false}
              />
              <div className={styles.winPopupMult}>
                X{winnerInfo.brand?.multiplier ?? 0}
              </div>
              <div className={styles.resultPlayer} title={winnerInfo.name}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={winnerInfo.avatar}
                  alt=""
                  draggable={false}
                  style={{
                    width: '1.6rem',
                    height: '1.6rem',
                    borderRadius: '50%',
                    objectFit: 'cover',
                  }}
                />
                <span>{winnerInfo.name}</span>
              </div>
              <div className={styles.winPopupStatus}>
                {winnerInfo.isUserWin && winnerInfo.amount > 0
                  ? `You won +${formatChip(winnerInfo.amount)}`
                  : winnerInfo.amount > 0
                    ? `${winnerInfo.name} won ${formatChip(winnerInfo.amount)}`
                    : 'You have selected nothing this round'}
              </div>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export const CarWinnerBanner = React.memo(CarWinnerBannerInner);
