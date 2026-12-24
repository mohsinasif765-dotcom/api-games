'use client';

import { useEffect, useState } from 'react';
import { preload } from 'react-dom';
import styles from './splash.module.css';

const FADE_MS = 420;

/**
 * Loading screen, as the pack's Splash.json lays it out: the casino scene,
 * the Super 777 logo plate and the loader bar with the percentage under it.
 */
export function Super777Splash({ progress, visible }: { progress: number; visible: boolean }) {
  // Ask for the art before the stylesheet asks for it.
  preload('/super-777/splash-bg.webp', { as: 'image', fetchPriority: 'high' });
  preload('/super-777/logo-plate.webp', { as: 'image', fetchPriority: 'high' });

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
      <span className={styles.logo} role="img" aria-label="Super 777" />
      <div
        className={styles.load}
        role="progressbar"
        aria-label="Loading"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
      >
        <div className={styles.track}>
          <div className={styles.fillArea}>
            <span style={{ width: `${pct}%` }} />
          </div>
        </div>
        <b className={styles.pct}>Loading… {pct}%</b>
      </div>
    </div>
  );
}
