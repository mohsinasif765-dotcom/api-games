'use client';

import React, { type RefObject } from 'react';
import {
  BET_GRID_ORDER,
  EMPTY_GREEN_RING,
  PITCH_GRID_PCT,
  RING_ICONS,
  RING_LOGO_RADIUS_PCT,
  RING_LOGO_SIZE_PCT,
  brandById,
  chipFaceForAmount,
  formatChip,
  segmentAngleDeg,
  type CarBrand,
  type PlacedChip,
} from './constants';
import styles from '@/app/bounty-racing/bounty-racing.module.css';

type CarWheelProps = {
  brands: CarBrand[];
  currentBets: Record<string, number>;
  allBets?: Record<string, number>;
  chipOnBox?: Record<string, number>;
  placedChips?: PlacedChip[];
  winningBrand: CarBrand | null;
  isSpinning: boolean;
  /** Ring spans in order: the spin moves the highlight on these directly (no re-render per step). */
  ringRefs: RefObject<(HTMLSpanElement | null)[]>;
  winLogoIndex?: number | null;
  lite: boolean;
  roundBetting: boolean;
  onBet: (brandId: string) => void;
  wheelRef?: RefObject<HTMLDivElement | null>;
  brandRefs: RefObject<Record<string, HTMLButtonElement | null>>;
};

function CarWheelInner({
  currentBets,
  allBets = {},
  placedChips = [],
  winningBrand,
  isSpinning,
  ringRefs,
  winLogoIndex = null,
  lite,
  roundBetting,
  onBet,
  brandRefs,
}: CarWheelProps) {
  const winId = winningBrand?.id ?? null;

  return (
    <div className={styles.wheelStage}>
      {/* 1) Green ring — football layout */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={EMPTY_GREEN_RING}
        alt=""
        className={styles.greenRing}
        draggable={false}
      />
      <div className={styles.greenRingTint} aria-hidden />

      {/* 2–3) Round-clipped hub + bet boxes (car logos only) */}
      <div
        className={styles.pitchClip}
        style={{
          width: `${PITCH_GRID_PCT}%`,
          height: `${PITCH_GRID_PCT}%`,
        }}
      >
        <div className={styles.innerBoard} aria-hidden />
        <div className={styles.pitchGrid}>
          {BET_GRID_ORDER.map((brandId, index) => {
            const brand = brandById(brandId);
            if (!brand) return null;
            const myBet = currentBets[brand.id] || 0;
            const roomBet = Math.max(allBets[brand.id] || 0, myBet);
            const isWin = winId === brand.id;
            const dimmed = !!winId && !isWin;
            const isRight = index % 2 === 1;
            const pile = placedChips.filter((chip) => chip.brandId === brand.id).slice(-7);
            return (
              <button
                key={brand.id}
                type="button"
                ref={(el) => {
                  brandRefs.current[brand.id] = el;
                }}
                className={`${styles.teamCell} ${
                  isRight ? styles.teamCellRight : styles.teamCellLeft
                } ${isWin ? styles.teamCellWin : ''} ${
                  dimmed ? styles.teamCellDim : ''
                } ${myBet > 0 ? styles.teamCellHasBet : ''}`}
                disabled={isSpinning || !roundBetting}
                onClick={() => onBet(brand.id)}
                aria-label={`Bet on ${brand.name}`}
              >
                {/* Watermark logo — same layout as reference car game */}
                <span className={styles.teamBrandLogo} aria-hidden>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={brand.logo} alt="" draggable={false} />
                </span>
                <span className={styles.teamMult} aria-hidden>
                  X{brand.multiplier}
                </span>

                {pile.length > 0 && (
                  <span className={styles.chipPile} aria-hidden>
                    {pile.map((chip, pileIndex) => (
                      <span
                        key={chip.id}
                        className={styles.chipPileItem}
                        style={{
                          left: `${50 + chip.ox * 22}%`,
                          top: `${46 + chip.oy * 18}%`,
                          zIndex: pileIndex + 1,
                        }}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={chipFaceForAmount(chip.value)}
                          alt=""
                          draggable={false}
                        />
                      </span>
                    ))}
                  </span>
                )}
                {roomBet > 0 && (
                  <span
                    className={styles.teamPool}
                    title={`${brand.name}: ${formatChip(roomBet)}`}
                  >
                    {formatChip(roomBet)}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* 4) Outer car logos on ring */}
      <div
        className={`${styles.ringLogoLayer} ${
          isSpinning ? styles.ringLogoLayerSpinning : ''
        }`}
        aria-hidden
      >
        {RING_ICONS.map((icon, index) => {
          const deg = segmentAngleDeg(index);
          const rad = (deg * Math.PI) / 180;
          const x = 50 + Math.cos(rad) * RING_LOGO_RADIUS_PCT;
          const y = 50 + Math.sin(rad) * RING_LOGO_RADIUS_PCT;
          const winner =
            !isSpinning && winLogoIndex === index && !!winId;
          return (
            <span
              key={icon.id}
              ref={(el) => {
                ringRefs.current[index] = el;
              }}
              className={`${styles.ringLogo} ${winner ? styles.ringLogoWinner : ''}`}
              style={{
                left: `${x}%`,
                top: `${y}%`,
                width: `${RING_LOGO_SIZE_PCT}%`,
                height: `${RING_LOGO_SIZE_PCT}%`,
              }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={icon.src} alt="" draggable={false} />
            </span>
          );
        })}
      </div>

      {/* 5) Blue frame */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/assets/goole-fream.png"
        alt=""
        className={`${styles.goldFrame} ${
          roundBetting && !lite ? styles.wheelFramePulse : ''
        }`}
        draggable={false}
      />
    </div>
  );
}

export const CarWheel = React.memo(CarWheelInner);
