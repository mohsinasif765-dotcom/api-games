/**
 * Run: npx --yes tsx lib/teen-patti-phaser/RoundAnimationController.selftest.ts
 */
import type { PlayingCard } from './cards/deck';
import {
  DEFAULT_REVEAL_TIMING,
  RoundAnimationController,
  settlementAtMs,
} from './RoundAnimationController';

function c(r: PlayingCard['r'], s: PlayingCard['s']): PlayingCard {
  return { r, s };
}

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) {
    failed += 1;
    console.error('FAIL:', msg);
  } else {
    console.log('ok:', msg);
  }
}

const panels = ['andar', 'bahar', 'tie'];
const hands = {
  andar: [c('A', 'S'), c('A', 'H'), c('A', 'D')],
  bahar: [c('K', 'S'), c('Q', 'H'), c('J', 'D')],
  tie: [c('9', 'S'), c('5', 'H'), c('2', 'D')],
};

const t = DEFAULT_REVEAL_TIMING;
const [r0, r1, r2] = t.panelRevealAtMs;
const allUp = r2 + t.flipMs;
const comparingEnd = allUp + t.comparingMs;
const resultEnd = comparingEnd + t.resultMs;
const settle = settlementAtMs(t);

const ctrl = new RoundAnimationController(panels);

let last = ctrl.snapshot();
ctrl.subscribe((s) => {
  last = s;
});

ctrl.onSpinningRound({
  roundId: 'r1',
  settlementWinnerId: 'bahar',
  hands,
  spinningStartedAt: 0,
  now: 0,
});

assert(last.phase === 'REVEALING', 'start REVEALING');
assert(last.winnerFrameVisible === false, 'no frame at start');
assert(last.allCardsRevealed === false, 'not all revealed');
assert(Object.keys(last.flippedMask).length === 0, 'no flips yet');

ctrl.seek(r0, r0);
assert(last.flippedMask.andar === 7, 'Ice Cream panel revealed together');
assert(!last.flippedMask.bahar, 'Coffee still down');
assert(last.winnerFrameVisible === false, 'no frame mid-reveal');
assert(last.showRibbons === false, 'no ribbons mid-reveal');

ctrl.seek(r1, r1);
assert(last.flippedMask.bahar === 7, 'Coffee revealed');
assert(last.winnerFrameVisible === false, 'no frame after 2 panels');

ctrl.seek(r2, r2);
assert(last.flippedMask.tie === 7, 'Cake revealed');
assert(last.phase === 'REVEALING', 'still REVEALING during last flip');
assert(last.winnerFrameVisible === false, 'no frame during last flip');

ctrl.seek(allUp, allUp);
assert(last.allCardsRevealed === true, 'all cards revealed');
assert(last.phase === 'COMPARING', 'COMPARING after flips');
assert(last.showRibbons === true, 'ribbons in COMPARING');
assert(last.winnerFrameVisible === false, 'no frame in COMPARING');
assert(
  last.handWinnerPanelId === 'bahar',
  'settlement winner Coffee (paid panel), not local hand rank',
);

ctrl.seek(comparingEnd, comparingEnd);
assert(last.phase === 'RESULT', 'RESULT after compare');
assert(last.winnerFrameVisible === true, 'frame on in RESULT after all revealed');

ctrl.seek(resultEnd, resultEnd);
assert(last.phase === 'WINNER_HIGHLIGHT', 'WINNER_HIGHLIGHT');
assert(last.winnerFrameVisible === true, 'frame stays in WINNER_HIGHLIGHT');
assert(
  ctrl.shouldShowGoldenFrame('bahar') === true,
  'golden frame on settlement winner',
);
assert(
  ctrl.shouldShowGoldenFrame('andar') === false,
  'no frame on unpaid hand-eval panel',
);
assert(settle === resultEnd, `settlementAtMs matches resultEnd (${settle})`);

// Stale round ignore while celebrating same timeline
ctrl.onSpinningRound({
  roundId: 'r1',
  settlementWinnerId: 'bahar',
  hands,
  spinningStartedAt: 0,
  now: resultEnd,
});
assert(last.phase === 'WINNER_HIGHLIGHT', 'same round spin ignored');

ctrl.reset(resultEnd + 1000);
assert(last.winnerFrameVisible === false, 'reset hides frame');
assert(last.showRibbons === false, 'reset clears ribbons');
assert(last.allCardsRevealed === false, 'reset clears revealed');

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log('\nAll RoundAnimationController tests passed.');
