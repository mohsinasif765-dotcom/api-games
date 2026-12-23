'use client';

import { useEffect, useState } from 'react';
import styles from './dragon-vs-tiger.module.css';
import { fetchBalanceRank, type BalanceRankRow } from '@/lib/game-api-client';

const FALLBACK_AVATAR = '/dragon-vs-tiger/Avatar.webp';

/** Richest players of this tenant (wallet coins), opened from the players icon. */
export default function RankingPopup({ slug, onClose }: { slug: string; onClose: () => void }) {
  const [rows, setRows] = useState<BalanceRankRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    // The gateway caps this list at 20.
    void fetchBalanceRank(slug, 20).then((res) => {
      if (!live) return;
      if (res.ok) setRows(res.data.rows);
      else setFailed(true);
    });
    return () => {
      live = false;
    };
  }, [slug, attempt]);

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
        className={`${styles.setPanel} ${styles.rankPanel}`}
        role="dialog"
        aria-modal="true"
        aria-label="Ranking"
        onClick={(e) => e.stopPropagation()}
      >
        <span className={styles.popTitle} role="heading" aria-level={2}>
          Ranking
        </span>
        <button type="button" className={styles.setClose} aria-label="Close" onClick={onClose} />
        <div className={styles.rankBody}>
          {failed ? (
            <div className={`${styles.setEmpty} ${styles.rankEmpty}`}>
              Could not load the ranking.
              <button
                type="button"
                className={styles.setRetry}
                onClick={() => { setFailed(false); setRows(null); setAttempt((a) => a + 1); }}
              >
                Retry
              </button>
            </div>
          ) : rows === null ? (
            <div className={`${styles.setEmpty} ${styles.rankEmpty}`}>Loading…</div>
          ) : rows.length === 0 ? (
            <div className={`${styles.setEmpty} ${styles.rankEmpty}`}>No players yet.</div>
          ) : (
            <ol className={styles.rankList}>
              {rows.map((r) => (
                <li key={r.playerId} className={styles.rankRow}>
                  <span className={styles.rankNo}>{r.rank}</span>
                  {/* eslint-disable-next-line @next/next/no-img-element -- merchant avatar URLs */}
                  <img
                    className={styles.rankAvatar}
                    src={r.avatarUrl || FALLBACK_AVATAR}
                    alt=""
                    onError={(e) => { e.currentTarget.src = FALLBACK_AVATAR; }}
                  />
                  <span className={styles.rankName} dir="auto">{r.username}</span>
                  <span className={styles.rankCoins}>
                    <span className={styles.coinIcon} aria-hidden />
                    {r.coins.toLocaleString('en-US')}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </div>
  );
}
