'use client';

const A = '/loard-of-olympus';

type PayRow = { qty: string; mult: string };
type SymbolPay = { name: string; src?: string; rows: PayRow[] };

const SCATTER: PayRow[] = [
  { qty: '6 or more', mult: 'x100' },
  { qty: '5', mult: 'x5' },
  { qty: '4', mult: 'x3' },
];

const GRID: SymbolPay[] = [
  {
    name: 'Crown',
    src: `${A}/crown.webp`,
    rows: [
      { qty: '12–30', mult: 'x50' },
      { qty: '10–11', mult: 'x25' },
      { qty: '8–9', mult: 'x10' },
    ],
  },
  {
    name: 'Hourglass',
    src: `${A}/hourglass.webp`,
    rows: [
      { qty: '12–30', mult: 'x25' },
      { qty: '10–11', mult: 'x10' },
      { qty: '8–9', mult: 'x2.5' },
    ],
  },
  {
    name: 'Ring',
    src: `${A}/ring.webp`,
    rows: [
      { qty: '12–30', mult: 'x15' },
      { qty: '10–11', mult: 'x5' },
      { qty: '8–9', mult: 'x2' },
    ],
  },
  {
    name: 'Golden Goblet',
    src: `${A}/cup.webp`,
    rows: [{ qty: '12–30', mult: 'x12' }],
  },
  {
    name: 'Red Gem',
    src: `${A}/gem5.webp`,
    rows: [{ qty: '12–30', mult: 'x10' }],
  },
  {
    name: 'Purple Gem',
    rows: [{ qty: '12–30', mult: 'x9' }],
  },
];

const MULTIPLIERS =
  '2x, 3x, 4x, 5x, 6x, 8x, 10x, 12x, 15x, 20x, 25x, 50x, 100x, 250x and 500x';

function PayLine({ qty, mult }: PayRow) {
  return (
    <p className="text-[13px] leading-tight text-white">
      {qty} <span className="font-black text-[#ffe14a]">{mult}</span>
    </p>
  );
}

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
        <img
          src={`${A}/rouls%20popup.png?v=2`}
          alt=""
          className="pointer-events-none absolute inset-0 h-full w-full object-fill"
          draggable={false}
        />
        <div
          className="absolute flex flex-col"
          style={{ top: '12%', right: '9%', bottom: '6%', left: '9%' }}
        >
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1">
            <SectionTitle>Symbol Paytable</SectionTitle>
            <p className="mt-1 text-base font-black text-white">Scatter</p>
            {SCATTER.map((row) => (
              <PayLine key={row.qty} {...row} />
            ))}
            <p className="mt-1 text-[13px] leading-snug text-white">
              SCATTER symbols appear on all reels and pay in any position.
            </p>

            <div className="mt-3 grid grid-cols-3 gap-x-1 gap-y-3">
              {GRID.map((sym) => (
                <div key={sym.name} className="min-w-0 text-center">
                  {sym.src ? (
                    <img
                      src={sym.src}
                      alt=""
                      className="mx-auto h-14 w-14 object-contain"
                      draggable={false}
                    />
                  ) : null}
                  <p className="text-[13px] font-black leading-tight text-white">
                    {sym.name}
                  </p>
                  {sym.rows.map((row) => (
                    <PayLine key={row.qty} {...row} />
                  ))}
                </div>
              ))}
            </div>

            <SectionTitle>Tumble Feature</SectionTitle>
            <p className="mt-1 text-[13px] leading-snug text-white">
              After every spin, all winning symbols disappear according to the
              paytable. The remaining symbols fall to the bottom of the screen,
              and the empty positions are filled with new symbols falling from
              above. Tumbling continues until no more winning combinations
              appear. When no more wins occur, the total winnings are awarded
              to the player.
            </p>

            <SectionTitle>Multiplier Symbols</SectionTitle>
            <p className="mt-1 text-[13px] leading-snug text-white">
              Multiplier Symbols may appear randomly on any reel during both
              the base game and Free Spins.
            </p>
            <p className="mt-1 text-[13px] font-black leading-snug text-[#ffe14a]">
              {MULTIPLIERS}
            </p>
            <p className="mt-1 text-[13px] leading-snug text-white">
              At the end of a winning spin, the values of all Multiplier
              Symbols on the screen are added together, and the total win is
              multiplied by the final value. During Free Spins, multiplier
              values from winning spins are added to the Total Multiplier,
              which is carried throughout the Free Spins round.
            </p>

            <SectionTitle>Free Spins Rules</SectionTitle>
            <ul className="mt-1 list-disc space-y-1 pl-4 text-[13px] leading-snug text-white">
              <li>
                Four or more SCATTER symbols appearing anywhere on the screen
                award 15 Free Spins.
              </li>
              <li>
                During Free Spins, multiplier symbols associated with winning
                spins are added to the Total Multiplier.
              </li>
              <li>
                When a new multiplier appears on a winning spin, the Total
                Multiplier is used to multiply the win.
              </li>
              <li>
                Three or more SCATTER symbols during Free Spins award five
                additional Free Spins.
              </li>
            </ul>

            <SectionTitle>Ante Bet</SectionTitle>
            <p className="mt-1 text-[13px] leading-snug text-white">
              The player can select a bet multiplier. The game behaves
              differently depending on the selected multiplier.
            </p>

            <SectionTitle>Buy Free Spins</SectionTitle>
            <p className="mt-1 text-[13px] leading-snug text-white">
              Buy Free Spins costs{' '}
              <span className="font-black text-[#ffe14a]">100x</span> Total
              Bet. When this mode is active, the Increase Free Spin Chance mode
              is disabled.
            </p>

            <SectionTitle>Game Rules</SectionTitle>
            <ol className="mt-1 list-decimal space-y-1 pl-4 text-[13px] leading-snug text-white">
              <li>Symbols pay in any position on the screen.</li>
              <li>All wins are multiplied by the base bet.</li>
              <li>
                Under Ante Bet, the total bet increases, but winning amounts
                are calculated based on the base bet. Buy Free Spins payouts
                are also based on the base bet.
              </li>
              <li>All wins from different symbols are added to the total win.</li>
              <li>Free Spins winnings are awarded after the round ends.</li>
              <li>
                The total win shown in the Free Spins records represents
                cumulative winnings throughout the entire round.
              </li>
              <li>
                The platform reserves the right of final interpretation for
                this game.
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
