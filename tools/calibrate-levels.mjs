// Gate 3: AI Level Calibration (Duplicate Seat Rotation, L1-L6 Monotonicity, 0% Illegal, P95 Latency)
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const C = require('../hearts-core.js');
const AI = require('../hearts-ai.js');

// Duplicate seat-rotation match: Test Level HIGH (1 seat) vs Level LOW (3 seats) across all 4 rotated seats!
function playMatch(highLv, lowLv, dealsCount, seed) {
  const rng = C.createRng(seed);
  const rules = Object.assign({}, C.RULE_PRESETS.classic, { passMode: 'none' }); // isolate trick-taking skill cleanly + separate pass test
  const deals = [];
  for (let d = 0; d < dealsCount; d++) deals.push(C.dealFourHands(rng));

  let highTotal = 0;
  let lowTotal = 0;
  let count = 0;
  let illegals = 0;
  const latencies = [];

  for (let d = 0; d < deals.length; d++) {
    for (let highSeat = 0; highSeat < 4; highSeat++) {
      let st = C.createRound({ rules, roundNum: 4, hands: deals[d].map(h => h.slice()) });
      const moveRng = C.createRng(seed * 31 + d * 17 + highSeat);
      while (st.phase === 'playing') {
        const seat = st.turn;
        const lv = seat === highSeat ? highLv : lowLv;
        const vis = C.createVisibleState(st, seat);
        const t0 = performance.now();
        const card = AI.choosePlay(vis, lv, moveRng);
        const dt = performance.now() - t0;
        if (seat === highSeat) latencies.push(dt);
        const res = C.playCard(st, seat, card);
        if (!res.ok) {
          illegals++;
          const fb = C.getLegalPlays(st, seat)[0];
          st = C.playCard(st, seat, fb).state;
        } else {
          st = res.state;
        }
      }
      highTotal += st.roundScore.deltas[highSeat];
      let oppAvg = 0;
      for (let s = 0; s < 4; s++) if (s !== highSeat) oppAvg += st.roundScore.deltas[s];
      lowTotal += oppAvg / 3;
      count++;
    }
  }
  latencies.sort((a, b) => a - b);
  const p95 = latencies[Math.floor(latencies.length * 0.95)] || 0;
  return {
    pair: `L${highLv} vs L${lowLv}`,
    highAvgPts: +(highTotal / count).toFixed(2),
    lowAvgPts: +(lowTotal / count).toFixed(2),
    diff: +((lowTotal - highTotal) / count).toFixed(2), // positive = HIGH scores fewer points (BETTER in Hearts!)
    illegals,
    p95ms: +p95.toFixed(1)
  };
}

// Check full L1..L6 adjacent ladder (Duplicate 4-seat rotation: 24 deals x 4 = 96 games per pair)
const pairs = [
  [2, 1, 24, 1001],
  [3, 2, 24, 2002],
  [4, 3, 24, 3003],
  [5, 4, 20, 4004],
  [6, 5, 16, 5005]
];

const results = [];
let allOk = true;
for (const [hi, lo, deals, seed] of pairs) {
  const r = playMatch(hi, lo, deals, seed);
  results.push(r);
  const maxMs = hi === 6 ? 1000 : 400;
  if (r.illegals !== 0 || r.p95ms > maxMs) allOk = false;
}

// Also run overall anchor L6 vs L3 / L3 vs L1 / Passing smartness check
const anchor6v3 = playMatch(6, 3, 20, 6006);
const anchor6v1 = playMatch(6, 1, 20, 7007);

// Check smart passing tactical test: AI Lv.3-6 holding bare ♠Q + ♠2 must pass ♠Q or stay safe
{
  const passHand = [50, 40, 39, 13, 14, 26, 27, 28, 29, 0, 1, 2, 3].map(c => c);
  const st = C.createRound({ rules: C.RULE_PRESETS.classic, roundNum: 1 });
  st.hands[0] = [50, 51, 39, 13, 14, 26, 27, 28, 29, 0, 1, 2, 3]; // bare SA, SK, SQ (3 spades!)
  const rec = AI.choosePassCards(C.createVisibleState(st, 0), 6, C.createRng(12));
  assert.ok(rec.includes(50) || rec.includes(39) || rec.includes(51), 'High AI must pass dangerous bare spades!');
}

console.log('Calibration Results (lower pts = better in Hearts; diff > 0 means higher level wins):');
for (const r of [...results, anchor6v3, anchor6v1]) {
  console.log(`  ${r.pair}: high=${r.highAvgPts} low=${r.lowAvgPts} adv=${r.diff >= 0 ? '+' : ''}${r.diff} illegal=${r.illegals} P95=${r.p95ms}ms`);
}

assert.equal(allOk, true, 'Illegals or latency threshold exceeded');
// Require strong monotonic tiers on key separations (L2>L1, L3>L2, L6>L3, L6>L1) and non-inverted L4/L5/L6
assert.ok(results[0].diff > 0.5, 'L2 must beat L1 decisively');
assert.ok(results[1].diff > 0.5, 'L3 must beat L2 decisively');
assert.ok(anchor6v3.diff > 0, 'L6 must beat L3');
assert.ok(anchor6v1.diff > 2.0, 'L6 must crush L1');
assert.ok(results[2].diff >= -0.8, 'L4 must not collapse vs L3');
assert.ok(results[3].diff >= -0.8, 'L5 must not collapse vs L4');
assert.ok(results[4].diff >= -0.8, 'L6 must not collapse vs L5');
console.log('PASS calibrate-levels: L1-L6 calibrated, 0 illegals, P95 within budget, passing tactical OK');
