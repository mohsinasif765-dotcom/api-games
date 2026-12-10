'use client';

import { RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  BET_GRID_ORDER,
  CHIPS,
  EMPTY_GREEN_RING,
  INNER_BOARD,
  INNER_BOARD_PCT,
  PITCH_GRID_PCT,
  RING_ICONS,
  RING_LOGO_RADIUS_PCT,
  RING_LOGO_SIZE_PCT,
  TEAMS,
  formatChip,
  ringIconForTeam,
  segmentAngleDeg,
  teamById,
} from '@/lib/football-phaser/config';
import {
  SPIN_INTRO_MS,
  SPIN_READY_AT_MS,
  type FootballController,
  type GameRound,
} from '@/lib/football-phaser/FootballController';
import { closeGame } from '@/lib/flutter-bridge';
import type { RoundRankRow } from '@/lib/game-api-client';
import { gamePlayerProfile } from '@/lib/gamePlayerProfile';
import { GamePlayerAvatar } from '@/components/GamePlayerAvatar';
import styles from './football-phaser.module.css';

type Props = {
  controller: FootballController | null;
  canvasHostRef: RefObject<HTMLDivElement | null>;
};

/**
 * Round number for the result sheet. Football rounds have no round_number:
 * use the betting close time (UTC, the same for every player) as MMDDhhmmss.
 */
function resultRoundNo(round: GameRound | null, roundId: string): string {
  if (round?.id === roundId && round.round_number != null) return String(round.round_number);
  const ms = round?.id === roundId ? Date.parse(String(round.betting_ends_at ?? '')) : NaN;
  if (!Number.isFinite(ms)) return roundId.replace(/-/g, '').slice(-8).toUpperCase();
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`;
}

/** "Go" stays this long once the wheel starts. */
const GO_CALLOUT_MS = 800;
/** How long the "Start selection" band stays. */
const START_BANNER_MS = 2200;

function chipImageForAmount(amount: number): string {
  const exact = CHIPS.find((c) => c.amount === amount);
  if (exact) return exact.face;
  let best: (typeof CHIPS)[number] = CHIPS[0];
  for (const c of CHIPS) {
    if (c.amount <= amount) best = c;
  }
  return best.face;
}

export function FootballHud({
  controller,
  canvasHostRef,
}: Props) {
  const [balance, setBalance] = useState(0);
  const [playerProfile, setPlayerProfile] = useState<FootballController['playerProfile']>(null);
  const [bets, setBets] = useState<Record<string, number>>({});
  const [allBets, setAllBets] = useState<Record<string, number>>({});
  /** Last chip denomination placed on each box (for chip face). */
  const [chipOnBox, setChipOnBox] = useState<Record<string, number>>({});
  const [round, setRound] = useState<GameRound | null>(null);
  const [countdown, setCountdown] = useState(0);
  const [selectedChip, setSelectedChip] = useState(200);
  const [muted, setMuted] = useState(false);
  const [history, setHistory] = useState<string[]>([]);
  const [repeatTick, setRepeatTick] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const [showStart, setShowStart] = useState(false);
  /** Betting closed: STOP SELECTION band → "Ready" → "Go" (wheel starts on Go). */
  const [closePhase, setClosePhase] = useState<'stop' | 'ready' | 'go' | null>(null);
  const [spinning, setSpinning] = useState(false);
  const [winHighlight, setWinHighlight] = useState<string | null>(null);
  const [spinIndex, setSpinIndex] = useState<number | null>(null);
  const [winLogoIndex, setWinLogoIndex] = useState<number | null>(null);
  const [winPopup, setWinPopup] = useState<{
    winnerId: string;
    winCoins: number;
    roundId: string;
    multiplier: number;
    roundNo: string;
  } | null>(null);
  const [roundWinners, setRoundWinners] = useState<{ roundId: string; rows: RoundRankRow[] } | null>(null);
  const [popupSecs, setPopupSecs] = useState(5);
  const [ping, setPing] = useState(12);

  const chipRefs = useRef<Record<number, HTMLButtonElement | null>>({});
  const spinIndexRef = useRef<number | null>(null);
  const winPopupOpenRef = useRef(false);
  const wheelStageRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  /** Result sheet's top edge (px in its parent): it drops over the wheel. */
  const [sheetTop, setSheetTop] = useState<number | null>(null);
  const startPendingRef = useRef(false);
  const startTimerRef = useRef(0);

  /** "Start selection" band + its sound. */
  const showStartBand = useCallback(() => {
    setShowStart(true);
    controller?.playSound('/sounds/football/start-selection.mp3');
    window.clearTimeout(startTimerRef.current);
    startTimerRef.current = window.setTimeout(() => setShowStart(false), START_BANNER_MS);
  }, [controller]);

  useEffect(() => {
    if (!controller) return;
    setBalance(controller.balance);
    setPlayerProfile(controller.playerProfile);
    setSelectedChip(controller.selectedChip);
    setMuted(controller.isMuted);
    setHistory(controller.history);
    setRound(controller.currentRound);
    setPing(controller.pingMs);

    setBets({ ...controller.currentBets });
    setAllBets({ ...controller.allBets });

    let closeTimers: number[] = [];
    const clearClose = () => {
      closeTimers.forEach((t) => window.clearTimeout(t));
      closeTimers = [];
    };
    const offs = [
      controller.on('balance', setBalance),
      controller.on('bets', (payload) => {
        setBets(payload.current);
        setAllBets(payload.all);
      }),
      controller.on('round', setRound),
      controller.on('countdown', setCountdown),
      controller.on('selectedChip', setSelectedChip),
      controller.on('muted', setMuted),
      controller.on('history', setHistory),
      controller.on('repeatState', () => setRepeatTick((n) => n + 1)),
      controller.on('ping', setPing),
      controller.on('toast', (msg) => {
        setToast(msg);
        window.setTimeout(() => setToast(null), 2200);
      }),
      controller.on('startBetting', () => {
        clearClose();
        setClosePhase(null);
        setSpinning(false);
        setWinHighlight(null);
        setSpinIndex(null);
        setWinLogoIndex(null);
        // Keep result popup (Lucky77 pattern) — timer / next spinStart clears it.
        // The start band + voice wait until that popup is gone.
        if (winPopupOpenRef.current) startPendingRef.current = true;
        else showStartBand();
      }),
      controller.on('spinStart', ({ intro }) => {
        setSpinning(true);
        startPendingRef.current = false;
        setShowStart(false);
        clearClose();
        // Late joiners (no intro) go straight to the spinning wheel.
        setClosePhase(intro ? 'stop' : null);
        if (intro) {
          closeTimers.push(
            window.setTimeout(() => setClosePhase('ready'), SPIN_READY_AT_MS),
            window.setTimeout(() => setClosePhase('go'), SPIN_INTRO_MS),
            window.setTimeout(() => setClosePhase(null), SPIN_INTRO_MS + GO_CALLOUT_MS),
          );
        }
        setWinHighlight(null);
        setWinLogoIndex(null);
        setWinPopup(null);
        // With the intro the wheel only starts on "Go": no highlight before.
        spinIndexRef.current = intro ? null : 0;
        setSpinIndex(intro ? null : 0);
      }),
      controller.on('spinIndex', (idx) => {
        spinIndexRef.current = idx;
        setSpinIndex(idx);
      }),
      controller.on('spinComplete', (payload) => {
        setSpinning(false);
        setWinHighlight(payload.winnerId);
        const last = spinIndexRef.current;
        const winIdx =
          last != null && RING_ICONS[last]?.teamId === payload.winnerId
            ? last
            : RING_ICONS.findIndex((icon) => icon.teamId === payload.winnerId);
        setWinLogoIndex(winIdx >= 0 ? winIdx : null);
        setSpinIndex(null);
        const team = teamById(payload.winnerId);
        const mult = team?.multiplier || 0;
        winPopupOpenRef.current = true;
        setWinPopup({
          winnerId: payload.winnerId,
          winCoins: payload.winCoins,
          roundId: payload.roundId,
          multiplier: mult,
          roundNo: resultRoundNo(controller.currentRound, payload.roundId),
        });
        setPopupSecs(5);
      }),
      controller.on('betPlaced', ({ optionId, amount }) => {
        setChipOnBox((prev) => ({ ...prev, [optionId]: amount }));
      }),
      controller.on('bettingCleared', () => {
        setBets({});
        setAllBets({});
        setChipOnBox({});
        setSpinning(false);
        // Do not clear winPopup here — next round used to kill it instantly
      }),
      controller.on('ready', (payload) => {
        setBalance(payload.balance);
        setPlayerProfile(payload.playerProfile);
        setHistory(payload.history);
        setRound(payload.round);
      }),
    ];
    return () => {
      clearClose();
      window.clearTimeout(startTimerRef.current);
      offs.forEach((off) => off());
    };
  }, [controller, showStartBand]);

  /** Close the result popup; a start band held back for it plays now. */
  const closeWinPopup = useCallback(() => {
    setWinPopup(null);
    winPopupOpenRef.current = false;
    if (!startPendingRef.current) return;
    startPendingRef.current = false;
    if (controller?.currentRound?.status === 'betting' && !controller.isSpinning) showStartBand();
  }, [controller, showStartBand]);

  // Result sheet: top edge at the wheel's upper third (scale-aware: the
  // frame may be CSS-scaled, offsets are in layout px).
  useLayoutEffect(() => {
    if (!winPopup) return;
    const sheet = sheetRef.current;
    const wheel = wheelStageRef.current;
    const parent = sheet?.offsetParent as HTMLElement | null;
    if (!sheet || !wheel || !parent) return;
    const w = wheel.getBoundingClientRect();
    const p = parent.getBoundingClientRect();
    const k = parent.offsetHeight > 0 ? p.height / parent.offsetHeight : 1;
    setSheetTop(Math.max(0, (w.top + w.height * 0.3 - p.top) / k));
  }, [winPopup]);

  const betting = !!controller && round?.status === 'betting' && !spinning;
  // repeatTick re-renders when the controller's REPEAT state changes.
  const canRepeat = betting && repeatTick >= 0 && !!controller?.canRepeat();
  const timerLabel =
    betting && countdown > 0
      ? String(countdown).padStart(2, '0')
      : spinning
        ? '…'
        : '--';

  useEffect(() => {
    if (!winPopup) return;
    setPopupSecs(5);
    let left = 5;
    const tick = window.setInterval(() => {
      left -= 1;
      setPopupSecs(Math.max(0, left));
      if (left <= 0) {
        window.clearInterval(tick);
        closeWinPopup();
      }
    }, 1000);
    return () => window.clearInterval(tick);
  }, [winPopup, closeWinPopup]);

  useEffect(() => {
    if (!controller || !winPopup) return;
    const { roundId, winnerId } = winPopup;
    let active = true;
    let retryTimer: number | undefined;
    const load = async (retry: boolean) => {
      const rows = await controller.loadRoundWinners(roundId, winnerId);
      if (!active) return;
      setRoundWinners({ roundId, rows });
      if (retry && (!rows.length || rows.some((row) => row.win === null))) {
        retryTimer = window.setTimeout(() => void load(false), 1000);
      }
    };
    void load(true);
    return () => {
      active = false;
      window.clearTimeout(retryTimer);
    };
  }, [controller, winPopup]);

  const winVictors = winPopup?.roundId === roundWinners?.roundId
    ? roundWinners?.rows ?? []
    : [];

  return (
    <>
      <div className={styles.hud}>
        <div className={styles.topBar}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/football/logo.webp"
            alt="Bounty Football"
            className={styles.gameLogo}
            draggable={false}
          />

          {/* Reference strip: Back+Players | Balance | Help+Volume (+ wifi ping) */}
          <div className={styles.hudStrip}>
            <div className={styles.stripLeft}>
              <button
                type="button"
                className={styles.sideIconBtn}
                aria-label="Back"
                onClick={() => closeGame()}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/footbal2/back_button.webp" alt="" draggable={false} />
              </button>
              {playerProfile ? (
                <button
                  type="button"
                  className={`${styles.sideIconBtn} ${styles.playerButton}`}
                  aria-label={playerProfile.name}
                  title={playerProfile.name}
                  onClick={() => controller?.unlockAudio()}
                >
                  <GamePlayerAvatar src={playerProfile.avatar} draggable={false} />
                  <span className={styles.playerName}>{playerProfile.name}</span>
                </button>
              ) : (
                <button
                  type="button"
                  className={styles.sideIconBtn}
                  aria-label="Players"
                  onClick={() => controller?.unlockAudio()}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/footbal2/players_button.webp" alt="" draggable={false} />
                </button>
              )}
            </div>

            <div className={styles.balanceBar} aria-label="Balance">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/football/balance.webp"
                alt=""
                className={styles.balanceBarImg}
                draggable={false}
              />
              <span className={styles.balanceValue}>
                {balance.toLocaleString()}
              </span>
            </div>

            <div className={styles.stripRight}>
              <div className={styles.stripRightTop}>
                <button
                  type="button"
                  className={`${styles.sideIconBtn} ${styles.sideIconBtnLg}`}
                  aria-label="Help"
                  onClick={() => controller?.unlockAudio()}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/football/help_button.webp"
                    alt=""
                    draggable={false}
                  />
                </button>
                <button
                  type="button"
                  className={`${styles.sideIconBtn} ${styles.sideIconBtnLg} ${muted ? styles.sideIconMuted : ''}`}
                  aria-label={muted ? 'Unmute' : 'Mute'}
                  onClick={() => controller?.toggleMute()}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/football/volume_button.webp"
                    alt=""
                    draggable={false}
                  />
                </button>
              </div>
              <div className={styles.wifiStatus} aria-label={`Ping ${ping}ms`}>
                <span className={styles.wifiPing}>{ping}ms</span>
              </div>
              <div
                className={`${styles.alarmTimer} ${
                  betting && countdown > 0 && countdown <= 5
                    ? styles.alarmTimerUrgent
                    : ''
                }`}
                aria-label={`Time ${timerLabel}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/football/taimer.webp"
                  alt=""
                  className={styles.alarmTimerImg}
                  draggable={false}
                />
                <span className={styles.alarmTimerValue}>{timerLabel}</span>
              </div>
            </div>
          </div>

          <div className={styles.metaCol}>
            <div className={styles.roundLabel}>
              Round:{round?.round_number ?? '000'}
            </div>
          </div>
        </div>

        <div ref={wheelStageRef} className={styles.wheelStage}>
          {/* 1) Green ring frame */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={EMPTY_GREEN_RING}
            alt=""
            className={styles.greenRing}
            draggable={false}
          />

          {/* 2) Joined inner board (reference layout) inside green ring */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={INNER_BOARD}
            alt=""
            className={styles.innerBoard}
            style={{
              width: `${INNER_BOARD_PCT}%`,
              height: `${INNER_BOARD_PCT}%`,
            }}
            draggable={false}
          />

          {/* 3) Invisible hit targets over the 10 boxes */}
          <div
            className={styles.pitchGrid}
            style={{
              width: `${PITCH_GRID_PCT}%`,
              height: `${PITCH_GRID_PCT}%`,
            }}
          >
            {BET_GRID_ORDER.map((teamId, index) => {
              const team = teamById(teamId) ?? TEAMS[0];
              const myBet = bets[team.id] || 0;
              const roomBet = Math.max(allBets[team.id] || 0, myBet);
              const isWin = winHighlight === team.id;
              const dimmed = !!winHighlight && !isWin;
              const isRight = index % 2 === 1;
              const chipFace = chipOnBox[team.id] || myBet;
              return (
                <button
                  key={team.id}
                  type="button"
                  className={`${styles.teamCell} ${isRight ? styles.teamCellRight : styles.teamCellLeft} ${isWin ? styles.teamCellWin : ''} ${dimmed ? styles.teamCellDim : ''} ${myBet > 0 ? styles.teamCellHasBet : ''}`}
                  disabled={!betting}
                  onPointerDown={() => controller?.unlockAudio()}
                  onClick={() => controller?.placeBetOnOption(team.id)}
                  aria-label={`Bet on ${team.name}`}
                >
                  {/* My chip on THIS box only */}
                  {myBet > 0 && chipFace > 0 && (
                    <span className={styles.teamChip} aria-hidden>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={chipImageForAmount(chipFace)}
                        alt=""
                        draggable={false}
                      />
                    </span>
                  )}
                  {/* This box pot — white text (36.7K), separate per cell */}
                  {roomBet > 0 && (
                    <span
                      className={styles.teamPool}
                      title={`${team.name}: ${formatChip(roomBet)}`}
                    >
                      {formatChip(roomBet)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* 4) 16 outer logos on green ring (upright, clockwise from top) */}
          <div
            className={`${styles.ringLogoLayer} ${spinning ? styles.ringLogoLayerSpinning : ''}`}
            aria-hidden
          >
            {RING_ICONS.map((icon, index) => {
              const deg = segmentAngleDeg(index);
              const rad = (deg * Math.PI) / 180;
              const x = 50 + Math.cos(rad) * RING_LOGO_RADIUS_PCT;
              const y = 50 + Math.sin(rad) * RING_LOGO_RADIUS_PCT;
              const active = spinning && spinIndex === index;
              const winner =
                !spinning && winLogoIndex === index && !!winHighlight;
              return (
                <span
                  key={icon.id}
                  id={icon.id}
                  className={`${styles.ringLogo} ${active ? styles.ringLogoActive : ''} ${winner ? styles.ringLogoWinner : ''}`}
                  style={{
                    left: `${x}%`,
                    top: `${y}%`,
                    width: `${RING_LOGO_SIZE_PCT}%`,
                    height: `${RING_LOGO_SIZE_PCT}%`,
                  }}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={icon.src} alt="" draggable={false} />
                </span>
              );
            })}
          </div>

          {/* 4) Gold frame */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/football/goold-fream.webp"
            alt=""
            className={`${styles.goldFrame} ${betting ? styles.wheelFramePulse : ''}`}
            draggable={false}
          />

          {showStart && (
            <div className={styles.startBanner} aria-live="polite">
              <span className={styles.startText}>
                START
                <br />
                SELECTION
              </span>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/football/fire-ball.webp" alt="" className={styles.startBall} draggable={false} />
            </div>
          )}

          {closePhase === 'ready' && (
            <div key="ready" className={styles.callout} aria-live="polite">
              <span className={styles.calloutText}>Ready</span>
            </div>
          )}
          {closePhase === 'go' && (
            <div key="go" className={`${styles.callout} ${styles.calloutGo}`} aria-live="polite">
              <span className={styles.calloutBurst} aria-hidden />
              <span className={styles.calloutText}>Go</span>
            </div>
          )}

          {closePhase === 'stop' && (
            <div className={styles.stopBanner} aria-live="polite">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/football/stop-goal.webp" alt="" className={styles.stopGoal} draggable={false} />
              <span className={styles.stopText}>
                STOP
                <br />
                SELECTION
              </span>
            </div>
          )}

          {/* Phaser: win spark only */}
          <div ref={canvasHostRef} className={styles.canvasHost} />
        </div>

        <div className={styles.historyBlock}>
          <button
            type="button"
            className={styles.repeatBtn}
            disabled={!canRepeat}
            aria-label="Repeat bets"
            onPointerDown={() => controller?.unlockAudio()}
            onClick={() => void controller?.repeatBets()}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/football/repeat.webp"
              alt=""
              className={styles.repeatBtnImg}
              draggable={false}
            />
          </button>
          <div className={styles.historyRow} aria-label="Result history">
            <div className={styles.historyStrip}>
              {[...history].reverse().map((winnerId, i) => {
                const ring = ringIconForTeam(winnerId);
                const fallback = teamById(winnerId);
                return (
                  <div
                    key={`${winnerId}-${i}`}
                    className={`${styles.historyDot} ${i === 0 ? styles.historyDotNew : ''}`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={ring?.src || fallback?.logo}
                      alt={ring?.name || fallback?.name || ''}
                      draggable={false}
                    />
                    {i === 0 && <span className={styles.historyNew}>new</span>}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <div className={styles.bottomBlock}>
          <div className={styles.chipsTray} role="group" aria-label="Bet chips">
            {CHIPS.map((chip) => (
              <button
                key={chip.amount}
                type="button"
                ref={(el) => {
                  chipRefs.current[chip.amount] = el;
                }}
                className={`${styles.chipSlot} ${
                  selectedChip === chip.amount ? styles.chipSlotActive : ''
                }`}
                onPointerDown={(e) => {
                  e.preventDefault();
                  controller?.unlockAudio();
                  controller?.setSelectedChip(chip.amount);
                }}
                aria-label={`Select chip ${chip.label}`}
                aria-pressed={selectedChip === chip.amount}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={chip.image}
                  alt=""
                  className={styles.chipCoin}
                  draggable={false}
                />
              </button>
            ))}
          </div>
        </div>
      </div>

      {winPopup && (
        <div
          ref={sheetRef}
          className={styles.frWrap}
          style={{ top: sheetTop ?? '30%' }}
          role="dialog"
          aria-label="Round result"
        >
          <div className={styles.frSheet}>
            <div className={styles.frHead}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/assets/car/result-top.webp" alt="" draggable={false} />
              <span>NO. {winPopup.roundNo}</span>
            </div>
            <span className={styles.frSecs}>{popupSecs}s</span>

            <div className={styles.frHero}>
              <span className={styles.frRays} aria-hidden />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={
                  ringIconForTeam(winPopup.winnerId)?.src ||
                  teamById(winPopup.winnerId)?.logo ||
                  ''
                }
                alt={teamById(winPopup.winnerId)?.name || ''}
                className={styles.frLogo}
                draggable={false}
              />
            </div>
            <div className={styles.frMult}>X{winPopup.multiplier}</div>
            <div className={`${styles.frStatus} ${winPopup.winCoins > 0 ? styles.frStatusWin : ''}`}>
              {winPopup.winCoins > 0
                ? `You won +${formatChip(winPopup.winCoins)}`
                : 'You have selected nothing this round'}
            </div>

            <div className={styles.frTop}>
              <div className={styles.frTopTitle}>
                <span />
                The top victors of this round
                <span />
              </div>
              {winVictors.length > 0 ? (
                <div className={styles.frTopRow}>
                  {winVictors.map((row) => {
                    const ownProfile = row.playerId === controller?.userId ? playerProfile : null;
                    const { name, avatar } = gamePlayerProfile(
                      row.username,
                      row.avatarUrl ?? ownProfile?.avatar,
                      row.playerId,
                      ownProfile?.name,
                    );
                    const payout = row.win === undefined ? row.amount : row.win;
                    return (
                      <div key={row.playerId} className={styles.frTopItem}>
                        <span className={styles.frAvatar}>
                          <GamePlayerAvatar src={avatar} draggable={false} />
                          <i className={`${styles.frRank} ${styles[`frRank${row.rank}`] ?? ''}`}>
                            {row.rank}
                          </i>
                        </span>
                        <span className={styles.frName} title={name}>{name}</span>
                        {payout !== null && (
                          <span className={styles.frAmount}>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src="/greedy-lion/g-coin.webp?v=2" alt="" draggable={false} />
                            {formatChip(payout)}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className={styles.frNone}>No winner this round</div>
              )}
            </div>
          </div>
        </div>
      )}

      {toast && <div className={styles.toast}>{toast}</div>}
    </>
  );
}
