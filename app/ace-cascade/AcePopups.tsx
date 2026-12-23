'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import styles from './ace.module.css';
import { CARD_ART, COMBO, MAX_WIN_MULT, RTP, SCALE, SLUG, SYMBOLS, fmt } from './config';
import {
  fetchGameHistory,
  fetchRevenueBoard,
  type GameHistoryRow,
  type RevenueRankRow,
} from '@/lib/game-api-client';

export type Popup = 'settings' | 'board' | 'records' | 'rules' | 'auto';

const VERSION = 'v 26.12.23';

function useEscape(onClose: () => void) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
}

function Panel({
  title,
  kind,
  onClose,
  children,
}: {
  title: string;
  kind: 'settings' | 'board';
  onClose: () => void;
  children: ReactNode;
}) {
  useEscape(onClose);
  return (
    <div
      className={styles.overlay}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`${styles.panel} ${kind === 'settings' ? styles.panelSettings : styles.panelBoard}`}
        role="dialog"
        aria-label={title}
      >
        <div className={styles.pTitle}>{title}</div>
        <button type="button" className={styles.pClose} aria-label="Close" onClick={onClose} />
        <div className={styles.pBody}>{children}</div>
      </div>
    </div>
  );
}

// ─── settings ───────────────────────────────────────────────

function Slider({ value, onChange, label }: { value: number; onChange: (v: number) => void; label: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const set = (clientX: number) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r || r.width === 0) return;
    onChange(Math.round(Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * 100));
  };
  return (
    <div
      ref={ref}
      className={styles.slider}
      role="slider"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      tabIndex={0}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        set(e.clientX);
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) set(e.clientX);
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') onChange(Math.max(0, value - 10));
        if (e.key === 'ArrowRight') onChange(Math.min(100, value + 10));
      }}
    >
      <span className={styles.sliderFill} style={{ width: `${value}%` }} />
      <span className={styles.sliderKnob} style={{ left: `${value}%` }} />
    </div>
  );
}

export function SettingsPopup({
  onClose,
  sound,
  music,
  onChange,
  uid,
}: {
  onClose: () => void;
  sound: number;
  music: number;
  onChange: (v: { sound: number; music: number }) => void;
  uid: string | null;
}) {
  return (
    <Panel title="SETTING" kind="settings" onClose={onClose}>
      <div className={styles.volRow}>
        <span className={styles.volIcon} style={{ backgroundImage: 'url(/ace-cascade/icon-music.webp)' }} />
        <Slider label="Music" value={music} onChange={(v) => onChange({ sound, music: v })} />
      </div>
      <div className={styles.volRow}>
        <span className={styles.volIcon} style={{ backgroundImage: 'url(/ace-cascade/icon-sound.webp)' }} />
        <Slider label="Sound" value={sound} onChange={(v) => onChange({ sound: v, music })} />
      </div>
      <div className={styles.setFoot}>
        <span>uid: {uid ? uid.slice(0, 8) : '—'}</span>
        <span>{VERSION}</span>
      </div>
    </Panel>
  );
}

// ─── leaderboard ────────────────────────────────────────────

type Board = { rows: RevenueRankRow[]; me: { rank: number | null; revenue: number } | null };

export function BoardPopup({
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
    void fetchRevenueBoard(SLUG, period, 7).then((res) => {
      if (!alive) return;
      setData((d) => ({ ...d, [period]: res.ok ? { rows: res.data.rows, me: res.data.me ?? null } : 'error' }));
    });
    return () => {
      alive = false;
    };
  }, [period]);

  const board = data[period];
  return (
    <Panel title="LEADERBOARD" kind="board" onClose={onClose}>
      <div className={styles.tabs}>
        {(['day', 'week'] as const).map((p) => (
          <button
            key={p}
            type="button"
            className={`${styles.tab} ${period === p ? styles.tabOn : ''}`}
            onClick={() => setPeriod(p)}
            aria-pressed={period === p}
          >
            {p === 'day' ? 'DAILY' : 'WEEKLY'}
          </button>
        ))}
      </div>
      <div className={styles.rows}>
        {board === undefined && <div className={styles.empty}>Loading…</div>}
        {board === 'error' && <div className={styles.empty}>Could not load the leaderboard</div>}
        {board && board !== 'error' && board.rows.length === 0 && (
          <div className={styles.empty}>No winners yet — be the first!</div>
        )}
        {board &&
          board !== 'error' &&
          board.rows.map((r) => (
            <div key={r.playerId} className={styles.row}>
              <span className={styles.rank}>{r.rank}</span>
              <span
                className={styles.avatar}
                style={r.avatarUrl ? { backgroundImage: `url(${JSON.stringify(r.avatarUrl)})` } : undefined}
              />
              <span className={styles.name}>{r.username}</span>
              <span className={styles.amount}>
                <i />
                {fmt(r.revenue)}
              </span>
            </div>
          ))}
      </div>
      <div className={styles.mine}>
        <span className={styles.mineRank}>
          {board && board !== 'error' && board.me?.rank ? board.me.rank : '-'}
        </span>
        <span
          className={styles.avatar}
          style={me.avatar ? { backgroundImage: `url(${JSON.stringify(me.avatar)})` } : undefined}
        />
        <span className={styles.name}>{me.name || 'You'}</span>
        <span className={styles.amount}>
          <i />
          {board && board !== 'error' ? fmt(board.me?.revenue ?? 0) : '0'}
        </span>
      </div>
    </Panel>
  );
}

// ─── records ────────────────────────────────────────────────

const timeOf = (iso: string) => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

export function RecordsPopup({ onClose }: { onClose: () => void }) {
  const [rows, setRows] = useState<GameHistoryRow[] | 'error' | null>(null);
  useEffect(() => {
    let alive = true;
    void fetchGameHistory(SLUG, 40).then((res) => {
      if (alive) setRows(res.ok ? res.data.rows : 'error');
    });
    return () => {
      alive = false;
    };
  }, []);
  return (
    <Panel title="RECORDS" kind="board" onClose={onClose}>
      <div className={styles.recHead}>
        <span>Time</span>
        <span>Bet</span>
        <span>Win</span>
      </div>
      <div className={styles.scroll} style={{ top: 'calc(28 * var(--u))' }}>
        {rows === null && <div className={styles.empty}>Loading…</div>}
        {rows === 'error' && <div className={styles.empty}>Could not load your records</div>}
        {Array.isArray(rows) && rows.length === 0 && <div className={styles.empty}>No spins yet</div>}
        {Array.isArray(rows) &&
          rows.map((r) => {
            const stake = r.bets.reduce((s, b) => s + b.amount, 0);
            return (
              <div key={r.roundId} className={styles.recRow}>
                <span className={styles.recTime}>{timeOf(r.playedAt)}</span>
                <span>{fmt(stake)}</span>
                <span className={r.resultAmount > 0 ? styles.recWin : undefined}>{fmt(r.resultAmount)}</span>
              </div>
            );
          })}
      </div>
    </Panel>
  );
}

// ─── rules ──────────────────────────────────────────────────

/** One way's pay at this bet, as the server counts it (before ways × combo). */
function perWay(bet: number, pay: number) {
  return (bet * SCALE * pay).toLocaleString('en-US', { maximumFractionDigits: 2 });
}

const GOLD_CODES = new Set(['a', 'k', 'q', 'j']);

export function RulesPopup({ onClose, bet }: { onClose: () => void; bet: number }) {
  return (
    <Panel title="RULE" kind="board" onClose={onClose}>
      <div className={styles.scroll}>
        <div className={styles.rules}>
          <h3 className={styles.rFirst}>Paytable</h3>
          <p className={styles.rIntro}>
            This game uses a dynamic paytable: the values below are what one way pays at the current
            bet of {fmt(bet)}.
          </p>
          <div className={styles.rWild}>
            <i />
            <span>WILD substitutes for all symbols</span>
          </div>
          {SYMBOLS.map((s) => (
            <div key={s.id} className={styles.rRow}>
              <div className={styles.rCards}>
                {GOLD_CODES.has(s.code) && (
                  <i style={{ backgroundImage: `url(${CARD_ART[s.code.toUpperCase()]})` }} />
                )}
                <i style={{ backgroundImage: `url(${CARD_ART[s.code]})` }} />
              </div>
              <dl className={styles.rVals}>
                {[2, 1, 0].map((i) => (
                  <div key={i}>
                    <dt>x{i + 3}</dt>
                    <dd>{perWay(bet, s.pays[i])}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}

          <h3>Golden Card</h3>
          <i className={`${styles.rPic} ${styles.rFlip}`} />
          <ol>
            <li>Golden cards only appear on reels 2, 3 and 4, as Jack, Queen, King or Ace.</li>
            <li>A golden card pays the same as its normal card.</li>
            <li>
              A golden card that is part of a win flips over and turns into a WILD, instead of
              leaving the reels.
            </li>
          </ol>

          <h3>Wild Card</h3>
          <ol>
            <li>A WILD only comes from a golden card that was part of a win.</li>
            <li>A WILD substitutes for every symbol.</li>
            <li>A WILD that is part of a win leaves the reels with the other winning cards.</li>
          </ol>

          <h3>Combo Multiplier</h3>
          <i className={`${styles.rPic} ${styles.rCombo}`} />
          <ol>
            <li>
              The combo multiplier has {COMBO.length} levels:{' '}
              {COMBO.map((m) => `x${m}`).join(', ')}.
            </li>
            <li>The first win of a spin pays at x{COMBO[0]}.</li>
            <li>
              After the winning cards leave and new cards drop in, the next win pays at x{COMBO[1]},
              then x{COMBO[2]}, and every win after that at x{COMBO[COMBO.length - 1]}.
            </li>
            <li>The combo multiplier goes back to x{COMBO[0]} when the next spin starts.</li>
          </ol>

          <h3>Game Rules</h3>
          <ol>
            <li>Ace Cascade is a video slot with 5 reels, 4 rows and 1024 ways.</li>
            <li>All wins pay from the leftmost reel to the right, on adjacent reels.</li>
            <li>
              Winning cards leave, the cards above fall down and new cards fill the gaps. The reels
              are checked again until there is no new win; then the whole spin is paid.
            </li>
            <li>
              Ways: the number of matching cards (WILD included) on each reel of the win, multiplied
              together. A win pays the paytable value × ways × combo multiplier.
            </li>
            <li>Wins of different symbols in the same drop are added together.</li>
            <li>One spin pays at most {MAX_WIN_MULT}× the bet.</li>
            <li>Return to player (RTP): {RTP}%.</li>
          </ol>
          <i className={`${styles.rPic} ${styles.rWays}`} />
        </div>
      </div>
    </Panel>
  );
}

// ─── auto spin ──────────────────────────────────────────────

export function AutoPicker({ onClose, onPick }: { onClose: () => void; onPick: (n: number) => void }) {
  return (
    <Panel title="AUTO SPIN" kind="settings" onClose={onClose}>
      <div className={styles.autoGrid}>
        {[10, 20, 50, 100].map((n) => (
          <button key={n} type="button" onClick={() => onPick(n)}>
            {n}
          </button>
        ))}
      </div>
    </Panel>
  );
}
