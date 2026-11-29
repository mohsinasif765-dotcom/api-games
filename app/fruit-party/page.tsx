'use client';

import { useEffect, useRef, useState } from 'react';
import { GameSplash } from '@/components/GameSplash';

const SPLASH_SRC = '/fruit-party/splash.jpg';

/**
 * Thin Next.js shell: full-viewport Phaser mount.
 * Ported from SK Live fruit-party-phaser.
 *
 * - The arcade-room background is painted here, full screen (cover), and the
 *   Phaser canvas is transparent: the cabinet keeps its aspect (FIT) and any
 *   phone shape shows more room around it instead of flat letterbox bars.
 * - The shared GameSplash shows instantly; Phaser's loader drives its bar
 *   (game.events 'load-progress' / 'load-complete').
 * - Phaser and the API session (/boot) start in parallel; a slow or failed
 *   session never keeps the splash up (MainScene refreshes on `ready`).
 */
export default function FruitPartyPage() {
  const hostRef = useRef<HTMLDivElement>(null);
  const [progress, setProgress] = useState(4);
  const [splash, setSplash] = useState(true);

  useEffect(() => {
    let destroyed = false;
    let game: import('phaser').Game | null = null;
    let controller: { destroy: () => void } | null = null;
    let assetsDone = false;
    let sessionDone = false;

    const bump = (pct: number) => {
      if (!destroyed) setProgress((prev) => Math.max(prev, Math.min(100, Math.round(pct))));
    };
    const maybeClose = () => {
      if (destroyed || !assetsDone || !sessionDone) return;
      bump(100);
      window.setTimeout(() => !destroyed && setSplash(false), 200);
    };
    // Never trap the player behind the splash.
    const failsafe = window.setTimeout(() => {
      assetsDone = sessionDone = true;
      maybeClose();
    }, 9000);

    const boot = async () => {
      const [{ createFruitPartyGame }, { FruitPartyController }] =
        await Promise.all([
          import('@/lib/fruit-party-phaser/createGame'),
          import('@/lib/fruit-party-phaser/FruitPartyController'),
        ]);
      if (destroyed || !hostRef.current) return;
      bump(12);

      const ctrl = new FruitPartyController();
      controller = ctrl;

      void ctrl
        .start()
        .then(() => {
          if (destroyed) return;
          void import('@/lib/flutter-bridge').then(({ notifyReady }) =>
            notifyReady({ game: 'fruit-party' }),
          );
        })
        .catch((e) => {
          console.error('[fruit-party] session boot failed', e);
          ctrl.toast('Connection problem — retrying…');
        })
        .finally(() => {
          sessionDone = true;
          maybeClose();
        });

      game = createFruitPartyGame({
        parent: hostRef.current,
        controller: ctrl,
      });
      game.events.on('load-progress', (v: number) => bump(12 + v * 84));
      game.events.once('load-complete', () => {
        assetsDone = true;
        bump(96);
        maybeClose();
      });
    };

    void boot().catch((e) => {
      console.error('[fruit-party] boot failed', e);
      assetsDone = sessionDone = true;
      maybeClose();
    });

    return () => {
      destroyed = true;
      window.clearTimeout(failsafe);
      game?.destroy(true);
      game = null;
      controller?.destroy();
      controller = null;
    };
  }, []);

  return (
    <div
      className="fixed inset-0 h-[100dvh] w-full overflow-hidden"
      style={{
        background: "#0d0518 url('/fruit-party/bg-room.webp') center / cover no-repeat",
        touchAction: 'none',
      }}
    >
      <div ref={hostRef} className="absolute inset-0" />
      <GameSplash
        visible={splash}
        name="Fruit Party"
        src={SPLASH_SRC}
        background="#1a0530"
        progress={progress}
      />
    </div>
  );
}
