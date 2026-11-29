'use client';

import { useEffect, useRef, useState } from 'react';
import { useGameViewport } from '@/components/useGameViewport';
import { applyWebViewAccessToken } from '@/lib/webview-auth';
import type { TeenPattiController } from '@/lib/teen-patti-phaser/TeenPattiController';
import { TeenPattiHud } from './TeenPattiHud';
import styles from './teen-patti.module.css';

const STAGE_WIDTH = 390;
const MIN_STAGE_HEIGHT = 720;
const SPLASH_SRC = '/teen-patti/splach-screen.jpeg?v=2';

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
    let game: import('phaser').Game | null = null;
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
        const [{ createTeenPattiGame }, { TeenPattiController }] =
          await Promise.all([
            import('@/lib/teen-patti-phaser/createGame'),
            import('@/lib/teen-patti-phaser/TeenPattiController'),
          ]);
        if (destroyed) return;

        setLoadProgress(40);
        instance = new TeenPattiController();
        offProgress = instance.on('loadProgress', (pct) => {
          if (destroyed) return;
          setLoadProgress((prev) => Math.max(prev, pct));
          if (pct >= 100) closeSplash();
        });
        setController(instance);

        setLoadProgress(55);
        // Network must not block the UI forever.
        await Promise.race([
          instance.start().catch((err) => {
            console.error('[teen-patti] controller.start failed', err);
          }),
          new Promise<void>((r) => window.setTimeout(r, 6000)),
        ]);
        if (destroyed) return;

        setLoadProgress(78);
        await new Promise((r) => requestAnimationFrame(() => r(null)));
        await new Promise((r) => requestAnimationFrame(() => r(null)));

        if (!destroyed && hostRef.current && instance) {
          try {
            game = createTeenPattiGame({
              parent: hostRef.current,
              controller: instance,
            });
          } catch (err) {
            console.error('[teen-patti] Phaser create failed', err);
          }
        }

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
      game?.destroy(true);
      game = null;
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
