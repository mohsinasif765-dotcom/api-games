'use client';

import React, { useId, type RefObject } from 'react';
import {
  BET_GRID_ORDER,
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

/* Bet grid in pitch units (0–100): 2 columns × 5 rows. */
const CELL_W = 50;
const CELL_H = 100 / 5;
function cellRect(index: number) {
  return { x: (index % 2) * CELL_W, y: Math.floor(index / 2) * CELL_H, width: CELL_W, height: CELL_H };
}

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
  const uid = useId().replace(/:/g, '');

  return (
    <div className={styles.wheelStage}>
      {/* 1) Raised red band the outer logos sit on (pure CSS, no image) */}
      <div className={styles.wheelBand} aria-hidden />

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

        {/* Winning box: gold edge that follows the cell, round side included. */}
        <svg className={styles.cellEdges} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          <defs>
            <clipPath id={`${uid}-circle`}>
              <circle cx="50" cy="50" r="50" />
            </clipPath>
            {BET_GRID_ORDER.map((brandId, index) => (
              <clipPath key={brandId} id={`${uid}-cell-${index}`}>
                <rect {...cellRect(index)} />
              </clipPath>
            ))}
          </defs>
          {BET_GRID_ORDER.map((brandId, index) => (
            <g
              key={brandId}
              className={`${styles.cellEdge} ${winId === brandId ? styles.cellEdgeWin : ''}`}
              clipPath={`url(#${uid}-circle)`}
            >
              {/* Strokes are double width: the clip keeps only the inner half. */}
              <g clipPath={`url(#${uid}-cell-${index})`}>
                <rect {...cellRect(index)} />
                <circle cx="50" cy="50" r="50" />
              </g>
            </g>
          ))}
        </svg>
      </div>

      {/* Board sits recessed inside the band */}
      <div
        className={styles.pitchRim}
        style={{
          width: `${PITCH_GRID_PCT}%`,
          height: `${PITCH_GRID_PCT}%`,
        }}
        aria-hidden
      />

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
                width: `${RING_LOGO_SIZE_PCT * (icon.wide ?? 1)}%`,
                height: `${RING_LOGO_SIZE_PCT}%`,
              }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={icon.src} alt="" draggable={false} />
            </span>
          );
        })}
      </div>

      {/* 5) Thin blue outer rim */}
      <div
        className={`${styles.wheelRim} ${
          roundBetting && !lite ? styles.wheelFramePulse : ''
        }`}
        aria-hidden
      />
    </div>
  );
}

export const CarWheel = React.memo(CarWheelInner);
