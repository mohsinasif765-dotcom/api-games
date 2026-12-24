'use client';

import { useEffect, useState } from 'react';
import styles from './speed.module.css';
import {
  GROUP,
  MULT,
  RTP,
  SLUG,
  TEAM,
  TEAMS,
  TEAM_ART,
  VERSION,
  fmt,
  groupOf,
  isTeam,
  short,
  type OptionId,
  type TeamId,
} from './config';
import {
  fetchGameHistory,
  fetchRevenueBoard,
  type GameHistoryRow,
  type RevenueRankRow,
} from '@/lib/game-api-client';

const AVATAR = '/speed-racing/avatar.webp';

function Avatar({ src, className }: { src: string | null | undefined; className?: string }) {
  const [bad, setBad] = useState(false);
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      className={className}
      src={!src || bad ? AVATAR : src}
      alt=""
      draggable={false}
      onError={() => setBad(true)}
    />
  );
}

/** Small emblem for an option: a team badge, or the four badges of a group. */
export function OptionIcon({ opt, className }: { opt: OptionId; className?: string }) {
  if (isTeam(opt)) {
    return <i className={`${styles.optIcon} ${className ?? ''}`} style={{ backgroundImage: `url(${TEAM_ART(opt)})` }} />;
  }
  return (
    <span className={`${styles.optGroup} ${className ?? ''}`}>
      {GROUP[opt as keyof typeof GROUP].covers.map((t) => (
        <i key={t} className={styles.optIcon} style={{ backgroundImage: `url(${TEAM_ART(t)})` }} />
      ))}
    </span>
  );
}

// ─── Settings / My Invest / Game Rules ──────────────────────────────────

export type SettingsTab = 'settings' | 'invest' | 'rules';
const TAB_ART: Record<SettingsTab, string> = {
  settings: 'tabSettings',
  invest: 'tabInvest',
  rules: 'tabRules',
};

function Slider({ icon, value, onChange, label }: { icon: string; value: number; onChange: (v: number) => void; label: string }) {
  return (
    <div className={styles.setRow}>
      <i className={styles[icon]} />
      <div className={styles.setTrack}>
        <span className={styles.setFill} style={{ width: `${value}%` }} />
        <span className={styles.setHandle} style={{ left: `${value}%` }}>
          {value}%
        </span>
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={value}
          aria-label={label}
          onChange={(e) => onChange(Number(e.target.value))}
        />
      </div>
    </div>
  );
}

function InvestList() {
  const [rows, setRows] = useState<GameHistoryRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    void fetchGameHistory(SLUG, 50).then((res) => {
      if (!live) return;
      if (res.ok) setRows(res.data.rows ?? []);
      else setFailed(true);
    });
    return () => {
      live = false;
    };
  }, []);
  if (failed) return <p className={styles.empty}>Couldn’t load your bets. Try again later.</p>;
  if (!rows) return <p className={styles.empty}>Loading…</p>;
  if (rows.length === 0) return <p className={styles.empty}>No bets yet. Your rounds will show here.</p>;
  return (
    <div className={styles.investList}>
      {rows.map((r) => {
        const stake = r.bets.reduce((s, b) => s + b.amount, 0);
        // resultAmount is the round's payout; show the net result.
        const net = (Number(r.resultAmount) || 0) - stake;
        const when = new Date(r.playedAt);
        const stamp = Number.isNaN(when.getTime())
          ? ''
          : `${String(when.getMonth() + 1).padStart(2, '0')}-${String(when.getDate()).padStart(2, '0')} ${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}`;
        return (
          <div key={r.roundId} className={styles.investRow}>
            <div className={styles.investHead}>
              <b>Round {r.roundNumber ?? '—'}</b>
              <span>{stamp}</span>
            </div>
            <div className={styles.investBets}>
              {r.bets.map((b, i) => (
                <span key={`${b.option}${i}`} className={styles.investBet}>
                  {(isTeam(b.option) || b.option in GROUP) && <OptionIcon opt={b.option as OptionId} />}
                  {short(b.amount)}
                </span>
              ))}
            </div>
            <div className={styles.investResult}>
              {isTeam(r.winnerId) ? <OptionIcon opt={r.winnerId} /> : <i className={styles.optIcon} />}
              <b className={net >= 0 ? styles.plus : styles.minus}>{net >= 0 ? `+${short(net)}` : `−${short(-net)}`}</b>
            </div>
          </div>
        );
      })}
    </div>
  );
}

const orList = (teams: Array<{ name: string }>) =>
  `${teams.slice(0, -1).map((t) => t.name).join(', ')} or ${teams[teams.length - 1].name}`;

function Rules() {
  const big = TEAMS.filter((t) => t.big).reverse();
  const small = TEAMS.filter((t) => !t.big);
  return (
    <div className={styles.rules}>
      <div className={styles.rulesOdds}>
        {big.map((t) => (
          <span key={t.id}>
            <OptionIcon opt={t.id} />×{t.mult}
          </span>
        ))}
        {small.map((t) => (
          <span key={t.id}>
            <OptionIcon opt={t.id} />×{t.mult}
          </span>
        ))}
      </div>
      <ol>
        <li>Pick a chip, then tap a team badge to bet on it. You can bet on several teams in one round.</li>
        <li>Each round has 30 seconds of betting. Then the race starts: the light runs round the track and stops on the winning team.</li>
        <li>
          A bet on the winning team pays its multiplier: {big.map((t) => `${t.name} ×${t.mult}`).join(', ')}, and{' '}
          {small.map((t) => t.name).join(', ')} ×5 each.
        </li>
        <li>
          <b>ALL BIG ×{MULT.all_big}</b> wins when any of the four big teams wins ({orList(big)}).{' '}
          <b>ALL SMALL ×{MULT.all_small}</b> wins when any of the four small teams wins ({orList(small)}).
        </li>
        <li>The higher a team’s multiplier, the less often it wins. Every bet returns about {RTP}% over time.</li>
        <li>Wins are added to your balance when the round settles. Auto Repeat places your last round’s bets again every round until you stop it.</li>
      </ol>
      <p className={styles.version}>{VERSION}</p>
    </div>
  );
}

export function SettingsPopup({
  tab,
  onTab,
  onClose,
  sound,
  music,
  onSound,
  onMusic,
}: {
  tab: SettingsTab;
  onTab: (t: SettingsTab) => void;
  onClose: () => void;
  sound: number;
  music: number;
  onSound: (v: number) => void;
  onMusic: (v: number) => void;
}) {
  return (
    <div className={styles.sheet} role="dialog" aria-label="Game menu">
      <div className={styles.panelArt} />
      <button type="button" className={styles.panelClose} aria-label="Close" onClick={onClose} />
      <div className={`${styles.tabs} ${styles[TAB_ART[tab]]}`} role="tablist">
        {(['settings', 'invest', 'rules'] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            aria-label={t === 'settings' ? 'Settings' : t === 'invest' ? 'My Invest' : 'Game Rules'}
            onClick={() => onTab(t)}
          />
        ))}
      </div>
      <div className={styles.sheetBody}>
        {tab === 'settings' && (
          <>
            <Slider icon="iconSound" label="Sound volume" value={sound} onChange={onSound} />
            <Slider icon="iconMusic" label="Music volume" value={music} onChange={onMusic} />
          </>
        )}
        {tab === 'invest' && <InvestList />}
        {tab === 'rules' && <Rules />}
      </div>
    </div>
  );
}

// ─── Ranking ─────────────────────────────────────────────────────────────

export function RankingPopup({ onClose, me }: { onClose: () => void; me: { name: string; avatar: string | null } }) {
  const [rows, setRows] = useState<RevenueRankRow[] | null>(null);
  const [mine, setMine] = useState<{ rank: number | null; revenue: number } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    void fetchRevenueBoard(SLUG, 'day', 30).then((res) => {
      if (!live) return;
      if (res.ok) {
        setRows(res.data.rows ?? []);
        setMine(res.data.me ?? null);
      } else setFailed(true);
    });
    return () => {
      live = false;
    };
  }, []);
  return (
    <div className={styles.sheet} role="dialog" aria-label="Ranking">
      <div className={styles.rankBg} />
      <div className={styles.rankHeader} />
      <button type="button" className={styles.rankClose} aria-label="Close" onClick={onClose} />
      <div className={styles.rankList}>
        {failed && <p className={styles.empty}>Couldn’t load the ranking. Try again later.</p>}
        {!failed && !rows && <p className={styles.empty}>Loading…</p>}
        {rows && rows.length === 0 && <p className={styles.empty}>No winners yet today. Be the first!</p>}
        {rows?.map((r) => (
          <div key={r.playerId} className={styles.rankRow}>
            <b className={styles.rankNo}>{r.rank}</b>
            <Avatar className={styles.rankAvatar} src={r.avatarUrl} />
            <span className={styles.rankName}>{r.username}</span>
            <span className={styles.rankAmt}>{short(r.revenue)}</span>
          </div>
        ))}
      </div>
      <div className={styles.rankFooter}>
        <b className={styles.rankNo}>{mine?.rank ?? '--'}</b>
        <Avatar className={styles.rankAvatar} src={me.avatar} />
        <span className={styles.rankName}>{me.name}</span>
        <span className={styles.rankAmt}>{short(mine?.revenue ?? 0)}</span>
      </div>
      <p className={styles.rankNote}>Today’s biggest winners in Speed Racing · resets 00:00 UTC</p>
    </div>
  );
}

// ─── Round result ────────────────────────────────────────────────────────

export type RoundResult = {
  roundId: string;
  label: string;
  winner: TeamId;
  myBet: number;
  myWin: number;
  /** null while loading; [] when nobody won. */
  top: Array<{ name: string; avatar: string | null; win: number }> | null;
};

export function ResultPopup({ result, left, onClose }: { result: RoundResult; left: number; onClose: () => void }) {
  const top = result.top?.[0];
  const g = groupOf(result.winner);
  return (
    <div className={styles.resultWrap} role="dialog" aria-label="Round result" onClick={onClose}>
      <div className={styles.result}>
        <div className={styles.resultHead}>
          <span>{result.label}</span>
          <b>{left}s</b>
        </div>
        <div className={styles.resultWinner}>
          <OptionIcon opt={result.winner} className={styles.resultTeam} />
          <b>+</b>
          <OptionIcon opt={g} className={styles.resultGroup} />
        </div>
        <p className={styles.resultName}>
          {TEAM[result.winner].name} ×{TEAM[result.winner].mult} · {GROUP[g].name} ×{GROUP[g].mult}
        </p>
        <div className={styles.resultLine}>
          This Round Bets: <i className={styles.bean} />
          <b>{fmt(result.myBet)}</b>
        </div>
        <div className={styles.resultLine}>
          This Round Earnings: <i className={styles.bean} />
          <b className={result.myWin > 0 ? styles.plus : undefined}>{fmt(result.myWin)}</b>
        </div>
        <div className={styles.resultCard}>
          {result.top === null && <p className={styles.cardNote}>Loading…</p>}
          {result.top !== null && !top && <p className={styles.cardNote}>No winners this round</p>}
          {top && (
            <>
              <Avatar className={styles.cardAvatar} src={top.avatar} />
              <span className={styles.cardName}>{top.name}</span>
              <b className={styles.cardWin}>Win {fmt(top.win)}</b>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
