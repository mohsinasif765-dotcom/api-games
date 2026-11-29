'use client';

import { useEffect, useRef, useState } from 'react';
import { useGameViewport } from '@/components/useGameViewport';
import { applyWebViewAccessToken } from '@/lib/webview-auth';
import type { TeenPattiController } from '@/lib/teen-patti-phaser/TeenPattiController';
import { BET_OPTIONS, CHIPS } from '@/lib/teen-patti-phaser/config';
import { preloadImages } from '@/lib/preloadImages';
import { TeenPattiHud } from './TeenPattiHud';
import styles from './teen-patti.module.css';

const STAGE_WIDTH = 390;
/**
 * Shortest stage before we shrink it. Header art is pinned to the top and the
 * board + chip bar to the bottom; a shorter WebView closes the empty space
 * (bottom strip first, then the gap — see .boxesStage), width stays full.
 * Only below 600 does the whole stage scale down.
 */
const MIN_STAGE_HEIGHT = 600;
const SPLASH_SRC = '/teen-patti/splach-screen.jpeg?v=2';

/**
 * Board art the first screen shows. The splash waits for these (decoded) so
 * the table never pops in half-drawn. Popups/celebration art load on demand.
 * (Phaser was only used as a loader here — its scene drew nothing — so it is
 * no longer started: no ~1 MB engine, no WebGL context on the phone.)
 */
const BOARD_IMAGES = [
  '/teen-patti/backgroung-emage.webp?v=2',
  '/teen-patti/game-boxes.webp?v=2',
  '/teen-patti/logo.webp?v=3',
  '/teen-patti/cone-stack.webp?v=3',
  '/teen-patti/guldast.webp?v=4',
  '/teen-patti/thermoce.webp?v=2',
  '/teen-patti/back-butten.webp?v=2',
  '/teen-patti/people_button.webp?v=3',
  '/teen-patti/sound_button.webp?v=3',
  '/teen-patti/help_button.webp?v=3',
  '/teen-patti/balance_bar.webp?v=1',
  '/teen-patti/repeat-buten.webp?v=8',
  ...BET_OPTIONS.map((o) => o.dessertImage),
  ...CHIPS.map((c) => c.image),
];

export default function TeenPattiPage() {
  const { viewportRef, height, scale } = useGameViewport(
    STAGE_WIDTH,
    MIN_STAGE_HEIGHT,
    448 / STAGE_WIDTH,
  );
  const stageHeight = Math.max(MIN_STAGE_HEIGHT, height / scale);
  const hostRef = useRef<HTMLDivElement>(null);
  const [controller, setController] = useState<TeenPattiController | null>(null);
  const [splash, setSplash] = useState(true);
  const [loadProgress, setLoadProgress] = useState(0);

  useEffect(() => {
    let destroyed = false;
    let instance: TeenPattiController | null = null;
    let offProgress: (() => void) | null = null;
    let closed = false;

    const closeSplash = () => {
      if (destroyed || closed) return;
      closed = true;
      setLoadProgress(100);
      window.setTimeout(() => {
        if (!destroyed) setSplash(false);
      }, 320);
    };

    // Arm first — never depend on Phaser / network reaching the end of boot.
    const failsafe = window.setTimeout(() => closeSplash(), 3500);

    const boot = async () => {
      try {
        setLoadProgress(8);
        const params = new URLSearchParams(window.location.search);
        await applyWebViewAccessToken(params.get('token'));
        if (destroyed) return;

        setLoadProgress(18);
        // Board art downloads while the controller module + session load.
        const art = preloadImages(BOARD_IMAGES, (pct) => {
          if (!destroyed) setLoadProgress((prev) => Math.max(prev, 18 + Math.round(pct * 0.6)));
        });
        const { TeenPattiController } = await import(
          '@/lib/teen-patti-phaser/TeenPattiController'
        );
        if (destroyed) return;

        setLoadProgress((p) => Math.max(p, 40));
        instance = new TeenPattiController();
        offProgress = instance.on('loadProgress', (pct) => {
          if (destroyed) return;
          setLoadProgress((prev) => Math.max(prev, pct));
          if (pct >= 100) closeSplash();
        });
        setController(instance);

        setLoadProgress((p) => Math.max(p, 55));
        // Network must not block the UI forever.
        await Promise.race([
          instance.start().catch((err) => {
            console.error('[teen-patti] controller.start failed', err);
          }),
          new Promise<void>((r) => window.setTimeout(r, 6000)),
        ]);
        if (destroyed) return;

        // Art never blocks past the failsafe; a missing image resolves too.
        await Promise.race([art, new Promise<void>((r) => window.setTimeout(r, 2500))]);
        if (destroyed) return;
        await new Promise((r) => requestAnimationFrame(() => r(null)));

        setLoadProgress(100);
        closeSplash();
      } catch (err) {
        console.error('[teen-patti] boot failed', err);
        closeSplash();
      }
    };

    void boot();

    return () => {
      destroyed = true;
      window.clearTimeout(failsafe);
      offProgress?.();
      instance?.destroy();
      instance = null;
    };
  }, []);

  const percent = Math.min(100, Math.max(0, loadProgress));

  return (
    // Keep content visible under splash so refs/Phaser can mount (splash covers it).
    <div data-loading="false" className={`game-viewport ${styles.viewport}`}>
      {splash && (
        <div className={styles.splash} aria-busy="true">
          <div className={styles.splashInner}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={SPLASH_SRC}
              alt="Teen Patti"
              className={styles.splashBg}
              fetchPriority="high"
              draggable={false}
            />
            <div className={styles.splashFooter}>
              <div className={styles.splashBarTrack}>
                <div
                  className={styles.splashBarFill}
                  style={{ width: `${Math.max(percent, 4)}%` }}
                />
              </div>
              <div className={styles.splashPct}>{percent}%</div>
            </div>
          </div>
        </div>
      )}

      <div className="game-viewport-content" ref={viewportRef}>
        <div
          className={styles.root}
          style={{
            width: STAGE_WIDTH,
            height: stageHeight,
            transform: `scale(${scale})`,
          }}
        >
          <TeenPattiHud controller={controller} canvasHostRef={hostRef} />
        </div>
      </div>
    </div>
  );
}
