'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { GameSplash } from '@/components/GameSplash';
import { useGameViewport } from '@/components/useGameViewport';
import { applyWebViewAccessToken } from '@/lib/webview-auth';
import type { FootballController } from '@/lib/football-phaser/FootballController';
import { FootballHud } from './FootballHud';
import styles from './football-phaser.module.css';

const MIN_FRAME_WIDTH = 390;
const MIN_FRAME_HEIGHT = 620;

/**
 * Hybrid shell: Phaser canvas (wheel) + HTML overlay (bets / chrome).
 * Ported from SK Live football-phaser.
 */
export default function FootballPhaserPage() {
  const { viewportRef, scale, width, height } = useGameViewport(
    MIN_FRAME_WIDTH,
    MIN_FRAME_HEIGHT,
    1,
  );
  const hostRef = useRef<HTMLDivElement>(null);
  const [controller, setController] = useState<FootballController | null>(
    null,
  );
  const [splash, setSplash] = useState(true);
  const [loadProgress, setLoadProgress] = useState(0);

  useEffect(() => {
    let destroyed = false;
    let game: import('phaser').Game | null = null;
    let instance: FootballController | null = null;
    let offProgress: (() => void) | null = null;
    const failsafe = window.setTimeout(() => {
      if (!destroyed) {
        setLoadProgress(100);
        setSplash(false);
      }
    }, 6000);

    const boot = async () => {
      const params = new URLSearchParams(window.location.search);
      await applyWebViewAccessToken(params.get('token'));

      const [{ createFootballGame }, { FootballController }] =
        await Promise.all([
          import('@/lib/football-phaser/createGame'),
          import('@/lib/football-phaser/FootballController'),
        ]);

      if (destroyed) return;

      instance = new FootballController();
      offProgress = instance.on('loadProgress', (pct) => {
        setLoadProgress(pct);
        if (pct >= 100) {
          window.setTimeout(() => {
            if (!destroyed) {
              setSplash(false);
              void import('@/lib/flutter-bridge').then(({ notifyReady }) =>
                notifyReady({ game: 'football' }),
              );
            }
          }, 450);
        }
      });
      setController(instance);
      const started = instance.start().catch((err) => {
        console.error('[football] start failed', err);
      });

      for (let i = 0; i < 20 && !destroyed && !hostRef.current; i++) {
        await new Promise((r) => requestAnimationFrame(() => r(null)));
      }
      if (destroyed || !hostRef.current || !instance) return;

      game = createFootballGame({
        parent: hostRef.current,
        controller: instance,
      });
      await started;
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

  const loading = splash || !controller;

  return (
    <div data-loading={loading} className={`game-viewport ${styles.root}`}>
      <GameSplash
        visible={loading}
        name="Bounty Football"
        src="/footbal2/seven.webp"
        background="#062214"
        progress={loadProgress}
        cover
      />
      <div ref={viewportRef} className="game-viewport-content">
        <div
          className={styles.frame}
          style={{
            '--available-frame-w': `${width ? width / scale : MIN_FRAME_WIDTH}px`,
            '--frame-h': `${height ? height / scale : MIN_FRAME_HEIGHT}px`,
            transform: `scale(${scale})`,
          } as CSSProperties}
        >
          <FootballHud
            controller={controller}
            canvasHostRef={hostRef}
          />
        </div>
      </div>
    </div>
  );
}
