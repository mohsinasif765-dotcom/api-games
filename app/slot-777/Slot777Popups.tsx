'use client';

import { useEffect, useState, type ReactNode } from 'react';
import styles from './slot.module.css';
import { RTP, SLUG, fmt } from './config';
import { sfx } from './sfx';
import { fetchGameHistory, type GameHistoryRow } from '@/lib/game-api-client';

function useEscape(onClose: () => void) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
}

function Overlay({ onClose, dim = true, children }: { onClose: () => void; dim?: boolean; children: ReactNode }) {
  useEscape(onClose);
  return (
    <div
      className={`${styles.overlay} ${dim ? styles.overlayDim : ''}`}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {children}
    </div>
  );
}

// ─── menu (drops down from the menu button) ────────────────────

export function MenuPanel({
  onClose,
  music,
  effect,
  onMusic,
  onEffect,
  onRecord,
  onRules,
}: {
  onClose: () => void;
  music: boolean;
  effect: boolean;
  onMusic: () => void;
  onEffect: () => void;
  onRecord: () => void;
  onRules: () => void;
}) {
  return (
    <Overlay onClose={onClose} dim={false}>
      <div className={styles.menu} role="menu" aria-label="Menu">
        <button
          type="button"
          className={styles.menuTab}
          aria-label="Close menu"
          onClick={() => {
            sfx.click();
            onClose();
          }}
        />
        <button type="button" role="menuitemcheckbox" aria-checked={music} className={styles.menuRow} onClick={onMusic}>
          MUSIC
          <i className={music ? styles.toggleOn : styles.toggleOff} aria-hidden />
        </button>
        <button type="button" role="menuitemcheckbox" aria-checked={effect} className={styles.menuRow} onClick={onEffect}>
          EFFECT
          <i className={effect ? styles.toggleOn : styles.toggleOff} aria-hidden />
        </button>
        <button type="button" role="menuitem" className={styles.menuRow} onClick={onRecord}>
          RECORD
        </button>
        <button type="button" role="menuitem" className={styles.menuRow} onClick={onRules}>
          RULE
        </button>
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
    <Overlay onClose={onClose}>
      <div className={styles.record} role="dialog" aria-label="Record">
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
            rows.map((r) => {
              const stake = r.bets.reduce((s, b) => s + b.amount, 0);
              return (
                <div key={r.roundId} className={styles.rcRow}>
                  <span className={styles.rcTime}>{timeOf(r.playedAt)}</span>
                  <span>{fmt(stake)}</span>
                  <span className={r.resultAmount > 0 ? styles.rcWin : undefined}>{fmt(r.resultAmount)}</span>
                </div>
              );
            })}
        </div>
        <button
          type="button"
          className={styles.rcClose}
          aria-label="Close"
          onClick={() => {
            sfx.click();
            onClose();
          }}
        />
      </div>
    </Overlay>
  );
}

// ─── rules ─────────────────────────────────────────────────────

export function RulesPopup({ onClose }: { onClose: () => void }) {
  return (
    <Overlay onClose={onClose}>
      <div className={styles.rules} role="dialog" aria-label="Rules">
        <span className={styles.ruTable} role="img" aria-label="Pay table: three 7s x70, three triple BARs x20, three double BARs x15, three single BARs x12, three bells x10, three grapes x7, three oranges x6, three cherries x5, any three BARs x4.5, two 7s x4, two triple BARs x3.5, two double BARs x3" />
        <button
          type="button"
          className={styles.ruBack}
          aria-label="Back to game"
          onClick={() => {
            sfx.click();
            onClose();
          }}
        />
        <p className={styles.ruNote}>
          Only the middle line pays: win = bet × the multiplier. Two-of-a-kind count anywhere on the line. A spin pays
          its single highest win. RTP {RTP}%.
        </p>
      </div>
    </Overlay>
  );
}
