'use client';

import { useEffect, useState } from 'react';
import styles from './crash.module.css';

const FADE_MS = 420;
/** While real progress is still near 0 the bar creeps toward this %. */
const CREEP_MAX = 35;
const CREEP_TAU_MS = 5000;

/**
 * Crash loading screen (raw-asstes/Jackpot_UI/Crash_Pack): the logo art shown
 * whole, the screen around it filled with the art's own edge colours, and the
 * striped Loader bar revealed as loading progresses, at the spot it has in
 * Crash_Splash (art 1254×1300, bar 806×54 at 224,860).
 */
export function CrashSplash({ progress, visible }: { progress: number; visible: boolean }) {
  const [gone, setGone] = useState(!visible);
  const [creep, setCreep] = useState(0);

  useEffect(() => {
    if (visible) return;
    const t = window.setTimeout(() => setGone(true), FADE_MS);
    return () => window.clearTimeout(t);
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    const id = window.setInterval(() => {
      const c = CREEP_MAX * (1 - Math.exp(-performance.now() / CREEP_TAU_MS));
      setCreep((prev) => Math.max(prev, c));
    }, 250);
    return () => window.clearInterval(id);
  }, [visible]);

  if (gone && !visible) return null;
  const pct = Math.round(Math.min(100, Math.max(0, progress, creep)));

  return (
    <div className={`${styles.splash} ${visible ? '' : styles.splashLeaving}`} aria-busy={visible}>
      <div className={styles.splashArt}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          className={styles.splashImg}
          src="/crash/Crash_Splash.webp"
          alt="Crash"
          fetchPriority="high"
          draggable={false}
        />
        <div
          className={styles.splashBar}
          role="progressbar"
          aria-label="Loading Crash"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
        >
          <span
            className={styles.splashFill}
            style={{ clipPath: `inset(0 ${100 - Math.max(pct, 4)}% 0 0 round 999px)` }}
          />
        </div>
        <span className={styles.splashPct}>{pct >= 100 ? 'Ready' : `Loading ${pct}%`}</span>
      </div>
    </div>
  );
}
