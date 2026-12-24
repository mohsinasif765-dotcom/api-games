'use client';

import { useEffect, useState, type ReactNode } from 'react';
import styles from './neon.module.css';
import {
  FREE_SPINS,
  FULL_WILD_ART,
  MAX_WIN_MULT,
  RTP,
  SLUG,
  SYMBOLS,
  SYMBOL_ART,
  VERSION,
  fmt,
  perWay,
} from './config';
import { sfx } from './sfx';
import {
  fetchGameHistory,
  fetchPeriodStats,
  fetchRevenueBoard,
  type GameHistoryRow,
  type RevenueRankRow,
} from '@/lib/game-api-client';

function Overlay({ onClose, children }: { onClose: () => void; children: ReactNode }) {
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
      {children}
    </div>
  );
}

/** One of the pack's dialogs with its title (art, or our text) and the round close button. */
function Dialog({
  art,
  title,
  label,
  onClose,
  children,
}: {
  art: string;
  title: 'rules' | 'record' | string;
  label: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const titleClass =
    title === 'rules' ? styles.dlgTitleRules : title === 'record' ? styles.dlgTitleRecord : styles.dlgTitleText;
  return (
    <Overlay onClose={onClose}>
      <div className={`${styles.dialog} ${art}`} role="dialog" aria-label={label}>
        <span className={`${styles.dlgTitle} ${titleClass}`} role="heading" aria-level={2} aria-label={label}>
          {title === 'rules' || title === 'record' ? null : title}
        </span>
        <button
          type="button"
          className={styles.dlgClose}
          aria-label="Close"
          onClick={() => {
            sfx.click();
            onClose();
          }}
        />
        {children}
      </div>
    </Overlay>
  );
}

// ─── rules: pay table and rules tabs ─────────────────────────

export function RulesPopup({ bet, onClose }: { bet: number; onClose: () => void }) {
  const [tab, setTab] = useState<'pay' | 'rules'>('pay');
  const go = (t: 'pay' | 'rules') => {
    sfx.click();
    setTab(t);
  };
  return (
    <Dialog art={tab === 'pay' ? styles.dlgPay : styles.dlgRules} title="rules" label="Game rules" onClose={onClose}>
      {tab === 'pay' ? (
        <div className={styles.dlgBody}>
          <p className={styles.payIntro}>Pay for one way at your bet of {fmt(bet)}</p>
          <div className={styles.payGrid}>
            {SYMBOLS.map((s) => (
              <div key={s.code} className={styles.payCard}>
                <i style={{ backgroundImage: `url(${SYMBOL_ART[s.code]})` }} role="img" aria-label={s.name} />
                <dl>
                  {[2, 1, 0].map((n) => (
                    <div key={n} style={{ display: 'contents' }}>
                      <dt>×{n + 3}</dt>
                      <dd>{fmt(perWay(bet, s.pays[n]))}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            ))}
          </div>
          <div className={`${styles.special} ${styles.specialTall}`}>
            <i style={{ backgroundImage: `url(${FULL_WILD_ART})` }} role="img" aria-label="Full wild" />
            <p>
              <b>Full wild</b>
              Appears only in free spins, covering all of reel 3, and stands in for every symbol.
            </p>
          </div>
          <div className={styles.special}>
            <i style={{ backgroundImage: `url(${SYMBOL_ART.W})` }} role="img" aria-label="Wild" />
            <p>
              <b>Wild</b>
              Lands on reels 2, 3, 4 and 5 and stands in for every symbol except Rave On.
            </p>
          </div>
          <div className={styles.special}>
            <i style={{ backgroundImage: `url(${SYMBOL_ART.X})` }} role="img" aria-label="Rave On scatter" />
            <p>
              <b>Rave On</b>
              Lands on reels 1, 3 and 5. Three of them award {FREE_SPINS} free spins.
            </p>
          </div>
          <div className={styles.special}>
            <i style={{ backgroundImage: `url(${SYMBOL_ART.M})` }} role="img" aria-label="Mystery note" />
            <p>
              <b>Mystery note</b>
              Lands on reels 1, 2, 4 and 5. All notes on the reels turn into the same symbol.
            </p>
          </div>
        </div>
      ) : (
        <div className={`${styles.dlgBody} ${styles.dlgBodyRules}`}>
          <section className={styles.ruleBox}>
            <h3>Game rules</h3>
            <p>
              Neon Rave is a 5-reel, 3-row slot with 243 ways to win. A win is one symbol on 3, 4 or 5 adjacent reels,
              starting from the leftmost reel, in any row. Its ways are the symbol&apos;s count on each of those reels
              multiplied together, and each way pays the pay table value. Wins of different symbols add up.
            </p>
          </section>
          <section className={styles.ruleBox}>
            <h3>Mystery music note</h3>
            <p>
              Mystery notes can land on reels 1, 2, 4 and 5. When they do, every note on the reels turns into the same
              randomly chosen symbol before the spin is paid.
            </p>
          </section>
          <section className={styles.ruleBox}>
            <h3>Free spins</h3>
            {/* One string: the toolchain drops the space after {expr} when the text wraps onto a new line. */}
            <p>{`Three Rave On scatters, on reels 1, 3 and 5, award ${FREE_SPINS} free spins at the same bet. Free spins can't be won again during free spins.`}</p>
          </section>
          <section className={styles.ruleBox}>
            <h3>Full wild rave</h3>
            <p>
              During free spins reel 3 becomes one full wild that counts on all three rows. When the free spins end, the
              full wild goes away.
            </p>
          </section>
          <section className={styles.ruleBox}>
            <h3>More</h3>
            <p>
              One spin&apos;s total win, free spins included, is capped at {MAX_WIN_MULT}× the bet. RTP {RTP}%. A
              malfunction voids all pays and plays.
            </p>
          </section>
          <small className={styles.version}>{VERSION}</small>
        </div>
      )}
      <button
        type="button"
        className={`${styles.tab} ${styles.tabPay}`}
        aria-label="Pay table"
        aria-pressed={tab === 'pay'}
        onClick={() => go('pay')}
      />
      <button
        type="button"
        className={`${styles.tab} ${styles.tabRules}`}
        aria-label="Rules"
        aria-pressed={tab === 'rules'}
        onClick={() => go('rules')}
      />
    </Dialog>
  );
}

// ─── record ──────────────────────────────────────────────────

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
    <Dialog art={styles.dlgRecord} title="record" label="Record" onClose={onClose}>
      <span className={`${styles.recValue} ${styles.recToday}`} aria-label="Today's win">
        {totals.day == null ? '-' : fmt(totals.day)}
      </span>
      <span className={`${styles.recValue} ${styles.recMonth}`} aria-label="This month's win">
        {totals.month == null ? '-' : fmt(totals.month)}
      </span>
      <div className={styles.recList}>
        {rows === null && <div className={styles.recNote}>Loading…</div>}
        {rows === 'error' && <div className={styles.recNote}>Could not load your records</div>}
        {Array.isArray(rows) && rows.length === 0 && <i className={styles.recEmpty} role="img" aria-label="No record yet" />}
        {Array.isArray(rows) &&
          rows.map((r, i) => {
            const stake = r.bets.reduce((s, b) => s + b.amount, 0);
            const freeGame = (r.winnerId ?? '').includes('#');
            return (
              <div key={r.roundId} className={styles.recRow}>
                <span>{i + 1}</span>
                <span>{fmt(stake)}</span>
                <span className={r.resultAmount > 0 ? styles.recWin : undefined}>
                  {fmt(r.resultAmount)}
                  {freeGame && <em>FREE SPINS</em>}
                </span>
                <span className={styles.recTime}>{timeOf(r.playedAt)}</span>
                <span className={styles.recSn}>{r.roundId.slice(0, 8).toUpperCase()}</span>
              </div>
            );
          })}
      </div>
    </Dialog>
  );
}

// ─── ranking ─────────────────────────────────────────────────

type Board = { rows: RevenueRankRow[]; me: { rank: number | null; revenue: number } | null };

export function RankingPopup({
  onClose,
  me,
}: {
  onClose: () => void;
  me: { name: string | null; avatar: string | null };
}) {
  const [period, setPeriod] = useState<'day' | 'week'>('day');
  const [data, setData] = useState<Record<string, Board | 'error'>>({});

  useEffect(() => {
    let alive = true;
    void fetchRevenueBoard(SLUG, period, 10).then((res) => {
      if (!alive) return;
      setData((d) => ({ ...d, [period]: res.ok ? { rows: res.data.rows, me: res.data.me ?? null } : 'error' }));
    });
    return () => {
      alive = false;
    };
  }, [period]);

  const board = data[period];
  return (
    <Dialog art={styles.dlgPlain} title="RANKING" label="Ranking" onClose={onClose}>
      <div className={`${styles.dlgBody} ${styles.dlgBodyPlain}`}>
        <div className={styles.tabs}>
          {(['day', 'week'] as const).map((p) => (
            <button
              key={p}
              type="button"
              className={`${styles.tabBtn} ${period === p ? styles.tabBtnOn : ''}`}
              onClick={() => {
                sfx.click();
                setPeriod(p);
              }}
              aria-pressed={period === p}
            >
              {p === 'day' ? 'Today' : 'This week'}
            </button>
          ))}
        </div>
        {board === undefined && <div className={styles.rkNote}>Loading…</div>}
        {board === 'error' && <div className={styles.rkNote}>Could not load the ranking</div>}
        {board && board !== 'error' && board.rows.length === 0 && (
          <div className={styles.rkNote}>No winners yet — be the first!</div>
        )}
        {board &&
          board !== 'error' &&
          board.rows.map((r) => (
            <div key={r.playerId} className={styles.rkRow}>
              <span className={`${styles.rkRank} ${r.rank <= 3 ? styles[`rk${r.rank}`] : ''}`}>{r.rank}</span>
              <span
                className={styles.rkAvatar}
                style={r.avatarUrl ? { backgroundImage: `url(${JSON.stringify(r.avatarUrl)})` } : undefined}
              />
              <span className={styles.rkName}>{r.username}</span>
              <span className={styles.rkAmount}>{fmt(r.revenue)}</span>
            </div>
          ))}
        <div className={`${styles.rkRow} ${styles.rkMine}`}>
          <span className={styles.rkRank}>{board && board !== 'error' && board.me?.rank ? board.me.rank : '-'}</span>
          <span
            className={styles.rkAvatar}
            style={me.avatar ? { backgroundImage: `url(${JSON.stringify(me.avatar)})` } : undefined}
          />
          <span className={styles.rkName}>{me.name || 'You'}</span>
          <span className={styles.rkAmount}>{board && board !== 'error' ? fmt(board.me?.revenue ?? 0) : '0'}</span>
        </div>
        <small className={styles.version}>Ranked by coins won in Neon Rave · resets 00:00 UTC</small>
      </div>
    </Dialog>
  );
}
