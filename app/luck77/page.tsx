'use client';

import { useEffect, useRef, useState } from 'react';
import { GameSplash } from '@/components/GameSplash';
import {
  useGameViewport,
  useSupportsContainerQueries,
} from '@/components/useGameViewport';
import { applyWebViewAccessToken } from '@/lib/webview-auth';
import type { Lucky77Controller } from '@/lib/lucky-77-phaser/Lucky77Controller';
import { Lucky77Hud } from './Lucky77Hud';
import styles from './lucky-77.module.css';

const STAGE_WIDTH = 390;
/**
 * Shortest stage before the whole game scales down. With container queries
 * the layout shrinks to fit (see the module CSS, `cqh`); old WebViews without
 * them keep the previous, taller minimum.
 */
const MIN_STAGE_HEIGHT = 590;
const LEGACY_MIN_STAGE_HEIGHT = 710;

export default function Lucky77Page() {
  const cqh = useSupportsContainerQueries();
  const minStageHeight = cqh ? MIN_STAGE_HEIGHT : LEGACY_MIN_STAGE_HEIGHT;
  const { viewportRef, height, scale } = useGameViewport(
    STAGE_WIDTH,
    minStageHeight,
    448 / STAGE_WIDTH,
  );
  const stageHeight = Math.max(minStageHeight, height / scale);
  const hostRef = useRef<HTMLDivElement>(null);
  const [controller, setController] = useState<Lucky77Controller | null>(null);
  const [splash, setSplash] = useState(true);
  const [loadProgress, setLoadProgress] = useState(0);

  useEffect(() => {
    let destroyed = false;
    let game: import('phaser').Game | null = null;
    let instance: Lucky77Controller | null = null;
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

      const [{ createLucky77Game }, { Lucky77Controller }] = await Promise.all([
        import('@/lib/lucky-77-phaser/createGame'),
        import('@/lib/lucky-77-phaser/Lucky77Controller'),
      ]);

      if (destroyed) return;

      instance = new Lucky77Controller();
      offProgress = instance.on('loadProgress', (pct) => {
        setLoadProgress(pct);
        if (pct >= 100) {
          window.setTimeout(() => {
            if (!destroyed) setSplash(false);
          }, 450);
        }
      });
      setController(instance);
      const started = instance.start().catch((err) => {
        console.error('[luck77] start failed', err);
      });

      for (let i = 0; i < 20 && !destroyed && !hostRef.current; i++) {
        await new Promise((r) => requestAnimationFrame(() => r(null)));
      }
      if (destroyed || !hostRef.current || !instance) return;

      game = createLucky77Game({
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
    <div data-loading={loading} className={`game-viewport ${styles.viewport}`}>
      <GameSplash
        visible={loading}
        name="Lucky 77"
        src="/77/splash.webp"
        background="#12081f"
        progress={loadProgress}
      />
      <div className="game-viewport-content" ref={viewportRef}>
        <div
          className={styles.root}
          style={{ width: STAGE_WIDTH, height: stageHeight, transform: `scale(${scale})` }}
        >
          <Lucky77Hud
            controller={controller}
            canvasHostRef={hostRef}
          />
        </div>
      </div>
    </div>
  );
}
