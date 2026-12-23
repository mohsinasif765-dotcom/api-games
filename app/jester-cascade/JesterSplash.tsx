'use client';

import { useEffect, useState } from 'react';
import { preload } from 'react-dom';
import styles from './splash.module.css';

const FADE_MS = 420;

/**
 * Loading screen: the pack's splash background (its logo painted over), the
 * jester hat, our own title and the pack's loader bar.
 */
export function JesterSplash({ progress, visible }: { progress: number; visible: boolean }) {
  // Ask for the art before the stylesheet asks for it.
  preload('/jester-cascade/splash-bg.webp', { as: 'image', fetchPriority: 'high' });
  preload('/jester-cascade/splash-hat.webp', { as: 'image', fetchPriority: 'high' });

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
      <div className={styles.art}>
        <span className={styles.hat} />
        <span className={styles.title} role="img" aria-label="Jester Cascade" />
        <div
          className={styles.load}
          role="progressbar"
          aria-label="Loading"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
        >
          <div className={styles.fillArea}>
            <span style={{ width: `${pct}%` }} />
          </div>
          <b className={styles.pct}>{pct}%</b>
        </div>
      </div>
    </div>
  );
}
