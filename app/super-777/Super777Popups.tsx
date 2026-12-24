'use client';

import { useEffect, useState, type ReactNode } from 'react';
import styles from './super.module.css';
import { RTP, SLUG, VERSION, fmt } from './config';
import { sfx } from './sfx';
import {
  fetchGameHistory,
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

/** The pack's green dialog: header plate (art title or our text) and a round close button. */
function Panel({
  label,
  title,
  onClose,
  children,
}: {
  label: string;
  title: 'record' | 'rules' | string;
  onClose: () => void;
  children: ReactNode;
}) {
  const art = title === 'record' ? styles.titleRecord : title === 'rules' ? styles.titleRules : '';
  return (
    <Overlay onClose={onClose}>
      <div className={styles.panel} role="dialog" aria-label={label}>
        <span className={`${styles.panelHead} ${art}`} role="heading" aria-level={2} aria-label={label}>
          {art ? null : title}
        </span>
        <button
          type="button"
          className={styles.panelClose}
          aria-label="Close"
          onClick={() => {
            sfx.click();
            onClose();
          }}
        />
        <div className={styles.panelBody}>{children}</div>
      </div>
    </Overlay>
  );
}

// ─── record ────────────────────────────────────────────────────

const timeOf = (iso: string) => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

export function RecordPopup({ onClose }: { onClose: () => void }) {
  const [rows, setRows] = useState<GameHistoryRow[] | 'error' | null>(null);
  useEffect(() => {
    let alive = true;
    void fetchGameHistory(SLUG, 50).then((res) => {
      if (alive) setRows(res.ok ? res.data.rows : 'error');
    });
    return () => {
      alive = false;
    };
  }, []);
  return (
    <Panel label="Record" title="record" onClose={onClose}>
      <div className={styles.rcHead}>
        <span>Time</span>
        <span>Bet</span>
        <span>Win</span>
      </div>
      <div className={styles.rcList}>
        {rows === null && <div className={styles.note}>Loading…</div>}
        {rows === 'error' && <div className={styles.note}>Could not load your records</div>}
        {Array.isArray(rows) && rows.length === 0 && <div className={styles.note}>No spins yet</div>}
        {Array.isArray(rows) &&
          rows.map((r) => {
            const stake = r.bets.reduce((s, b) => s + b.amount, 0);
            return (
              <div key={r.roundId} className={styles.rcRow}>
                <span>{timeOf(r.playedAt)}</span>
                <span>{fmt(stake)}</span>
                <span className={r.resultAmount > 0 ? styles.rcWin : undefined}>{fmt(r.resultAmount)}</span>
              </div>
            );
          })}
      </div>
    </Panel>
  );
}

// ─── rules ─────────────────────────────────────────────────────

const PAY_ROWS: Array<[string, string]> = [
  ['pay7', 'Three 7s pay ×100'],
  ['payBell', 'Three bells pay ×60'],
  ['payDiamond', 'Three diamonds pay ×20'],
  ['payWatermelon', 'Three watermelons pay ×10'],
  ['payGrapes', 'Three grapes pay ×6'],
  ['payMango', 'Three mangoes pay ×3'],
  ['payCherries', 'Three cherries pay ×1'],
  ['payTwoCherries', 'Two cherries and any third symbol pay ×0.6'],
];

export function RulesPopup({ onClose }: { onClose: () => void }) {
  return (
    <Panel label="Rules" title="rules" onClose={onClose}>
      <div className={styles.ruTop}>
        <span className={styles.ruLines} role="img" aria-label="The 5 lines: three rows and two diagonals" />
        <div className={styles.ruKind}>
          <b>Classic Slots</b>
          <b>5 lines</b>
        </div>
      </div>
      <div className={styles.ruPays}>
        {PAY_ROWS.map(([cls, label]) => (
          <span key={cls} className={`${styles.payRow} ${styles[cls]}`} role="img" aria-label={label} />
        ))}
      </div>
      <p className={styles.ruNote}>
        Every spin plays all 5 lines: the three rows and the two diagonals. Each line pays bet × the multiplier and all
        winning lines add up. Two cherries count from the left reel. RTP {RTP}%.
      </p>
      <small className={styles.version}>{VERSION}</small>
    </Panel>
  );
}

// ─── ranking ───────────────────────────────────────────────────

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
    <Panel label="Ranking" title="RANKING" onClose={onClose}>
      <div className={styles.tabs}>
        {(['day', 'week'] as const).map((p) => (
          <button
            key={p}
            type="button"
            className={`${styles.tab} ${period === p ? styles.tabOn : ''}`}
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
      <div className={styles.rkList}>
        {board === undefined && <div className={styles.note}>Loading…</div>}
        {board === 'error' && <div className={styles.note}>Could not load the ranking</div>}
        {board && board !== 'error' && board.rows.length === 0 && (
          <div className={styles.note}>No winners yet — be the first!</div>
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
              <span className={styles.rkAmount}>
                <i />
                {fmt(r.revenue)}
              </span>
            </div>
          ))}
      </div>
      <div className={`${styles.rkRow} ${styles.rkMine}`}>
        <span className={styles.rkRank}>{board && board !== 'error' && board.me?.rank ? board.me.rank : '-'}</span>
        <span
          className={styles.rkAvatar}
          style={me.avatar ? { backgroundImage: `url(${JSON.stringify(me.avatar)})` } : undefined}
        />
        <span className={styles.rkName}>{me.name || 'You'}</span>
        <span className={styles.rkAmount}>
          <i />
          {board && board !== 'error' ? fmt(board.me?.revenue ?? 0) : '0'}
        </span>
      </div>
      <small className={styles.version}>Ranked by coins won in Super 777 · resets 00:00 UTC</small>
    </Panel>
  );
}
