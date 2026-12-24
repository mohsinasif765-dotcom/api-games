'use client';

import { useEffect, useState } from 'react';
import { preload } from 'react-dom';
import styles from './splash.module.css';

const FADE_MS = 420;

/**
 * Loading screen: the pack's clean splash scene (night city, the Speed
 * Racing title, the car on its platform) with the loader bar under the car.
 */
export function SpeedRacingSplash({ progress, visible }: { progress: number; visible: boolean }) {
  preload('/speed-racing/splash.webp', { as: 'image', fetchPriority: 'high' });

  const [mounted, setMounted] = useState(true);
  useEffect(() => {
    if (visible) return;
    const t = window.setTimeout(() => setMounted(false), FADE_MS);
    return () => window.clearTimeout(t);
  }, [visible]);
  if (!mounted) return null;
  const pct = Math.max(0, Math.min(100, Math.round(progress)));
  return (
    <div className={`${styles.splash} ${visible ? '' : styles.out}`} aria-hidden={!visible}>
      <div className={styles.scene} role="img" aria-label="Speed Racing" />
      <div
        className={styles.load}
        role="progressbar"
        aria-label="Loading"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
      >
        <div className={styles.track}>
          <span style={{ width: `${pct}%` }} />
        </div>
        <b className={styles.pct}>Loading… {pct}%</b>
      </div>
    </div>
  );
}
