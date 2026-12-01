'use client';

import { useEffect, useState } from 'react';
import {
  fetchBalanceRank,
  type BalanceRankRow,
} from '@/lib/game-api-client';
import { resolveAvatarUrl } from '@/lib/teenPatti/avatar';
import styles from '@/app/bounty-racing/bounty-racing.module.css';

const AVATAR_COLORS = ['#c0392b', '#8e44ad', '#2471a3', '#1abc9c', '#d35400', '#6c3483'];

function formatCoins(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(2)}K`;
  return n.toLocaleString();
}

function Crown() {
  return (
    <svg className={styles.playerCrownSvg} viewBox="0 0 240 72" aria-hidden>
      <defs>
        <linearGradient id="playerWing" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff8dc" />
          <stop offset="1" stopColor="#e4c36a" />
        </linearGradient>
        <linearGradient id="playerGold" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffe9a3" />
          <stop offset="0.45" stopColor="#f0b429" />
          <stop offset="1" stopColor="#c47d12" />
        </linearGradient>
      </defs>
      <path d="M118 38 C88 24 58 32 22 16 C46 36 38 50 72 48 C92 47 106 44 118 38Z" fill="url(#playerWing)" />
      <path d="M110 46 C82 38 54 46 30 36 C50 52 46 60 78 56 C96 53 108 50 110 46Z" fill="#f6d98a" />
      <path d="M122 38 C152 24 182 32 218 16 C194 36 202 50 168 48 C148 47 134 44 122 38Z" fill="url(#playerWing)" />
      <path d="M130 46 C158 38 186 46 210 36 C190 52 194 60 162 56 C144 53 132 50 130 46Z" fill="#f6d98a" />
      <path
        d="M76 58 L86 26 L106 44 L120 12 L134 44 L154 26 L164 58 Z"
        fill="url(#playerGold)"
        stroke="#a56b10"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <circle cx="120" cy="32" r="4.2" fill="#e23b4a" stroke="#f6d36a" strokeWidth="0.8" />
      <rect x="72" y="54" width="96" height="10" rx="2" fill="url(#playerGold)" stroke="#a56b10" />
    </svg>
  );
}

function Coin() {
  return (
    <svg className={styles.playerCoin} viewBox="0 0 24 24" aria-hidden>
      <circle cx="12" cy="12" r="10" fill="#f6c445" stroke="#c4891a" strokeWidth="1.4" />
      <circle cx="12" cy="12" r="7" fill="none" stroke="#fff2c2" strokeWidth="1" />
      <text x="12" y="16" textAnchor="middle" fontSize="11" fontWeight="700" fill="#a86a10">
        $
      </text>
    </svg>
  );
}

function PlayerAvatar({ row }: { row: BalanceRankRow }) {
  const [failed, setFailed] = useState(false);
  const letter = (row.username.trim()[0] || 'P').toUpperCase();
  if (failed) {
    return (
      <span
        className={styles.playerAvatarFallback}
        style={{ background: AVATAR_COLORS[(row.rank - 1) % AVATAR_COLORS.length] }}
      >
        {letter}
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      className={styles.playerAvatar}
      src={resolveAvatarUrl(row.avatarUrl, row.playerId)}
      alt=""
      draggable={false}
      onError={() => setFailed(true)}
    />
  );
}

export function CarPlayerList({ onClose }: { onClose: () => void }) {
  const [rows, setRows] = useState<BalanceRankRow[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetchBalanceRank('car_roulette', 6).then((res) => {
      if (cancelled) return;
      setRows(res.ok ? res.data.rows : []);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className={styles.playerOverlay} role="presentation" onClick={onClose}>
      <div
        className={styles.playerSheet}
        role="dialog"
        aria-label="Player list"
        onClick={(event) => event.stopPropagation()}
      >
        <Crown />
        <div className={styles.playerRibbon}>
          <span>PLAYER LIST</span>
        </div>
        <div className={styles.playerCard}>
          <ul className={styles.playerRows}>
            {rows == null && <li className={styles.playerEmpty}>Loading...</li>}
            {rows != null && rows.length === 0 && (
              <li className={styles.playerEmpty}>No players yet</li>
            )}
            {rows?.map((row) => (
              <li key={row.playerId} className={styles.playerRow}>
                <span className={styles.playerRank}>{row.rank}</span>
                <PlayerAvatar row={row} />
                <span className={styles.playerListName}>{row.username}</span>
                <span className={styles.playerAmount}>
                  <Coin />
                  {formatCoins(row.coins)}
                </span>
              </li>
            ))}
          </ul>
          <div className={styles.playerDivider} />
          <button type="button" className={styles.playerClose} aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>
      </div>
    </div>
  );
}
