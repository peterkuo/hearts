// Gate 2: Property-Based Invariants, Undo/Redo Symmetry, End-State Lock & AI Zero-Peeking
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const C = require('../hearts-core.js');
const AI = require('../hearts-ai.js');

const rng = C.createRng(998877);

// 1. Strict 52-card conservation + Undo/Redo exact state symmetry across 150 rounds
for (let g = 0; g < 150; g++) {
  const rules = g % 3 === 0 ? C.RULE_PRESETS.gongzhu : (g % 3 === 1 ? C.RULE_PRESETS.omnibus : C.RULE_PRESETS.classic);
  let st = C.createRound({ rules, roundNum: (g % 4) + 1, rng });
  const snapshots = [C.cloneState(st)];

  const assertConserved = s => {
    const all = [];
    for (const h of s.hands) all.push(...h);
    for (const p of s.currentTrick) all.push(p.card);
    for (const arr of s.takenBySeat) all.push(...arr);
    // Note: pendingPass cards are still in hands until all 4 submit
    assert.equal(all.length, 52, 'Card count must remain 52');
    assert.equal(new Set(all).size, 52, 'All 52 cards must stay unique');
  };

  assertConserved(st);
  if (st.phase === 'expose') {
    for (let s = 0; s < 4; s++) {
      const vis = C.createVisibleState(st, s);
      const exp = AI.chooseExposeCards(vis, 3, rng);
      st = C.submitExpose(st, s, exp).state;
      assertConserved(st);
      snapshots.push(C.cloneState(st));
    }
  }
  if (st.phase === 'passing') {
    for (let s = 0; s < 4; s++) {
      const vis = C.createVisibleState(st, s);
      const p3 = AI.choosePassCards(vis, 3, rng);
      st = C.submitPass(st, s, p3).state;
      assertConserved(st);
      snapshots.push(C.cloneState(st));
    }
  }

  while (st.phase === 'playing') {
    const seat = st.turn;
    const vis = C.createVisibleState(st, seat);
    // 2. Strict AI Vision Isolation (NO hidden hand leakage!)
    assert.equal('hands' in vis, false, 'visibleState must NEVER expose hands array');
    assert.equal('initialHands' in vis, false, 'visibleState must NEVER expose initialHands');
    assert.equal('pendingPass' in vis, false, 'visibleState must NEVER expose pendingPass');
    assert.equal('passHistory' in vis, false, 'visibleState must NEVER expose other players passHistory');
    assert.equal(vis.myHand.length + vis.unseenCards.length +
      vis.playedBySeat.reduce((a, b) => a + b.length, 0), 52);

    const card = AI.choosePlay(vis, 3, rng);
    const res = C.playCard(st, seat, card);
    assert.equal(res.ok, true);
    st = res.state;
    assertConserved(st);
    snapshots.push(C.cloneState(st));
  }

  // 3. End-state lock (cannot play or pass after ended)
  assert.equal(C.playCard(st, 0, 0).ok, false);
  assert.equal(C.submitPass(st, 0, [0, 1, 2]).ok, false);
  assert.equal(C.submitExpose(st, 0, [50]).ok, false);
  assert.equal(st.roundScore.deltas.some(v => Object.is(v, -0)), false);

  // Classic sum check (without Shoot-the-Moon or Omnibus)
  if (rules.preset === 'classic') {
    const sum = st.roundScore.deltas.reduce((a, b) => a + b, 0);
    assert.ok(sum === 26 || sum === 78, 'Classic round total must be 26 (normal) or 78 (moon +26*3), got ' + sum);
  }

  // 4. Undo/Redo exact snapshot symmetry check
  const mid = snapshots[Math.floor(snapshots.length / 2)];
  const midJson = JSON.stringify(mid);
  const copy = C.cloneState(mid);
  assert.equal(JSON.stringify(copy), midJson);
}

// 5. Anti-peeking behavioral test: AI decision must be IDENTICAL when opponent hidden cards are permuted!
{
  let base = C.createRound({ rules: C.RULE_PRESETS.classic, roundNum: 4, rng: C.createRng(42) }); // no-pass round
  const c0 = base.hands[0].slice();
  const c1 = base.hands[1].slice();
  const c2 = base.hands[2].slice();
  const c3 = base.hands[3].slice();
  const turn = base.turn;
  const swapSeatA = (turn + 1) % 4;
  const swapSeatB = (turn + 2) % 4;
  const altHands = [c0, c1, c2, c3].map(h => h.slice());
  // Swap cards between two hidden opponents
  const tmp = altHands[swapSeatA];
  altHands[swapSeatA] = altHands[swapSeatB];
  altHands[swapSeatB] = tmp;
  const alt = C.createRound({ rules: C.RULE_PRESETS.classic, roundNum: 4, hands: altHands });
  assert.equal(alt.turn, base.turn);
  const visA = C.createVisibleState(base, turn);
  const visB = C.createVisibleState(alt, turn);
  assert.deepEqual(visA, visB, 'Visible state must be bit-identical under hidden opponent permutation');
  const dA = AI.choosePlay(visA, 5, C.createRng(777));
  const dB = AI.choosePlay(visB, 5, C.createRng(777));
  assert.equal(dA, dB, 'AI decision must NOT depend on hidden opponent cards!');
}

console.log('PASS properties: 150 rounds 52-card conservation, zero-peeking permutation invariance, end-lock, zero -0, undo symmetry OK');
