'use client';

import { useEffect, useRef } from 'react';

/**
 * Thin Next.js shell: full-viewport Phaser mount.
 * Ported from SK Live fruit-party-phaser.
 *
 * Phaser (whose BootScene draws the splash + loading bar) and the API session
 * (/boot) start in parallel: the player sees the loader immediately instead of
 * a blank screen while auth runs, and a slow/failed session never blocks the
 * game from appearing (MainScene refreshes its HUD on the controller's `ready`).
 */
export default function FruitPartyPage() {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let destroyed = false;
    let game: import('phaser').Game | null = null;
    let controller: { destroy: () => void } | null = null;

    const boot = async () => {
      const [{ createFruitPartyGame }, { FruitPartyController }] =
        await Promise.all([
          import('@/lib/fruit-party-phaser/createGame'),
          import('@/lib/fruit-party-phaser/FruitPartyController'),
        ]);
      if (destroyed || !hostRef.current) return;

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
        });

      game = createFruitPartyGame({
        parent: hostRef.current,
        controller: ctrl,
      });
    };

    void boot().catch((e) => console.error('[fruit-party] boot failed', e));

    return () => {
      destroyed = true;
      game?.destroy(true);
      game = null;
      controller?.destroy();
      controller = null;
    };
  }, []);

  return (
    <div
      ref={hostRef}
      className="fixed inset-0 h-[100dvh] w-full overflow-hidden bg-[#0d0518]"
      style={{ touchAction: 'none' }}
    />
  );
}
