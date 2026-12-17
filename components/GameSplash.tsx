'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import styles from './game-splash.module.css';

type Props = {
  name: string;
  src: string;
  background: string;
  progress: number;
  /** Tiny/blurred stand-in painted until `src` arrives. */
  placeholder?: string;
  /**
   * Keep the splash mounted and toggle this instead of unmounting it: when it
   * turns false the splash fades out (~0.4 s) and then removes itself.
   */
  visible?: boolean;
  /**
   * Full-screen art (object-fit: cover) with the loader laid over its lower
   * part, for portrait splash art made for phones. Default: whole art + blur.
   */
  cover?: boolean;
  /**
   * With `cover`: pin the loader to a spot on the art instead of the screen
   * bottom — e.g. just under a "Loading" caption painted into the art.
   * `at` is that spot as a fraction of the art's height (0 top … 1 bottom),
   * `ratio` the art's height / width.
   */
  loaderOnArt?: { at: number; ratio: number };
};

const FADE_MS = 420;
/** While real progress is still near 0 (engine/JS chunks downloading on a slow
 *  network) the bar creeps toward this %, so it never looks frozen. */
const CREEP_MAX = 35;
const CREEP_TAU_MS = 5000;

/**
 * Shared loading screen for every H5 game.
 *
 * Full-bleed on any phone shape without cropping the art: the same image,
 * blurred and dimmed, covers the whole screen; the art itself is shown whole
 * (contain) on top. A glowing progress bar sits on a soft scrim at the
 * bottom (safe-area aware), and the splash fades out instead of popping off.
 */
export function GameSplash({
  name,
  src,
  background,
  progress,
  placeholder,
  visible = true,
  cover = false,
  loaderOnArt,
}: Props) {
  const [mounted, setMounted] = useState(visible);
  const [shown, setShown] = useState(0);

  useEffect(() => {
    if (visible) {
      setMounted(true);
      return;
    }
    const t = window.setTimeout(() => setMounted(false), FADE_MS);
    return () => window.clearTimeout(t);
  }, [visible]);

  // Displayed % = max(real progress, time-based creep); never goes backwards.
  useEffect(() => {
    if (!visible) return;
    // Timed from page start (performance.now()), like the CSS creep on .fill,
    // so the number matches the bar even when hydration is late.
    const tick = () => {
      const creep = CREEP_MAX * (1 - Math.exp(-performance.now() / CREEP_TAU_MS));
      setShown((prev) => Math.max(prev, creep));
    };
    tick();
    const id = window.setInterval(tick, 250);
    return () => window.clearInterval(id);
  }, [visible]);

  if (!mounted) return null;

  const percent = Math.round(Math.min(100, Math.max(0, progress, shown)));
  const backdrop = placeholder || src;

  return (
    <div
      className={`${styles.splash} ${cover ? styles.cover : ''} ${
        cover && loaderOnArt ? styles.loaderOnArt : ''
      } ${visible ? '' : styles.leaving}`}
      style={
        {
          backgroundColor: background,
          ...(loaderOnArt && {
            '--art-ratio': loaderOnArt.ratio,
            '--loader-at': loaderOnArt.at,
          }),
          '--splash-backdrop': `url("${backdrop}")`,
          '--splash-fade': `${FADE_MS}ms`,
        } as CSSProperties
      }
      aria-busy={visible}
    >
      <div className={styles.backdrop} aria-hidden />
      <div
        className={styles.art}
        style={placeholder ? { backgroundImage: `url("${placeholder}")` } : undefined}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={name} fetchPriority="high" draggable={false} />
      </div>
      <div className={styles.footer}>
        <div
          className={styles.track}
          role="progressbar"
          aria-label={`Loading ${name}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
        >
          <span className={styles.fill} style={{ width: `${Math.max(percent, 3)}%` }} />
        </div>
        <span className={styles.label}>
          {percent >= 100 ? 'Ready' : 'Loading'}
          <b>{percent}%</b>
        </span>
      </div>
    </div>
  );
}
