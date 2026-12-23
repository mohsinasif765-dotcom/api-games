'use client';

import { useEffect, useState } from 'react';
import styles from './splash.module.css';

const FADE_MS = 420;

/** Loading screen: title over a fan of cards, gold loader bar. */
export function AceSplash({ progress, visible }: { progress: number; visible: boolean }) {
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
      <div className={styles.fan} aria-hidden>
        <i style={{ backgroundImage: 'url(/ace-cascade/card-queen.webp)', ['--a' as string]: '-24deg' }} />
        <i style={{ backgroundImage: 'url(/ace-cascade/card-king-g.webp)', ['--a' as string]: '-8deg' }} />
        <i style={{ backgroundImage: 'url(/ace-cascade/card-wild.webp)', ['--a' as string]: '8deg' }} />
        <i style={{ backgroundImage: 'url(/ace-cascade/card-ace.webp)', ['--a' as string]: '24deg' }} />
      </div>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className={styles.title} src="/ace-cascade/title.webp" alt="Ace Cascade" />
      <div className={styles.bar}>
        <span style={{ width: `${pct}%` }} />
      </div>
      <div className={styles.pct}>Loading {pct}%</div>
    </div>
  );
}
