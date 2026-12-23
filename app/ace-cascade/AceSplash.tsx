'use client';

import { useEffect, useState } from 'react';
import { preload } from 'react-dom';
import styles from './splash.module.css';

const FADE_MS = 420;

/**
 * Loading screen: the pack's splash art (SuperAce_Splash, no title in it) on a
 * matching green sunburst for taller or wider screens, and its blue loader bar.
 */
export function AceSplash({ progress, visible }: { progress: number; visible: boolean }) {
  // Ask for the art before the stylesheet asks for it.
  preload('/ace-cascade/splash-art.webp', { as: 'image', fetchPriority: 'high' });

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
          <div className={styles.pct}>Loading....... {pct}%</div>
        </div>
      </div>
    </div>
  );
}
