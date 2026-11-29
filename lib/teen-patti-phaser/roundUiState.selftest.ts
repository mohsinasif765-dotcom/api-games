/**
 * Run: npx --yes tsx lib/teen-patti-phaser/roundUiState.selftest.ts
 */
import { canPlaceBets, deriveRoundUiPhase } from './roundUiState';

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) {
    failed += 1;
    console.error('FAIL:', msg);
  } else {
    console.log('ok:', msg);
  }
}

assert(
  deriveRoundUiPhase({
    round: null,
    countdown: 0,
    spinning: false,
    revealDone: false,
    winnerShown: false,
  }) === 'WAITING',
  'null round → WAITING',
);

assert(
  deriveRoundUiPhase({
    round: { status: 'betting' },
    countdown: 12,
    spinning: false,
    revealDone: false,
    winnerShown: false,
  }) === 'SELECTING',
  'betting + countdown → SELECTING',
);

assert(
  canPlaceBets('SELECTING') === true,
  'can bet while SELECTING',
);

assert(
  deriveRoundUiPhase({
    round: { status: 'betting' },
    countdown: 1,
    spinning: false,
    revealDone: false,
    winnerShown: false,
  }) === 'LOCKED',
  'betting near end → LOCKED',
);

assert(
  canPlaceBets('LOCKED') === false,
  'cannot bet while LOCKED',
);

assert(
  deriveRoundUiPhase({
    round: { status: 'spinning', winner_result: 'tie' },
    countdown: 0,
    spinning: true,
    revealDone: false,
    winnerShown: false,
  }) === 'REVEALING',
  'spinning → REVEALING',
);

assert(
  deriveRoundUiPhase({
    round: { status: 'spinning', winner_result: 'tie' },
    countdown: 0,
    spinning: true,
    revealDone: true,
    winnerShown: false,
    comparingDone: false,
  }) === 'COMPARING',
  'flips done → COMPARING',
);

assert(
  deriveRoundUiPhase({
    round: { status: 'spinning', winner_result: 'tie' },
    countdown: 0,
    spinning: true,
    revealDone: true,
    winnerShown: false,
    comparingDone: true,
  }) === 'RESULT',
  'compare done → RESULT',
);

assert(
  deriveRoundUiPhase({
    round: { status: 'spinning', winner_result: 'tie' },
    countdown: 0,
    spinning: true,
    revealDone: true,
    winnerShown: true,
    comparingDone: true,
  }) === 'WINNER_HIGHLIGHT',
  'highlight → WINNER_HIGHLIGHT',
);

assert(
  deriveRoundUiPhase({
    round: { status: 'betting' },
    countdown: 26,
    spinning: false,
    revealDone: false,
    winnerShown: false,
    celebrationActive: true,
  }) === 'REVEALING',
  'celebration holds REVEALING over next betting timer',
);

assert(
  deriveRoundUiPhase({
    round: { status: 'betting' },
    countdown: 26,
    spinning: false,
    revealDone: true,
    winnerShown: true,
    comparingDone: true,
    celebrationActive: true,
  }) === 'WINNER_HIGHLIGHT',
  'celebration holds WINNER_HIGHLIGHT until cleared',
);

assert(
  deriveRoundUiPhase({
    round: { status: 'betting' },
    countdown: 20,
    spinning: false,
    revealDone: false,
    winnerShown: false,
    animPhase: 'WINNER_HIGHLIGHT',
  }) === 'WINNER_HIGHLIGHT',
  'animPhase overrides derive',
);

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log('\nAll roundUiState tests passed.');
