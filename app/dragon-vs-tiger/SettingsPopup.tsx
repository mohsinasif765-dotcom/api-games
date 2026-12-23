'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import styles from './dragon-vs-tiger.module.css';
import { fetchGameHistory, type GameHistoryRow } from '@/lib/game-api-client';

export type SettingsTab = 'settings' | 'invest' | 'rules';

const VERSION = '1.0.0';

const TABS: Array<{ id: SettingsTab; label: string }> = [
  { id: 'settings', label: 'Settings' },
  { id: 'invest', label: 'My Invest' },
  { id: 'rules', label: 'Game Rules' },
];

/** Saved per device. The game has no audio yet: sounds added later should read these. */
export const VOLUME_KEYS = { sfx: 'dvt.sfxVolume', music: 'dvt.musicVolume' } as const;
const VOLUME_DEFAULTS = { sfx: 50, music: 30 } as const;

export function readVolume(kind: keyof typeof VOLUME_KEYS): number {
  if (typeof window === 'undefined') return VOLUME_DEFAULTS[kind];
  const raw = window.localStorage.getItem(VOLUME_KEYS[kind]);
  const n = raw === null ? NaN : Number(raw);
  return Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : VOLUME_DEFAULTS[kind];
}

const SIDE_NAME: Record<string, string> = { dragon: 'Dragon', tie: 'Tie', tiger: 'Tiger' };
const SIDE_ICON: Record<string, string> = {
  dragon: styles.invIconDragon,
  tie: styles.invIconTie,
  tiger: styles.invIconTiger,
};

/** "2026-12-20 17:00:18" in the player's local time. */
function fmtDateTime(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function VolumeRow({
  icon,
  label,
  value,
  onChange,
}: {
  icon: string;
  label: string;
  value: number;
  onChange: (v: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const setFromX = (clientX: number) => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.width === 0) return;
    onChange(Math.min(100, Math.max(0, Math.round(((clientX - r.left) / r.width) * 100))));
  };
  return (
    <div className={styles.setRow}>
      <span className={`${styles.setIcon} ${icon}`} aria-hidden />
      {/* Hit area is the full row height; the visible track is thin. */}
      <div
        ref={ref}
        className={styles.setSlider}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        aria-valuetext={`${value}%`}
        style={{ '--v': `${value}%` } as CSSProperties}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          setFromX(e.clientX);
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) setFromX(e.clientX);
        }}
        onKeyDown={(e) => {
          const step = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 5
            : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -5 : 0;
          if (step) onChange(Math.min(100, Math.max(0, value + step)));
          else if (e.key === 'Home') onChange(0);
          else if (e.key === 'End') onChange(100);
          else return;
          e.preventDefault();
        }}
      >
        <span className={styles.setTrack}>
          <span className={styles.setFill} />
        </span>
        <span className={styles.setKnob}>{value}%</span>
      </div>
    </div>
  );
}

function SettingsPane() {
  const [sfx, setSfx] = useState(() => readVolume('sfx'));
  const [music, setMusic] = useState(() => readVolume('music'));
  const save = (kind: keyof typeof VOLUME_KEYS, v: number) => {
    try {
      window.localStorage.setItem(VOLUME_KEYS[kind], String(v));
    } catch {
      // Private mode / storage full: the slider still works for this visit.
    }
  };
  return (
    <>
      <div className={styles.setRows}>
        <VolumeRow
          icon={styles.setIconSound}
          label="Sound volume"
          value={sfx}
          onChange={(v) => { setSfx(v); save('sfx', v); }}
        />
        <VolumeRow
          icon={styles.setIconMusic}
          label="Music volume"
          value={music}
          onChange={(v) => { setMusic(v); save('music', v); }}
        />
      </div>
      <span className={styles.setVersion}>{VERSION}</span>
    </>
  );
}

function InvestPane({ slug }: { slug: string }) {
  const [rows, setRows] = useState<GameHistoryRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    void fetchGameHistory(slug, 50).then((res) => {
      if (!live) return;
      if (res.ok) setRows(res.data.rows);
      else setFailed(true);
    });
    return () => {
      live = false;
    };
  }, [slug, attempt]);

  if (failed) {
    return (
      <div className={styles.setEmpty}>
        Could not load your bets.
        <button
          type="button"
          className={styles.setRetry}
          onClick={() => { setFailed(false); setRows(null); setAttempt((a) => a + 1); }}
        >
          Retry
        </button>
      </div>
    );
  }
  if (rows === null) return <div className={styles.setEmpty}>Loading…</div>;
  if (rows.length === 0) return <div className={styles.setEmpty}>No bets yet.</div>;

  // One card per round, as in the reference: time + round, then the bets
  // (summed per side, in the order placed) and the winner with the payout.
  return (
    <div className={styles.setScroll}>
      <div className={styles.invList}>
        {rows.map((r) => {
          const bySide = new Map<string, number>();
          for (const b of r.bets) bySide.set(b.option, (bySide.get(b.option) ?? 0) + b.amount);
          return (
            <div key={r.roundId} className={styles.invItem}>
              <div className={styles.invHead}>
                <span>{fmtDateTime(r.playedAt)}</span>
                <span>Round:{r.roundNumber ?? r.roundId.slice(0, 8).toUpperCase()}</span>
              </div>
              <div className={styles.invBox}>
                <div className={styles.invLine}>
                  <span className={styles.invLabel}>Bet</span>
                  {[...bySide].map(([side, amt]) => (
                    <span key={side} className={styles.invAmt}>
                      <SideIcon side={side} />
                      <span className={styles.coinIcon} aria-hidden />
                      {amt}
                    </span>
                  ))}
                </div>
                <div className={styles.invLine}>
                  <span className={styles.invLabel}>Win:</span>
                  <span className={styles.invAmt}>
                    {r.winnerId && <SideIcon side={r.winnerId} />}
                    <span className={styles.coinIcon} aria-hidden />
                    {r.resultAmount}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function SideIcon({ side }: { side: string }) {
  return (
    <span
      className={`${styles.invIcon} ${SIDE_ICON[side] ?? ''}`}
      role="img"
      aria-label={SIDE_NAME[side] ?? side}
    />
  );
}

function RulesPane() {
  return (
    <div className={`${styles.setScroll} ${styles.rules}`}>
      <p>
        1. While the countdown is running you can bet on Dragon, Tiger or Tie. If you bet on
        Dragon or Tiger and that side wins, you receive x2 your bet.
      </p>
      <p>2. A bet on Tie pays x45 when the round ends in a Tie.</p>
      <p>
        3. Dragon and Tiger each get one playing card and the higher card wins. Card order:
        K&nbsp;&gt; Q&nbsp;&gt; J&nbsp;&gt; 10&nbsp;&gt; 9&nbsp;&gt; 8&nbsp;&gt; 7&nbsp;&gt; 6&nbsp;&gt;
        5&nbsp;&gt; 4&nbsp;&gt; 3&nbsp;&gt; 2&nbsp;&gt; A. Suit and colour do not count. When
        both cards have the same points, the round is a Tie.
      </p>
      <p>4. When the round is a Tie, bets on Dragon and Tiger lose.</p>
      <p>
        5. When the countdown ends, betting closes and the cards are revealed. Winnings are
        added to your balance at the end of the round.
      </p>
    </div>
  );
}

export default function SettingsPopup({
  tab,
  onTab,
  onClose,
  slug,
}: {
  tab: SettingsTab;
  onTab: (t: SettingsTab) => void;
  onClose: () => void;
  slug: string;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className={styles.setOverlay} onClick={onClose}>
      <div
        className={styles.setPanel}
        role="dialog"
        aria-modal="true"
        aria-label="Setting"
        onClick={(e) => e.stopPropagation()}
      >
        <span className={styles.setTitle} role="heading" aria-level={2}>
          Setting
        </span>
        <button type="button" className={styles.setClose} aria-label="Close" onClick={onClose} />
        <div className={styles.setTabs} role="tablist">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={`${styles.setTab} ${tab === t.id ? styles.setTabActive : ''}`}
              onClick={() => onTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className={styles.setContent} role="tabpanel">
          {tab === 'settings' && <SettingsPane />}
          {tab === 'invest' && <InvestPane slug={slug} />}
          {tab === 'rules' && <RulesPane />}
        </div>
      </div>
    </div>
  );
}
