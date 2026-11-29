'use client';

import { useEffect, useRef, useState } from 'react';
import { GreedySky } from '@/components/GreedySky';
import { GameSplash } from '@/components/GameSplash';
import { useGameViewport } from '@/components/useGameViewport';
import { applyWebViewAccessToken } from '@/lib/webview-auth';
import { GAME_WIDTH } from '@/lib/greedy-baby-phaser/config';
import type { GreedyBabyController } from '@/lib/greedy-baby-phaser/GreedyBabyController';
import { GreedyBabyHud } from './GreedyBabyHud';
import styles from './greedy-baby.module.css';

const MIN_STAGE_HEIGHT = 540;
const MAX_STAGE_WIDTH = 448;

/**
 * Hybrid shell: Phaser canvas (wheel visuals) + HTML overlay (all text / chrome).
 * Ported from SK Live greedy-phaser.
 */
export default function GreedyBabyPhaserPage() {
  const hostRef = useRef<HTMLDivElement>(null);
  const { viewportRef, scale, width, height } = useGameViewport(
    GAME_WIDTH,
    MIN_STAGE_HEIGHT,
    1,
  );
  // Wider phones: widen the stage (like Greedy Lion) instead of leaving side
  // bars — the HUD and the wheel canvas are laid out to the stage width.
  const stageWidth = Math.min(MAX_STAGE_WIDTH, Math.max(GAME_WIDTH, width / scale));
  const stageHeight = Math.max(MIN_STAGE_HEIGHT, height / scale);
  const [controller, setController] = useState<GreedyBabyController | null>(
    null,
  );
  const [splash, setSplash] = useState(true);
  const [loadProgress, setLoadProgress] = useState(0);

  useEffect(() => {
    let destroyed = false;
    let game: import('phaser').Game | null = null;
    let instance: GreedyBabyController | null = null;
    let offProgress: (() => void) | null = null;

    const boot = async () => {
      const params = new URLSearchParams(window.location.search);
      await applyWebViewAccessToken(params.get('token'));

      const [{ createGreedyBabyGame }, { GreedyBabyController }] =
        await Promise.all([
          import('@/lib/greedy-baby-phaser/createGame'),
          import('@/lib/greedy-baby-phaser/GreedyBabyController'),
        ]);

      if (destroyed) return;

      instance = new GreedyBabyController();
      offProgress = instance.on('loadProgress', (pct) => {
        setLoadProgress(pct);
        if (pct >= 100) {
          window.setTimeout(() => {
            if (!destroyed) setSplash(false);
          }, 450);
        }
      });
      setController(instance);
      await instance.start();

      // Wait for HUD wheel host to mount
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      if (destroyed || !hostRef.current || !instance) return;

      game = createGreedyBabyGame({
        parent: hostRef.current,
        controller: instance,
      });
    };

    void boot();

    return () => {
      destroyed = true;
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
      {!loading && <GreedySky />}
      <GameSplash
        visible={loading}
        name="Greedy Baby"
        src="/greedy-baby/splash.webp"
        background="#1a0a2e"
        progress={loadProgress}
      />
      <div ref={viewportRef} className="game-viewport-content">
        <div
          className={styles.root}
          style={{
            width: stageWidth,
            height: stageHeight,
            transform: `scale(${scale})`,
          }}
        >
          <GreedyBabyHud
            controller={controller}
            canvasHostRef={hostRef}
          />
        </div>
      </div>
    </div>
  );
}
