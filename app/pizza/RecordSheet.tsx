'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ChevronDown, X } from 'lucide-react';
import { fetchGameHistory, getStoredApiKey, type GameHistoryRow } from '@/lib/game-api-client';
import styles from './pizza.module.css';

type Food = { id: string; name: string; image: string; multiplier: number };

type Props = {
  slug: string;
  foods: Food[];
  roundNoOf: (row: GameHistoryRow) => number | null;
  onClose: () => void;
};

const DAYS = 7;

function dayKey(d: Date) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function short(n: number) {
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${+(n / 1000).toFixed(1)}K`;
  return n.toLocaleString();
}

/** Player's own bets per day (local dates, last 7 days). */
export function RecordSheet({ slug, foods, roundNoOf, onClose }: Props) {
  const days = useMemo(() => {
    const out: string[] = [];
    const d = new Date();
    for (let i = 0; i < DAYS; i++) {
      out.push(dayKey(d));
      d.setDate(d.getDate() - 1);
    }
    return out;
  }, []);
  const [day, setDay] = useState(days[0]);
  const [open, setOpen] = useState(false);
  // No API key → nothing to load (legacy players have no gateway history).
  const [rows, setRows] = useState<GameHistoryRow[] | null>(() => (getStoredApiKey() ? null : []));
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!getStoredApiKey()) return;
    let live = true;
    void fetchGameHistory(slug, 100).then((res) => {
      if (!live) return;
      if (res.ok) setRows(res.data.rows);
      else setFailed(true);
    });
    return () => {
      live = false;
    };
  }, [slug]);

  const shown = useMemo(
    () => (rows ?? []).filter((r) => dayKey(new Date(r.playedAt)) === day),
    [rows, day],
  );
  const foodOf = (id: string | null) => foods.find((f) => f.id === id);

  return (
    <motion.div
      className={styles.setBack}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={onClose}
    >
      <motion.div
        className={styles.recPanel}
        initial={{ scale: 0.9, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.92, opacity: 0 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.recHead}>
          <span>Record</span>
          <button type="button" className={styles.ruleClose} aria-label="Close" onClick={onClose}>
            <X size={18} strokeWidth={3.2} />
          </button>
        </div>

        <div className={styles.recPickWrap}>
          <button
            type="button"
            className={styles.recPick}
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
          >
            <span>{day}</span>
            <span className={styles.recPickBar} />
            <ChevronDown
              size={22}
              className={styles.recChevron}
              style={{ transform: open ? 'rotate(180deg)' : undefined }}
            />
          </button>
          <AnimatePresence>
            {open && (
              <motion.ul
                className={styles.recDays}
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
              >
                {days.map((d) => (
                  <li key={d}>
                    <button
                      type="button"
                      className={d === day ? styles.recDayOn : ''}
                      onClick={() => {
                        setDay(d);
                        setOpen(false);
                      }}
                    >
                      {d}
                    </button>
                  </li>
                ))}
              </motion.ul>
            )}
          </AnimatePresence>
        </div>

        <div className={styles.recList}>
          {rows === null && !failed ? (
            <div className={styles.recEmpty}>Loading...</div>
          ) : failed ? (
            <div className={styles.recEmpty}>Could not load records</div>
          ) : shown.length === 0 ? (
            <div className={styles.recEmpty}>No record!</div>
          ) : (
            shown.map((r) => {
              const win = foodOf(r.winnerId);
              const bet = r.bets.reduce((a, b) => a + b.amount, 0);
              const net = r.resultAmount - bet;
              const time = new Date(r.playedAt).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
                hour12: false,
              });
              // Same food can be bet several times: one chip per food.
              const perFood = new Map<string, number>();
              for (const b of r.bets) perFood.set(b.option, (perFood.get(b.option) || 0) + b.amount);
              return (
                <div key={r.roundId} className={styles.recRow}>
                  <div className={styles.recRowTop}>
                    <span>Round {roundNoOf(r) ?? '—'}</span>
                    <span className={styles.recTime}>{time}</span>
                  </div>
                  <div className={styles.recRowMain}>
                    <div className={styles.recCol}>
                      <span className={styles.recLabel}>Result</span>
                      <span className={styles.recWinFood}>
                        {win && <img src={win.image} alt={win.name} />}
                      </span>
                    </div>
                    <div className={`${styles.recCol} ${styles.recBets}`}>
                      <span className={styles.recLabel}>My bets</span>
                      <div className={styles.recBetList}>
                        {[...perFood.entries()].map(([opt, amt]) => {
                          const f = foodOf(opt);
                          return (
                            <span
                              key={opt}
                              className={`${styles.recBet} ${opt === r.winnerId ? styles.recBetWin : ''}`}
                            >
                              {f && <img src={f.image} alt={f.name} />}
                              {short(amt)}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                    <div className={styles.recCol}>
                      <span className={styles.recLabel}>Profit</span>
                      <span className={`${styles.recNet} ${net > 0 ? styles.recNetUp : ''}`}>
                        {net > 0 ? `+${short(net)}` : net < 0 ? `-${short(-net)}` : '0'}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}
