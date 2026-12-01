'use client';

import React from 'react';
import { motion } from 'framer-motion';
import { chipFaceForAmount, type FlyingCoin } from './constants';
import styles from '@/app/bounty-racing/bounty-racing.module.css';

type FlyingCoinsLayerProps = {
  coins: FlyingCoin[];
  lite: boolean;
  onDone: (id: number) => void;
};

function FlyingCoinsLayerInner({ coins, lite, onDone }: FlyingCoinsLayerProps) {
  if (coins.length === 0) return null;

  return (
    <div className={styles.flyLayer}>
      {coins.map((coin) => {
        const leaving = coin.phase === 'out';
        return (
          <motion.div
            key={coin.id}
            initial={{ x: coin.x, y: coin.y, scale: leaving ? 1 : 0.72, opacity: 1 }}
            animate={{
              x: coin.tx,
              y: coin.ty,
              scale: leaving ? 0.45 : 1,
              opacity: leaving ? 0 : 1,
            }}
            transition={{
              duration: leaving ? (lite ? 0.42 : 0.55) : lite ? 0.32 : 0.48,
              ease: leaving ? 'easeIn' : 'easeOut',
            }}
            onAnimationComplete={() => onDone(coin.id)}
            className={styles.flyChip}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={chipFaceForAmount(coin.value)} alt="" draggable={false} />
          </motion.div>
        );
      })}
    </div>
  );
}

export const FlyingCoinsLayer = React.memo(FlyingCoinsLayerInner);
