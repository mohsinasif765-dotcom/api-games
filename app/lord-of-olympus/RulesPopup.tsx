'use client';

import {
  LITE,
  MAX_WIN_X,
  RTP_PERCENT,
  SYMBOLS,
  TIER_RANGES,
} from '@/lib/lord-of-olympus-phaser/config';

/**
 * Rules shown to players. Built from the same paytable the gateway pays
 * (lib/lord-of-olympus-phaser/config.ts ↔ api-games-gateway src/lib/slot.ts),
 * so the numbers here can't drift from real payouts.
 */
const fmtX = (v: number) => `x${Math.round(v * 100) / 100}`;

/** Highest-paying first, like a paytable. */
const PAYTABLE = [...SYMBOLS].reverse();

function SectionTitle({ children }: { children: string }) {
  return (
    <h3 className="mt-3 text-base font-black tracking-wide text-white">
      {children}
    </h3>
  );
}

export function RulesPopup({ onClose }: { onClose: () => void }) {
  return (
    <div className="absolute inset-0 z-[260] flex items-center justify-center bg-black/45">
      <div
        className="relative max-w-[72vw]"
        style={{
          aspectRatio: '1057 / 1408',
          width: 'min(72vw, calc(64dvh * 1057 / 1408))',
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={`${LITE}/rules-frame.webp?v=1`}
          alt=""
          className="pointer-events-none absolute inset-0 h-full w-full object-fill"
          draggable={false}
        />
        <div
          className="absolute flex flex-col"
          style={{ top: '12%', right: '9%', bottom: '6%', left: '9%' }}
        >
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1">
            <SectionTitle>How to Win</SectionTitle>
            <p className="mt-1 text-[13px] leading-snug text-white">
              Each spin fills the 6×5 screen. When 9 or more of the same symbol
              land anywhere on the screen, that symbol pays — they don&apos;t
              need to touch or line up. Several symbols can pay on the same
              spin; their wins are added together.
            </p>

            <SectionTitle>Paytable (× bet)</SectionTitle>
            <div className="mt-1 grid grid-cols-[2.6rem_repeat(4,minmax(0,1fr))] items-center gap-x-1 gap-y-1 text-center text-[12px] text-white">
              <span />
              {TIER_RANGES.map((t) => (
                <span key={t.label} className="font-black text-white/80">
                  {t.label}
                </span>
              ))}
              {PAYTABLE.map((sym) => (
                <div key={sym.id} className="contents">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={sym.image}
                    alt=""
                    className="mx-auto h-9 w-9 object-contain"
                    draggable={false}
                  />
                  {TIER_RANGES.map((t) => (
                    <span key={t.label} className="font-black text-[#ffe14a]">
                      {fmtX(sym.payout * t.tier)}
                    </span>
                  ))}
                </div>
              ))}
            </div>

            <SectionTitle>Game Rules</SectionTitle>
            <ol className="mt-1 list-decimal space-y-1 pl-4 text-[13px] leading-snug text-white">
              <li>Choose your bet with − and +, then press SPIN.</li>
              <li>Wins are the bet × the paytable value for that symbol count.</li>
              <li>The biggest possible win on one spin is {MAX_WIN_X}× the bet.</li>
              <li>
                Every result is decided by the game server; the animation only
                shows it.
              </li>
              <li>
                Theoretical return to player: {RTP_PERCENT}% over a very large
                number of spins. Single sessions can be higher or lower.
              </li>
              <li>The x1 button switches fast spin on and off.</li>
              <li>Buy Free Spins and Double Chance are not available yet.</li>
              <li>
                A malfunction voids all pays and plays. The platform reserves the
                right of final interpretation for this game.
              </li>
            </ol>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="mt-2 w-full shrink-0 rounded-full bg-[#1f9d32] py-2.5 text-center text-sm font-black tracking-wide text-white shadow-[0_3px_0_#0d5c1c]"
          >
            BACK TO GAME
          </button>
        </div>
      </div>
    </div>
  );
}
