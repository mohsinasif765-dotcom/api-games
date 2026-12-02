'use client';

import { useEffect, useRef, useState } from 'react';
import { applyWebViewAccessToken } from '@/lib/webview-auth';
import { RulesPopup } from './RulesPopup';

/**
 * Lord of Olympus — 6×5 cluster slot (9+ same symbol).
 */
export default function LordOfOlympusPage() {
  const hostRef = useRef<HTMLDivElement>(null);
  const [showSplash, setShowSplash] = useState(true);
  const [showRules, setShowRules] = useState(false);

  useEffect(() => {
    let destroyed = false;
    let game: import('phaser').Game | null = null;
    let controller: { destroy: () => void } | null = null;
    let unsubRules: (() => void) | null = null;
    const openedAt = Date.now();
    const hideSplash = () => {
      const wait = Math.max(0, 2500 - (Date.now() - openedAt));
      window.setTimeout(() => {
        if (!destroyed) setShowSplash(false);
      }, wait);
    };
    const failsafe = window.setTimeout(hideSplash, 6000);

    const boot = async () => {
      const params = new URLSearchParams(window.location.search);
      const token = params.get('token');
      await applyWebViewAccessToken(token);

      if (destroyed || !hostRef.current) return;

      const [{ createLordOfOlympusGame }, { LordOfOlympusController }] =
        await Promise.all([
          import('@/lib/lord-of-olympus-phaser/createGame'),
          import('@/lib/lord-of-olympus-phaser/LordOfOlympusController'),
        ]);

      if (destroyed || !hostRef.current) return;

      const ctrl = new LordOfOlympusController();
      controller = ctrl;
      unsubRules = ctrl.on('rules', () => {
        if (!destroyed) setShowRules(true);
      });
      const started = ctrl.start().catch((err) => {
        console.error('[lord-of-olympus] start failed', err);
      });

      if (destroyed || !hostRef.current) {
        ctrl.destroy();
        return;
      }

      game = createLordOfOlympusGame({
        parent: hostRef.current,
        controller: ctrl,
        onGameReady: () => {
          if (!destroyed) hideSplash();
        },
      });
      await started;
    };

    void boot();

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
      {showSplash && (
        <div className="fixed inset-0 z-[200] bg-[#1a0a2e]">
          <img
            src="/loard-of-olympus/splach-screen.jpeg"
            alt="Lord of Olympus"
            className="h-full w-full object-contain object-center"
            draggable={false}
          />
        </div>
      )}
    </div>
  );
}
