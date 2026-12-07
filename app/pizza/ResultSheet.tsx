'use client';

import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { User } from 'lucide-react';
import styles from './pizza.module.css';

export type ResultWinner = {
  payout_amount: number;
  users?: { id?: string; display_name?: string | null; avatar_url?: string | null };
};

type Props = {
  roundNo: number | null;
  food: { name: string; image: string; multiplier: number } | undefined;
  myWin: number;
  myBet: number;
  winners: ResultWinner[];
  durationMs: number;
  onClose: () => void;
};

function short(n: number) {
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${+(n / 1000).toFixed(1)}K`;
  return n.toLocaleString();
}

/** Round result panel: drops over the board, closes on its own. */
export function ResultSheet({ roundNo, food, myWin, myBet, winners, durationMs, onClose }: Props) {
  const [secs, setSecs] = useState(Math.ceil(durationMs / 1000));

  useEffect(() => {
    const endAt = Date.now() + durationMs;
    const id = window.setInterval(() => {
      setSecs(Math.max(0, Math.ceil((endAt - Date.now()) / 1000)));
    }, 250);
    return () => window.clearInterval(id);
  }, [durationMs]);

  const won = myWin > 0;
  // Podium order: 2nd, 1st, 3rd.
  const podium = [winners[1], winners[0], winners[2]];
  const rankOf = [2, 1, 3];

  return (
    <motion.div
      className={styles.rsBack}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={onClose}
    >
      <motion.div
        className={styles.rsPanel}
        initial={{ y: '-30%', opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: '-20%', opacity: 0 }}
        transition={{ type: 'spring', stiffness: 260, damping: 24 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.rsScallops} aria-hidden />
        <span className={styles.rsTopFood}>
          {food && <img src={food.image} alt="" />}
        </span>

        <div className={styles.rsHead}>
          <div className={styles.rsFaceBox}>
            <span className={styles.rsSecs}>{secs}s</span>
            <span className={styles.rsFace} aria-hidden>
              {won ? '😋' : '😥'}
            </span>
          </div>
          <div className={styles.rsInfo}>
            <div className={styles.rsRoundBox}>
              <div className={styles.rsRoundTitle}>
                {`The ${roundNo ?? ''} round's results:`}
              </div>
              <div className={styles.rsRoundFood}>
                {food && <img src={food.image} alt={food.name} />}
              </div>
            </div>
            <div className={`${styles.rsMsg} ${won ? styles.rsMsgWin : ''}`}>
              {won ? (
                <>
                  Congratulations!
                  <br />
                  You won <b>+{myWin.toLocaleString()}</b>
                </>
              ) : myBet > 0 ? (
                <>
                  Sorry,
                  <br />
                  you just missed the jackpot~
                </>
              ) : (
                <>
                  No bets this round,
                  <br />
                  try the next one~
                </>
              )}
            </div>
          </div>
        </div>

        <div className={styles.rsPodium}>
          {winners.length === 0 ? (
            <div className={styles.rsNone}>No winner this round</div>
          ) : (
            podium.map((w, i) =>
              w ? (
                <div
                  key={i}
                  className={`${styles.rsWinner} ${rankOf[i] === 1 ? styles.rsFirst : ''}`}
                >
                  <span className={styles.rsName}>{w.users?.display_name || 'Player'}</span>
                  <span className={styles.rsAvatar}>
                    {w.users?.avatar_url ? (
                      <img src={w.users.avatar_url} alt="" />
                    ) : (
                      <User size={34} />
                    )}
                    <i className={styles.rsRank}>{rankOf[i]}</i>
                    {rankOf[i] === 1 && <em className={styles.rsCrown} aria-hidden>👑</em>}
                  </span>
                  <span className={styles.rsAmt}>
                    <span className={styles.rsBean} />
                    {short(Math.round(Number(w.payout_amount) || 0))}
                  </span>
                </div>
              ) : (
                <div key={i} className={styles.rsWinner} />
              ),
            )
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}
