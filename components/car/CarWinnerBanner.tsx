'use client';

import React, { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { WinnerInfo } from './constants';
import styles from '@/app/bounty-racing/bounty-racing.module.css';

type CarWinnerBannerProps = {
  winnerInfo: WinnerInfo | null;
  lite: boolean;
  /** Wheel box: the sheet drops down from its middle. */
  anchorRef?: RefObject<HTMLElement | null>;
  /** How long the sheet stays (for the seconds counter). */
  durationMs?: number;
};

function formatChip(n: number) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(n % 1000 === 0 ? 0 : 1)}K`;
  return String(n);
}

function Star({ className }: { className: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden>
      <path d="M12 2.5l2.6 6.1 6.6.6-5 4.4 1.5 6.5L12 16.7l-5.7 3.4 1.5-6.5-5-4.4 6.6-.6z" />
    </svg>
  );
}

/** Result sheet: drops down over the lower half of the wheel, like the reference. */
function CarWinnerBannerInner({ winnerInfo, anchorRef, durationMs = 4000 }: CarWinnerBannerProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [top, setTop] = useState<number | null>(null);
  const [secs, setSecs] = useState(Math.ceil(durationMs / 1000));

  useLayoutEffect(() => {
    if (!winnerInfo) return;
    const root = rootRef.current;
    const anchor = anchorRef?.current;
    const parent = root?.offsetParent as HTMLElement | null;
    if (!root || !anchor || !parent) return;
    const a = anchor.getBoundingClientRect();
    const p = parent.getBoundingClientRect();
    // Scale-aware: the frame may be CSS-scaled, offsets are in layout px.
    const k = parent.offsetHeight > 0 ? p.height / parent.offsetHeight : 1;
    setTop(Math.max(0, (a.top + a.height * 0.56 - p.top) / k));
  }, [winnerInfo, anchorRef]);

  useEffect(() => {
    if (!winnerInfo) return;
    const endAt = Date.now() + durationMs;
    setSecs(Math.ceil(durationMs / 1000));
    const id = window.setInterval(() => {
      setSecs(Math.max(0, Math.ceil((endAt - Date.now()) / 1000)));
    }, 250);
    return () => window.clearInterval(id);
  }, [winnerInfo, durationMs]);

  if (!winnerInfo) return null;

  const mult = winnerInfo.brand?.multiplier ?? 0;
  const myBet = winnerInfo.myBet ?? 0;
  const myWinAmount = winnerInfo.myWin ?? 0;
  const status =
    myWinAmount > 0
      ? `You won +${formatChip(Math.round(myWinAmount))}`
      : myBet > 0
        ? 'Better luck next round'
        : 'No bets placed this round';
  const winners = (winnerInfo.top ?? []).slice(0, 3);

  return (
    <div
      ref={rootRef}
      className={styles.resultSheetWrap}
      style={{ top: top ?? '50%' }}
      role="dialog"
      aria-label="Round result"
    >
      <div className={styles.resultSheet}>
        <div className={styles.resultHead}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/assets/car/result-top.webp" alt="" draggable={false} />
          <span>NO. {winnerInfo.roundNo || '—'}</span>
        </div>
        <span className={styles.resultSecs}>{secs}s</span>

        <div className={styles.resultHero}>
          <span className={styles.resultRays} aria-hidden />
          <Star className={`${styles.resultStar} ${styles.resultStar1}`} />
          <Star className={`${styles.resultStar} ${styles.resultStar2}`} />
          <Star className={`${styles.resultStar} ${styles.resultStar3}`} />
          <Star className={`${styles.resultStar} ${styles.resultStar4}`} />
          <span className={styles.resultLogo}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={winnerInfo.brand?.logo || ''}
              alt={winnerInfo.brand?.name || ''}
              draggable={false}
            />
          </span>
        </div>
        <div className={styles.resultMult}>X{mult}</div>
        <div className={`${styles.resultStatus} ${myWinAmount > 0 ? styles.resultStatusWin : ''}`}>
          {status}
        </div>

        <div className={styles.resultTopBox}>
          <div className={styles.resultTopTitle}>
            <span />
            Top winner of this round
            <span />
          </div>
          {winners.length > 0 ? (
            <div className={styles.resultTopRow}>
              {winners.map((w, i) => (
                <div key={`${w.name}-${i}`} className={styles.resultTopItem}>
                  <span className={styles.resultAvatar}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={w.avatar} alt="" draggable={false} />
                    <span className={`${styles.resultRank} ${styles[`resultRank${i + 1}`]}`}>
                      {i + 1}
                    </span>
                  </span>
                  <span className={styles.resultName} title={w.name}>
                    {w.name}
                  </span>
                  <span className={styles.resultAmount}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src="/greedy-lion/g-coin.webp?v=2" alt="" draggable={false} />
                    {formatChip(Math.round(w.amount))}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className={styles.resultNoWinner}>No winner this round</div>
          )}
        </div>
      </div>
    </div>
  );
}

export const CarWinnerBanner = React.memo(CarWinnerBannerInner);
