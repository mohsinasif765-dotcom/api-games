/**
 * Run: npx --yes tsx lib/teen-patti-phaser/cards/handEvaluator.selftest.ts
 */
import {
  assertUniqueCards,
  dealHandsForPanels,
  type PlayingCard,
} from './deck';
import {
  compareHands,
  evaluateHand,
  pickWinningPanelId,
} from './handEvaluator';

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

// Categories + display labels
assert(evaluateHand([c('A', 'H'), c('A', 'D'), c('A', 'S')]).category === 'Trail', 'Trail');
assert(
  evaluateHand([c('A', 'H'), c('A', 'D'), c('A', 'S')]).label === 'Three of a Kind',
  'Three of a Kind label',
);
assert(
  evaluateHand([c('A', 'H'), c('K', 'H'), c('Q', 'H')]).category === 'Pure Sequence',
  'Pure Sequence AKQ',
);
assert(
  evaluateHand([c('A', 'H'), c('K', 'H'), c('Q', 'H')]).label === 'Flush Straight',
  'Flush Straight label',
);
assert(
  evaluateHand([c('A', 'H'), c('2', 'H'), c('3', 'H')]).category === 'Pure Sequence',
  'Pure Sequence wheel flush',
);
assert(
  evaluateHand([c('A', 'H'), c('K', 'D'), c('Q', 'S')]).category === 'Sequence',
  'Sequence AKQ',
);
assert(
  evaluateHand([c('A', 'H'), c('K', 'D'), c('Q', 'S')]).label === 'Straight',
  'Straight label',
);
assert(
  evaluateHand([c('A', 'H'), c('2', 'D'), c('3', 'S')]).category === 'Sequence',
  'Sequence wheel',
);
assert(
  evaluateHand([c('A', 'H'), c('9', 'H'), c('2', 'H')]).category === 'Color',
  'Color',
);
assert(
  evaluateHand([c('A', 'H'), c('9', 'H'), c('2', 'H')]).label === 'Flush',
  'Flush label',
);
assert(
  evaluateHand([c('K', 'H'), c('K', 'D'), c('2', 'S')]).category === 'Pair',
  'Pair',
);
assert(
  evaluateHand([c('A', 'H'), c('K', 'D'), c('9', 'S')]).category === 'High Card',
  'High Card',
);
assert(
  evaluateHand([c('A', 'H'), c('K', 'D'), c('9', 'S')]).label === 'High Card',
  'High Card label',
);

// Ordering
assert(
  compareHands(
    [c('A', 'H'), c('A', 'D'), c('A', 'S')],
    [c('K', 'H'), c('K', 'D'), c('K', 'S')],
  ) > 0,
  'higher Trail wins',
);
assert(
  compareHands(
    [c('A', 'H'), c('K', 'H'), c('Q', 'H')],
    [c('A', 'D'), c('K', 'S'), c('Q', 'C')],
  ) > 0,
  'Flush Straight beats Straight',
);
assert(
  compareHands(
    [c('A', 'H'), c('K', 'D'), c('Q', 'S')],
    [c('A', 'C'), c('2', 'H'), c('3', 'D')],
  ) > 0,
  'AKQ sequence beats A23 wheel',
);
assert(
  compareHands(
    [c('K', 'H'), c('Q', 'D'), c('J', 'S')],
    [c('A', 'C'), c('2', 'H'), c('3', 'D')],
  ) > 0,
  'KQJ beats A23',
);
assert(
  compareHands(
    [c('5', 'H'), c('6', 'D'), c('7', 'S')],
    [c('A', 'H'), c('9', 'H'), c('2', 'H')],
  ) > 0,
  'Straight beats Flush',
);
assert(
  compareHands(
    [c('A', 'H'), c('A', 'D'), c('A', 'S')],
    [c('A', 'C'), c('K', 'C'), c('Q', 'C')],
  ) > 0,
  'Three of a Kind beats Flush Straight',
);
assert(
  compareHands(
    [c('K', 'H'), c('K', 'D'), c('2', 'S')],
    [c('A', 'H'), c('K', 'D'), c('9', 'S')],
  ) > 0,
  'Pair defeats High Card',
);
assert(
  compareHands(
    [c('K', 'H'), c('K', 'D'), c('A', 'S')],
    [c('K', 'C'), c('K', 'S'), c('2', 'H')],
  ) > 0,
  'Pair kicker Ace > 2',
);
assert(
  compareHands(
    [c('A', 'H'), c('K', 'D'), c('9', 'S')],
    [c('A', 'C'), c('K', 'S'), c('8', 'H')],
  ) > 0,
  'High card kicker',
);

// Suit priority Spades > Hearts > Clubs > Diamonds
assert(
  compareHands(
    [c('A', 'S'), c('K', 'D'), c('9', 'C')],
    [c('A', 'H'), c('K', 'C'), c('9', 'D')],
  ) > 0,
  'same high cards — Spade Ace beats Heart Ace',
);
assert(
  compareHands(
    [c('K', 'S'), c('K', 'H'), c('2', 'D')],
    [c('K', 'C'), c('K', 'D'), c('2', 'H')],
  ) > 0,
  'same pair — higher suits win',
);

// Dead heat (identical ranks + suits impossible with unique deck; equal after full compare)
assert(
  compareHands(
    [c('A', 'S'), c('K', 'H'), c('9', 'D')],
    [c('A', 'S'), c('K', 'H'), c('9', 'D')],
  ) === 0,
  'identical hands tie',
);

const ice = [c('A', 'S'), c('A', 'H'), c('A', 'D')];
const coffee = [c('K', 'S'), c('Q', 'H'), c('J', 'D')];
const cake = [c('9', 'S'), c('5', 'H'), c('2', 'D')];
assert(
  pickWinningPanelId(
    { andar: ice, bahar: coffee, tie: cake },
    ['andar', 'bahar', 'tie'],
  ) === 'andar',
  'winner Ice Cream (Trail)',
);
assert(
  pickWinningPanelId(
    { andar: cake, bahar: ice, tie: coffee },
    ['andar', 'bahar', 'tie'],
  ) === 'bahar',
  'winner Coffee',
);
assert(
  pickWinningPanelId(
    { andar: cake, bahar: coffee, tie: ice },
    ['andar', 'bahar', 'tie'],
  ) === 'tie',
  'winner Cake',
);

// Equal top category dead heat → null
assert(
  pickWinningPanelId(
    {
      andar: [c('A', 'S'), c('K', 'H'), c('9', 'D')],
      bahar: [c('A', 'S'), c('K', 'H'), c('9', 'D')],
      tie: [c('2', 'C'), c('3', 'H'), c('5', 'D')],
    },
    ['andar', 'bahar', 'tie'],
  ) === null,
  'dead heat top → null winner',
);

for (let i = 0; i < 40; i++) {
  const hands = dealHandsForPanels(['andar', 'bahar', 'tie'], `round-${i}`);
  assert(assertUniqueCards(hands), `unique cards round-${i}`);
  for (const id of ['andar', 'bahar', 'tie']) {
    assert(hands[id].length === 3, `3 cards ${id} round-${i}`);
  }
}

const a = dealHandsForPanels(['andar', 'bahar', 'tie'], 'same-seed');
const b = dealHandsForPanels(['andar', 'bahar', 'tie'], 'same-seed');
assert(
  JSON.stringify(a) === JSON.stringify(b),
  'deterministic deal for same seed',
);

if (failed) {
  console.error(`\n${failed} assertion(s) failed`);
  process.exit(1);
}
console.log('\nAll hand evaluator tests passed.');
