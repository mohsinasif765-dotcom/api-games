'use client';

import { useEffect, useRef, useState } from 'react';
import { GameSplash } from '@/components/GameSplash';
import { RulesPopup } from './RulesPopup';

const SPLASH_SRC = '/loard-of-olympus/lite/splash.webp?v=1';

/**
 * Lord of Olympus — 6×5 "9+ anywhere" slot. Spins are drawn and paid by the
 * gateway (POST /games/lord_of_olympus/spin); this page only renders them.
 */
export default function LordOfOlympusPage() {
  const hostRef = useRef<HTMLDivElement>(null);
  const [splash, setSplash] = useState(true);
  const [progress, setProgress] = useState(0);
  const [showRules, setShowRules] = useState(false);

  useEffect(() => {
    let destroyed = false;
    let closed = false;
    let game: import('phaser').Game | null = null;
    let controller: { destroy: () => void } | null = null;
    let unsubRules: (() => void) | null = null;
    let sessionDone = false;
    let artDone = false;

    const bump = (pct: number) => {
      if (!destroyed) setProgress((p) => Math.max(p, Math.min(100, pct)));
    };
    const closeSplash = () => {
      if (destroyed || closed) return;
      closed = true;
      bump(100);
      window.setTimeout(() => {
        if (!destroyed) setSplash(false);
      }, 250);
    };
    const maybeClose = () => {
      if (sessionDone && artDone) closeSplash();
    };
    // Never trap the player on the splash (slow wallet / network).
    const failsafe = window.setTimeout(closeSplash, 9000);

    const boot = async () => {
      bump(6);
      const [{ createLordOfOlympusGame }, { LordOfOlympusController }] =
        await Promise.all([
          import('@/lib/lord-of-olympus-phaser/createGame'),
          import('@/lib/lord-of-olympus-phaser/LordOfOlympusController'),
        ]);
      if (destroyed || !hostRef.current) return;
      bump(20);

      const ctrl = new LordOfOlympusController();
      controller = ctrl;
      unsubRules = ctrl.on('rules', () => {
        if (!destroyed) setShowRules(true);
      });

      game = createLordOfOlympusGame({
        parent: hostRef.current,
        controller: ctrl,
        // Phaser art: 20 → 90 %.
        onLoadProgress: (pct) => bump(20 + Math.round(pct * 0.7)),
        onGameReady: () => {
          artDone = true;
          maybeClose();
        },
      });

      try {
        await ctrl.start();
      } catch (err) {
        console.error('[lord-of-olympus] start failed', err);
      }
      sessionDone = true;
      maybeClose();
    };

    void boot().catch((err) => {
      console.error('[lord-of-olympus] boot failed', err);
      closeSplash();
    });

    return () => {
      destroyed = true;
      unsubRules?.();
      window.clearTimeout(failsafe);
      game?.destroy(true);
      game = null;
      controller?.destroy();
      controller = null;
    };
  }, []);

  return (
    <div className="fixed inset-0 h-[100dvh] w-full overflow-hidden bg-[#1a0a2e]">
      <div
        ref={hostRef}
        className="absolute inset-0 h-full w-full overflow-hidden [&_canvas]:[image-rendering:auto]"
        style={{ touchAction: 'none' }}
      />
      {showRules && <RulesPopup onClose={() => setShowRules(false)} />}
      <GameSplash
        visible={splash}
        name="Lord of Olympus"
        src={SPLASH_SRC}
        background="#1a0a2e"
        progress={progress}
      />
    </div>
  );
}
