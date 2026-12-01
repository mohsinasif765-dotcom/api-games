'use client';

import React, { type RefObject } from 'react';
import { CHIPS } from './constants';
import styles from '@/app/bounty-racing/bounty-racing.module.css';

type CarBetFooterProps = {
  selectedChip: number;
  onSelectChip: (value: number) => void;
  lite: boolean;
  chipRefs: RefObject<Record<number, HTMLButtonElement | null>>;
};

function CarBetFooterInner({ selectedChip, onSelectChip, chipRefs }: CarBetFooterProps) {
  return (
    <div className={styles.bottomBlock} style={{ pointerEvents: 'auto' }}>
      <div className={styles.chipsTray} role="group" aria-label="Bet chips">
        {CHIPS.map((chip) => (
          <button
            key={chip.amount}
            type="button"
            className={`${styles.chipSlot} ${
              selectedChip === chip.amount ? styles.chipSlotActive : ''
            }`}
            ref={(el) => {
              chipRefs.current[chip.amount] = el;
            }}
            onClick={() => onSelectChip(chip.amount)}
            aria-label={`Select chip ${chip.label}`}
            aria-pressed={selectedChip === chip.amount}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={chip.image}
              alt=""
              className={styles.chipCoin}
              draggable={false}
            />
          </button>
        ))}
      </div>
    </div>
  );
}

export const CarBetFooter = React.memo(CarBetFooterInner);
