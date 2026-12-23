'use client';

import { useEffect, useState, type ReactNode } from 'react';
import styles from './jester.module.css';
import { CARD_ART, COMBO, FREE, FREE_COMBO, MAX_WIN_MULT, RTP, SCALE, SLUG, SYMBOLS, fmt, short } from './config';
import { sfx } from './sfx';
import {
  fetchGameHistory,
  fetchPeriodStats,
  fetchRevenueBoard,
  type GameHistoryRow,
  type RevenueRankRow,
} from '@/lib/game-api-client';

/**
 * Popups on the pack's blank frames (780×870, title and close drawn in);
 * everything inside is placed in that frame's units (--p).
 */
function Panel({
  frame,
  label,
  onClose,
  children,
}: {
  frame: 'ranking' | 'record' | 'rules';
  label: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div
      className={styles.overlay}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`${styles.panel} ${styles[`panel_${frame}`]}`} role="dialog" aria-label={label}>
        {children}
        <button
          type="button"
          className={styles.pClose}
          aria-label="Close"
          onClick={() => {
            sfx.click();
            onClose();
          }}
        />
      </div>
    </div>
  );
}

/** Full literal paths so the warm-up list finds them. */
const TAB_ART = {
  day: { on: '/jester-cascade/tab-day-on.webp', off: '/jester-cascade/tab-day-off.webp' },
  week: { on: '/jester-cascade/tab-week-on.webp', off: '/jester-cascade/tab-week-off.webp' },
};
const PAY_ART: Record<string, string> = {
  a: '/jester-cascade/pay-a.webp',
  k: '/jester-cascade/pay-k.webp',
  q: '/jester-cascade/pay-q.webp',
  j: '/jester-cascade/pay-j.webp',
  s: '/jester-cascade/pay-s.webp',
  h: '/jester-cascade/pay-h.webp',
  d: '/jester-cascade/pay-d.webp',
  c: '/jester-cascade/pay-c.webp',
};

const avatarStyle = (url: string | null | undefined) =>
  url ? { backgroundImage: `url(${JSON.stringify(url)})` } : undefined;

// ─── ranking ────────────────────────────────────────────────

type Board = { rows: RevenueRankRow[]; me: { rank: number | null; revenue: number } | null };
const RANK_ICON = [
  '/jester-cascade/rank-1.webp',
  '/jester-cascade/rank-2.webp',
  '/jester-cascade/rank-3.webp',
  '/jester-cascade/rank-4.webp',
  '/jester-cascade/rank-5.webp',
  '/jester-cascade/rank-6.webp',
  '/jester-cascade/rank-7.webp',
  '/jester-cascade/rank-8.webp',
];

export function RankingPopup({
  onClose,
  me,
}: {
  onClose: () => void;
  me: { id: string | null; name: string | null; avatar: string | null };
}) {
  const [period, setPeriod] = useState<'day' | 'week'>('day');
  const [data, setData] = useState<Record<string, Board | 'error'>>({});

  useEffect(() => {
    let alive = true;
    void fetchRevenueBoard(SLUG, period, 8).then((res) => {
      if (!alive) return;
      setData((d) => ({ ...d, [period]: res.ok ? { rows: res.data.rows, me: res.data.me ?? null } : 'error' }));
    });
    return () => {
      alive = false;
    };
  }, [period]);

  const board = data[period];
  const rows = board && board !== 'error' ? board.rows : [];
  const mine = board && board !== 'error' ? board.me : null;
  return (
    <Panel frame="ranking" label="Ranking" onClose={onClose}>
      <div className={styles.rkHead}>
        <span>Ranking</span>
        <span>Player</span>
        <span>Reward</span>
      </div>
      {RANK_ICON.map((icon, i) => {
        const r = rows[i];
        return (
          <div key={i} className={styles.rkRow} style={{ ['--i' as string]: i }}>
            <i className={i < 3 ? styles.rkCrown : styles.rkNum} style={{ backgroundImage: `url(${icon})` }} />
            <span className={styles.rkAvatar} style={r ? avatarStyle(r.avatarUrl) : { backgroundImage: 'none' }} />
            <span className={styles.rkName}>{r?.username ?? ''}</span>
            <span className={styles.rkReward}>{r ? short(r.revenue) : ''}</span>
          </div>
        );
      })}
      {board === undefined && <div className={styles.rkNote}>Loading…</div>}
      {board === 'error' && <div className={styles.rkNote}>Could not load the ranking</div>}
      {board && board !== 'error' && rows.length === 0 && <div className={styles.rkNote}>No winners yet — be the first!</div>}
      <div className={styles.rkMine}>
        {mine?.rank ? (
          <i className={styles.rkMineRank}>{mine.rank}</i>
        ) : (
          <i className={styles.rkUnranked} aria-label="Not ranked" />
        )}
        <span className={styles.rkAvatar} style={avatarStyle(me.avatar)} />
        <span className={styles.rkName}>{me.name || 'You'}</span>
        <span className={styles.rkReward}>{short(mine?.revenue ?? 0)}</span>
      </div>
      {(['day', 'week'] as const).map((p) => (
        <button
          key={p}
          type="button"
          className={`${styles.rkTab} ${p === 'week' ? styles.rkTabWeek : ''}`}
          style={{ backgroundImage: `url(${TAB_ART[p][period === p ? 'on' : 'off']})` }}
          aria-label={p === 'day' ? 'Today' : 'This week'}
          aria-pressed={period === p}
          onClick={() => {
            sfx.click();
            setPeriod(p);
          }}
        />
      ))}
    </Panel>
  );
}

// ─── record ─────────────────────────────────────────────────

const timeOf = (iso: string) => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

export function RecordPopup({ onClose }: { onClose: () => void }) {
  const [rows, setRows] = useState<GameHistoryRow[] | 'error' | null>(null);
  const [totals, setTotals] = useState<{ day: number | null; month: number | null }>({ day: null, month: null });
  useEffect(() => {
    let alive = true;
    void fetchGameHistory(SLUG, 50).then((res) => {
      if (alive) setRows(res.ok ? res.data.rows : 'error');
    });
    void Promise.all([fetchPeriodStats(SLUG, 'day'), fetchPeriodStats(SLUG, 'month')]).then(([d, m]) => {
      if (alive) setTotals({ day: d.ok ? d.data.win : null, month: m.ok ? m.data.win : null });
    });
    return () => {
      alive = false;
    };
  }, []);
  return (
    <Panel frame="record" label="Record" onClose={onClose}>
      <div className={styles.rcHead}>
        <span>No.</span>
        <span>Bet</span>
        <span>Reward</span>
        <span>Time</span>
        <span>SN</span>
      </div>
      <div className={styles.rcList}>
        {rows === null && <div className={styles.rcNote}>Loading…</div>}
        {rows === 'error' && <div className={styles.rcNote}>Could not load your records</div>}
        {Array.isArray(rows) && rows.length === 0 && (
          <div className={styles.rcEmpty}>
            <i />
            <b>No Data</b>
          </div>
        )}
        {Array.isArray(rows) &&
          rows.map((r, i) => {
            const stake = r.bets.reduce((s, b) => s + b.amount, 0);
            const freeGame = (r.winnerId ?? '').includes('#');
            return (
              <div key={r.roundId} className={styles.rcRow}>
                <span>{i + 1}</span>
                <span>{fmt(stake)}</span>
                <span className={r.resultAmount > 0 ? styles.rcWin : undefined}>
                  {fmt(r.resultAmount)}
                  {freeGame && <em>FREE</em>}
                </span>
                <span className={styles.rcTime}>{timeOf(r.playedAt)}</span>
                <span className={styles.rcSn}>{r.roundId.slice(0, 8).toUpperCase()}</span>
              </div>
            );
          })}
      </div>
      <div className={`${styles.rcBox} ${styles.rcToday}`}>
        <b>{totals.day == null ? '-' : fmt(totals.day)}</b>
      </div>
      <div className={`${styles.rcBox} ${styles.rcMonth}`}>
        <b>{totals.month == null ? '-' : fmt(totals.month)}</b>
      </div>
    </Panel>
  );
}

// ─── rules ──────────────────────────────────────────────────

/** One way's pay at this bet, as the server counts it (before ways × combo). */
function perWay(bet: number, pay: number) {
  return (bet * SCALE * pay).toLocaleString('en-US', { maximumFractionDigits: 2 });
}

const PAGES = [
  { label: '/jester-cascade/label-paytable.webp', name: 'Pay Table' },
  { label: '/jester-cascade/label-golden.webp', name: 'Golden Card' },
  { label: '/jester-cascade/label-combo.webp', name: 'Combo Multiplier' },
  { label: '/jester-cascade/label-free.webp', name: 'Free Game' },
  { label: '/jester-cascade/label-rules.webp', name: 'Game Rules' },
];

function RulesPage({ page, bet }: { page: number; bet: number }) {
  if (page === 0) {
    return (
      <>
        <p className={styles.ruIntro}>Pay for one way at the current bet of {fmt(bet)}.</p>
        <div className={styles.ruPays}>
          {SYMBOLS.map((s) => (
            <div key={s.id} className={styles.ruPay} style={{ backgroundImage: `url(${PAY_ART[s.code]})` }}>
              <dl>
                {[0, 1, 2].map((i) => (
                  <dd key={i}>{perWay(bet, s.pays[i])}</dd>
                ))}
              </dl>
            </div>
          ))}
          <div className={styles.ruSpecial}>
            <i style={{ backgroundImage: `url(${CARD_ART.W})` }} />
            <span>WILD substitutes for every card except SCATTER.</span>
          </div>
          <div className={styles.ruSpecial}>
            <i style={{ backgroundImage: `url(${CARD_ART.X})` }} />
            <span>
              {FREE.trigger} or more SCATTER start the Free Game.
            </span>
          </div>
        </div>
      </>
    );
  }
  if (page === 1) {
    return (
      <>
        <i className={`${styles.ruPic} ${styles.ruGolden}`} />
        <ol>
          <li>Golden cards only appear on reels 2, 3 and 4.</li>
          <li>Any card can be golden: A, K, Q, J, Spade, Heart, Diamond or Club.</li>
          <li>A golden card pays the same as its normal card.</li>
          <li>A golden card that is part of a win turns into a WILD instead of leaving the reels.</li>
          <li>A WILD substitutes for every card except SCATTER, and leaves with the other cards of its next win.</li>
        </ol>
      </>
    );
  }
  if (page === 2) {
    return (
      <>
        <i className={`${styles.ruPic} ${styles.ruCombo}`} />
        <ol>
          <li>
            The Combo Multiplier has {COMBO.length} levels: {COMBO.map((m) => `x${m}`).join(', ')}.
          </li>
          <li>The first win of a spin pays at x{COMBO[0]}.</li>
          <li>
            Each new win after the cards drop moves up one level: x{COMBO[1]}, then x{COMBO[2]}, then x
            {COMBO[COMBO.length - 1]} for every win after that.
          </li>
          <li>The multiplier goes back to x{COMBO[0]} when the next spin starts.</li>
          <li>
            In the Free Game the levels are {FREE_COMBO.map((m) => `x${m}`).join(', ')}.
          </li>
        </ol>
      </>
    );
  }
  if (page === 3) {
    return (
      <>
        <i className={`${styles.ruPic} ${styles.ruFree}`} />
        <ol>
          <li>
            {FREE.trigger} or more SCATTER on the reels when a spin&apos;s cascades end start the Free Game with{' '}
            {FREE.spins} free spins.
          </li>
          <li>
            In the Free Game the Combo Multiplier has {FREE_COMBO.length} levels:{' '}
            {FREE_COMBO.map((m) => `x${m}`).join(', ')}.
          </li>
          <li>
            {FREE.retrigger} or more SCATTER in a free spin add {FREE.extra} more free spins, up to {FREE.maxSpins} free
            spins in one Free Game.
          </li>
          <li>Free spins play at the bet of the spin that started them and cost nothing.</li>
          <li>Each reel holds at most one SCATTER. A SCATTER never leaves the reels during cascades and is not part of a win.</li>
          <li>All other rules of the Free Game are the same as the normal game.</li>
        </ol>
      </>
    );
  }
  return (
    <>
      <ol>
        <li>Jester Cascade is a video slot with 5 reels, 4 rows and 1024 ways.</li>
        <li>Wins pay from the leftmost reel to the right on 3, 4 or 5 adjacent reels.</li>
        <li>
          Winning cards leave, the cards above fall down and new cards fill the gaps. The reels are checked again until
          there is no new win.
        </li>
        <li>
          Ways: the matching cards (WILD included) on each reel of the win, multiplied together. A win pays the pay table
          value × ways × Combo Multiplier.
        </li>
        <li>Wins of different cards in the same drop are added together.</li>
        <li>One spin, its Free Game included, pays at most {MAX_WIN_MULT}× the bet.</li>
        <li>Return to player (RTP): {RTP}%.</li>
        <li>Malfunction voids all pays and plays.</li>
      </ol>
      <i className={`${styles.ruPic} ${styles.ruWays}`} />
    </>
  );
}

export function RulesPopup({ onClose, bet }: { onClose: () => void; bet: number }) {
  const [page, setPage] = useState(0);
  const go = (p: number) => {
    if (p < 0 || p >= PAGES.length) return;
    sfx.click();
    setPage(p);
  };
  return (
    <Panel frame="rules" label="Rules" onClose={onClose}>
      <div className={styles.ruBox}>
        <i className={styles.ruLabel} style={{ backgroundImage: `url(${PAGES[page].label})` }} role="img" aria-label={PAGES[page].name} />
        <div key={page} className={styles.ruScroll}>
          <RulesPage page={page} bet={bet} />
        </div>
      </div>
      <button
        type="button"
        className={`${styles.ruArrow} ${styles.ruPrev}`}
        aria-label="Previous page"
        disabled={page === 0}
        onClick={() => go(page - 1)}
      />
      <div className={styles.ruDots}>
        {PAGES.map((p, i) => (
          <button
            key={p.name}
            type="button"
            className={i === page ? styles.ruDotOn : undefined}
            aria-label={p.name}
            aria-current={i === page}
            onClick={() => go(i)}
          />
        ))}
      </div>
      <button
        type="button"
        className={`${styles.ruArrow} ${styles.ruNext}`}
        aria-label="Next page"
        disabled={page === PAGES.length - 1}
        onClick={() => go(page + 1)}
      />
    </Panel>
  );
}
