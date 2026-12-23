'use client';

import { useEffect, useState } from 'react';
import styles from './crash.module.css';
import {
  fetchGameHistory,
  fetchJackpot,
  type GameHistoryRow,
  type JackpotWinner,
  type RoundBetRow,
} from '@/lib/game-api-client';

/**
 * Crash popups, drawn from raw-asstes/Jackpot_UI/Rocket_Popups:
 *  - the red pennant (Lucky_Winner) for the jackpot winners, the round's
 *    players and the trend;
 *  - the neon tab panel (Rule) for Settings / My Invest / Rule.
 * All positions are the design's own coordinates (pennant 614×896,
 * tab panel 680×734) in the units --p / --q set in crash.module.css.
 */

export type PanelTab = 'settings' | 'invest' | 'rule';
export type CrashPopup = PanelTab | 'winners' | 'players' | 'trend';

const AVATAR = '/dragon-vs-tiger/Avatar.webp';
const fmt = (n: number) => Math.floor(n).toLocaleString('en-US');
const fmtX = (m: number) => `${m.toFixed(2)}X`;

export function chipTone(m: number): 'gold' | 'blue' | 'green' {
  if (m >= 10) return 'gold';
  if (m >= 2) return 'blue';
  return 'green';
}
const toneClass = (m: number) =>
  chipTone(m) === 'gold' ? styles.chipGold : chipTone(m) === 'blue' ? styles.chipBlue : styles.chipGreen;

function useEscape(onClose: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
}

function Overlay({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  useEscape(onClose);
  return (
    <div
      className={styles.popOverlay}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {children}
    </div>
  );
}

function Avatar({ src }: { src: string | null }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src || AVATAR}
      alt=""
      className={styles.penAvatar}
      onError={(e) => {
        e.currentTarget.src = AVATAR;
      }}
    />
  );
}

// ─── red pennant ──────────────────────────────────────────────

function Pennant({
  title,
  columns,
  onClose,
  children,
}: {
  title: string;
  /** Four column labels for the table strip; none = no table. */
  columns?: [string, string, string, string];
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <Overlay onClose={onClose}>
      <div className={styles.pen} role="dialog" aria-modal="true" aria-label={title}>
        <span className={styles.penBody} aria-hidden />
        <span className={styles.penBanner} aria-hidden />
        <div className={styles.penTitle}>{title}</div>
        <button type="button" className={styles.penClose} aria-label="Close" onClick={onClose} />
        {columns && (
          <div className={`${styles.penRow} ${styles.penHead}`}>
            {columns.map((c) => (
              <span key={c}>{c}</span>
            ))}
          </div>
        )}
        <div className={`${styles.penList} ${columns ? '' : styles.penListFree}`}>{children}</div>
      </div>
    </Overlay>
  );
}

/** Jackpot winners: who shared the pool, newest first. */
export function LuckyWinnerPopup({ onClose, slug }: { onClose: () => void; slug: string }) {
  const [rows, setRows] = useState<JackpotWinner[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    void fetchJackpot(slug, { winners: true }).then((res) => {
      if (!live) return;
      if (res.ok) setRows(res.data.enabled ? (res.data.winners ?? []) : []);
      else setFailed(true);
    });
    return () => {
      live = false;
    };
  }, [slug, attempt]);

  return (
    <Pennant title="LUCKY WINNER" columns={['Rewards', 'Invest', 'Type', 'Luck Winner']} onClose={onClose}>
      {failed ? (
        <div className={styles.penEmptySmall}>
          Could not load winners
          <button
            type="button"
            className={styles.popRetry}
            onClick={() => {
              setFailed(false);
              setRows(null);
              setAttempt((a) => a + 1);
            }}
          >
            Retry
          </button>
        </div>
      ) : rows == null ? (
        <div className={styles.penEmptySmall}>Loading…</div>
      ) : rows.length === 0 ? (
        <div className={styles.penEmpty}>No winners</div>
      ) : (
        rows.map((w, i) => (
          <div key={`${w.round_id}:${i}`} className={`${styles.penRow} ${w.me ? styles.penMe : ''}`}>
            <span className={styles.penGold}>{fmt(w.amount)}</span>
            <span>{fmt(w.stake)}</span>
            <span className={styles.penCyan}>{w.mult != null ? fmtX(w.mult) : 'Jackpot'}</span>
            <span className={styles.penWho}>
              <Avatar src={w.avatarUrl} />
              <span className={styles.penName} dir="auto">
                {w.username}
              </span>
            </span>
          </div>
        ))
      )}
    </Pennant>
  );
}

/** Everyone in the current round: stake, take-out and win. */
export function PlayersPopup({
  onClose,
  rows,
  players,
  cashed,
}: {
  onClose: () => void;
  rows: RoundBetRow[];
  players: number;
  cashed: number;
}) {
  return (
    <Pennant title="PLAYERS" columns={['Invest', 'Take', 'Win', 'Player']} onClose={onClose}>
      {rows.length === 0 ? (
        <div className={styles.penEmpty}>No players</div>
      ) : (
        <>
          {rows.map((r, i) => (
            <div key={i} className={`${styles.penRow} ${r.me ? styles.penMe : ''}`}>
              <span>{fmt(r.amount)}</span>
              <span className={styles.penCyan}>{r.cashoutMult != null ? fmtX(r.cashoutMult) : '—'}</span>
              <span className={r.cashoutMult != null ? styles.penGold : ''}>
                {r.cashoutMult != null ? `+${fmt(r.payout)}` : '—'}
              </span>
              <span className={styles.penWho}>
                <Avatar src={r.avatarUrl} />
                <span className={styles.penName} dir="auto">
                  {r.username}
                </span>
              </span>
            </div>
          ))}
          <div className={styles.penFoot}>
            {cashed}/{players} took out
          </div>
        </>
      )}
    </Pennant>
  );
}

/** Last crash points and how often each band came up. */
export function TrendPopup({ onClose, history }: { onClose: () => void; history: number[] }) {
  const list = history.slice(0, 20);
  const n = list.length || 1;
  const bands = [
    { label: '<2X', tone: styles.chipGreen, count: list.filter((m) => m < 2).length },
    { label: '2X+', tone: styles.chipBlue, count: list.filter((m) => m >= 2 && m < 10).length },
    { label: '10X+', tone: styles.chipGold, count: list.filter((m) => m >= 10).length },
  ];
  return (
    <Pennant title="TREND" onClose={onClose}>
      {list.length === 0 ? (
        <div className={styles.penEmpty}>No rounds yet</div>
      ) : (
        <>
          <div className={styles.trendStats}>
            {bands.map((b) => (
              <div key={b.label} className={styles.trendStat}>
                <span className={`${styles.chip} ${b.tone}`}>{b.label}</span>
                <b>{Math.round((b.count / n) * 100)}%</b>
              </div>
            ))}
          </div>
          <p className={styles.trendNote}>Last {list.length} rounds, newest first</p>
          <div className={styles.trendGrid}>
            {list.map((m, i) => (
              <span key={i} className={`${styles.chip} ${toneClass(m)}`}>
                {fmtX(m)}
              </span>
            ))}
          </div>
        </>
      )}
    </Pennant>
  );
}

// ─── neon tab panel ──────────────────────────────────────────

const TABS: Array<{ id: PanelTab; on: string; off: string; label: string }> = [
  { id: 'settings', on: '/crash/pop/Settings_Active.webp', off: '/crash/pop/Settings_Inactive.webp', label: 'Settings' },
  { id: 'invest', on: '/crash/pop/My_Invest_Active.webp', off: '/crash/pop/My_Invest_Inactive.webp', label: 'My Invest' },
  { id: 'rule', on: '/crash/pop/Rule_Active.webp', off: '/crash/pop/Rule_Inactive.webp', label: 'Rule' },
];

export function TabPanel({
  tab,
  onTab,
  onClose,
  slug,
  minMult,
  pct,
  maxMult,
  muted,
  onToggleSound,
}: {
  tab: PanelTab;
  onTab: (t: PanelTab) => void;
  onClose: () => void;
  slug: string;
  minMult: number;
  pct: number;
  maxMult: number;
  muted: boolean;
  onToggleSound: () => void;
}) {
  return (
    <Overlay onClose={onClose}>
      <div className={styles.tp} role="dialog" aria-modal="true" aria-label="Game menu">
        <span className={styles.tpNeon} aria-hidden />
        <span className={styles.tpBase} aria-hidden />
        <span className={styles.tpTabsBar} aria-hidden />
        <span className={styles.tpPanel} aria-hidden />
        <div className={styles.tpTabs} role="tablist">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              aria-label={t.label}
              className={styles.tpTab}
              style={{
                backgroundImage: `url('${tab === t.id ? t.on : t.off}')`,
              }}
              onClick={() => onTab(t.id)}
            />
          ))}
        </div>
        <button type="button" className={styles.tpClose} aria-label="Close" onClick={onClose} />
        <div className={styles.tpContent}>
          {tab === 'settings' && (
            <SettingsPane
              muted={muted}
              onToggleSound={onToggleSound}
              minMult={minMult}
              pct={pct}
              maxMult={maxMult}
            />
          )}
          {tab === 'invest' && <InvestPane slug={slug} />}
          {tab === 'rule' && <RulePane minMult={minMult} pct={pct} />}
        </div>
      </div>
    </Overlay>
  );
}

function SettingsPane({
  muted,
  onToggleSound,
  minMult,
  pct,
  maxMult,
}: {
  muted: boolean;
  onToggleSound: () => void;
  minMult: number;
  pct: number;
  maxMult: number;
}) {
  return (
    <div className={styles.setPane}>
      <button
        type="button"
        className={styles.setRow}
        role="switch"
        aria-checked={!muted}
        onClick={onToggleSound}
      >
        <span>Sound effects</span>
        <span className={`${styles.switch} ${muted ? '' : styles.switchOn}`} aria-hidden>
          <span />
        </span>
      </button>
      <div className={styles.setInfo}>
        <div>
          <span>Highest multiplier</span>
          <b>{fmtX(maxMult)}</b>
        </div>
        <div>
          <span>Jackpot share from</span>
          <b>{minMult}X</b>
        </div>
        <div>
          <span>Added to the jackpot</span>
          <b>{pct}% of every round</b>
        </div>
      </div>
    </div>
  );
}

function fmtDateTime(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** My investments, one card per round. */
function InvestPane({ slug }: { slug: string }) {
  const [rows, setRows] = useState<GameHistoryRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    void fetchGameHistory(slug, 50).then((res) => {
      if (!live) return;
      if (res.ok) setRows(res.data.rows ?? []);
      else setFailed(true);
    });
    return () => {
      live = false;
    };
  }, [slug, attempt]);

  if (failed) {
    return (
      <div className={styles.tpEmpty}>
        Could not load your investments
        <button
          type="button"
          className={styles.popRetry}
          onClick={() => {
            setFailed(false);
            setRows(null);
            setAttempt((a) => a + 1);
          }}
        >
          Retry
        </button>
      </div>
    );
  }
  if (rows == null) return <div className={styles.tpEmpty}>Loading…</div>;
  if (rows.length === 0) return <div className={styles.tpEmpty}>No investments yet</div>;
  return (
    <div className={styles.tpScroll}>
      {rows.map((r) => {
        const stake = r.bets.reduce((s, b) => s + b.amount, 0);
        const took = r.bets.reduce((m, b) => Math.max(m, b.cashoutMult ?? 0), 0);
        const point = Number(r.winnerId);
        const jackpot = r.jackpot ?? 0;
        return (
          <div key={r.roundId} className={styles.invItem}>
            <div className={styles.invHead}>
              <span>{fmtDateTime(r.playedAt)}</span>
              <span>Round:{r.roundNumber ?? r.roundId.slice(0, 8).toUpperCase()}</span>
            </div>
            <div className={styles.invBox}>
              <div className={styles.invLine}>
                <span>
                  Invest <b>{fmt(stake)}</b>
                </span>
                <span>
                  Crash <b>{Number.isFinite(point) && point > 0 ? fmtX(point) : '—'}</b>
                </span>
              </div>
              <div className={styles.invLine}>
                <span>
                  {took > 0 ? (
                    <>
                      Take <b className={styles.invTook}>{fmtX(took)}</b>
                    </>
                  ) : (
                    <b className={styles.invLost}>Crashed</b>
                  )}
                </span>
                <span>
                  Win{' '}
                  <b className={r.resultAmount > 0 ? styles.invWin : ''}>
                    {r.resultAmount > 0 ? `+${fmt(r.resultAmount)}` : '0'}
                  </b>
                </span>
              </div>
              {jackpot > 0 && (
                <div className={`${styles.invLine} ${styles.invJackpot}`}>
                  <span>Jackpot share</span>
                  <b>+{fmt(jackpot)}</b>
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** The design's Rule page: three picture tiles, then the jackpot rule. */
function RulePane({ minMult, pct }: { minMult: number; pct: number }) {
  return (
    <div className={styles.rulePane}>
      <span className={`${styles.ruleTile} ${styles.ruleTile1}`} aria-hidden />
      <p className={`${styles.ruleText} ${styles.ruleText1}`}>
        After the investment is over, the rocket starts taking off
      </p>
      <span className={`${styles.ruleTile} ${styles.ruleTile2}`} aria-hidden />
      <p className={`${styles.ruleText} ${styles.ruleText2}`}>If the rocket crashes, you lose</p>
      <span className={`${styles.ruleTile} ${styles.ruleTile3}`} aria-hidden />
      <p className={`${styles.ruleText} ${styles.ruleText3}`}>
        Click Take before the rocket crashes, you will win
      </p>
      <p className={styles.rulePara}>
        When the rocket passes {minMult}X, all players who take out at {minMult}X or more share
        the jackpot. The higher the investment, the greater the bonus. {pct}% of every round goes
        into the jackpot.
      </p>
    </div>
  );
}
