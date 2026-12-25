// Gate 1: Independent Reference Model Differential Testing for Hearts / Gong Zhu
// Re-implements core trick rules, pass rotation, and scoring completely independently.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const PC = require('../poker-cards.js');
const C = require('../hearts-core.js');

const refSuit = id => Math.floor(id / 13);
const refFace = id => id % 13;
const refRank = id => (refFace(id) === 0 ? 14 : refFace(id) + 1);

function refTrickWinner(plays) {
  const lead = refSuit(plays[0].card);
  let w = plays[0];
  for (let i = 1; i < plays.length; i++) {
    if (refSuit(plays[i].card) === lead && refRank(plays[i].card) > refRank(w.card)) w = plays[i];
  }
  return w.seat;
}

function refScoreClassic(taken, rules, exposed) {
  const hasExp = c => (exposed || []).some(arr => arr.includes(c));
  const hc = [0, 0, 0, 0], q = [0, 0, 0, 0], j = [0, 0, 0, 0], t = [0, 0, 0, 0];
  for (let s = 0; s < 4; s++) {
    for (const c of taken[s]) {
      if (refSuit(c) === 2) hc[s]++;
      if (c === 50) q[s] = 1;
      if (c === 23) j[s] = 1;
      if (c === 9) t[s] = 1;
    }
  }
  const eQ = rules.gongZhuExpose && hasExp(50) ? 2 : 1;
  const eH = rules.gongZhuExpose && hasExp(26) ? 2 : 1;
  const eJ = rules.gongZhuExpose && hasExp(23) ? 2 : 1;
  const eT = rules.gongZhuExpose && hasExp(9) ? 4 : 2;
  const shooter = [0, 1, 2, 3].find(s => hc[s] === 13 && q[s] === 1);
  const out = [0, 0, 0, 0];
  for (let s = 0; s < 4; s++) {
    let val = 0;
    if (shooter !== undefined && rules.shootRule !== 'none') {
      const m = 13 * eH + 13 * eQ;
      val = rules.shootRule === 'classicAdd26' ? (s === shooter ? 0 : m) : (s === shooter ? -m : 0);
    } else {
      val = hc[s] * eH + q[s] * 13 * eQ;
    }
    if (rules.jackRule === 'omnibus' && j[s]) val -= 10 * eJ;
    if (rules.transformer && t[s]) val *= eT;
    out[s] = val === 0 ? 0 : val;
  }
  return out;
}

function refScoreGongZhu(taken, rules, exposed) {
  const hasExp = c => (exposed || []).some(arr => arr.includes(c));
  const hVal = f => (f === 0 ? -50 : f === 12 ? -40 : f === 11 ? -30 : f === 10 ? -20 : f >= 4 ? -10 : 0);
  const eQ = rules.gongZhuExpose && hasExp(50) ? 2 : 1;
  const eJ = rules.gongZhuExpose && hasExp(23) ? 2 : 1;
  const eH = rules.gongZhuExpose && hasExp(26) ? 2 : 1;
  const eT = rules.gongZhuExpose && hasExp(9) ? 4 : 2;
  const out = [0, 0, 0, 0];
  for (let s = 0; s < 4; s++) {
    const cards = taken[s];
    const hCount = cards.filter(c => refSuit(c) === 2).length;
    const hasQ = cards.includes(50);
    const hasJ = cards.includes(23);
    const hasT = cards.includes(9);
    const grand = hCount === 13 && hasQ && hasJ;
    let hSum = hCount === 13 ? 200 : cards.filter(c => refSuit(c) === 2).reduce((a, c) => a + hVal(refFace(c)), 0);
    hSum *= eH;
    let other = cards.some(c => (refSuit(c) === 2 && hVal(refFace(c)) !== 0) || c === 50 || c === 23);
    let total = hSum + (hasQ ? (grand ? 100 : -100) * eQ : 0) + (hasJ ? 100 * eJ : 0);
    if (rules.transformer && hasT) {
      total = other ? total * eT : (50 * (rules.gongZhuExpose && hasExp(9) ? 2 : 1));
    }
    out[s] = total === 0 ? 0 : total;
  }
  return out;
}

const rng = C.createRng(20261225);
let roundsTested = 0;

// 1. Differential full random games across Classic, Omnibus, Sub26, and Gong Zhu (2000 rounds total!)
const ruleConfigs = [
  C.RULE_PRESETS.classic,
  C.RULE_PRESETS.omnibus,
  Object.assign({}, C.RULE_PRESETS.classic, { shootRule: 'classicSub26', queenBreaksHearts: true }),
  C.RULE_PRESETS.gongzhu,
  Object.assign({}, C.RULE_PRESETS.gongzhu, { passMode: 'rotate', gongZhuExpose: false })
];

for (const cfg of ruleConfigs) {
  for (let g = 0; g < 400; g++) {
    let st = C.createRound({ rules: cfg, roundNum: (g % 4) + 1, rng });
    if (st.phase === 'expose') {
      for (let s = 0; s < 4; s++) {
        const exp = C.EXPOSABLE_CARDS.filter(c => st.hands[s].includes(c) && rng() < 0.4);
        const r = C.submitExpose(st, s, exp);
        assert.equal(r.ok, true);
        st = r.state;
      }
    }
    if (st.phase === 'passing') {
      for (let s = 0; s < 4; s++) {
        const pick = st.hands[s].slice(0, 3);
        const r = C.submitPass(st, s, pick);
        assert.equal(r.ok, true);
        st = r.state;
      }
    }
    assert.equal(st.phase, 'playing');

    let trickCount = 0;
    while (st.phase === 'playing') {
      const seat = st.turn;
      const legal = C.getLegalPlays(st, seat);
      assert.ok(legal.length >= 1);
      // Verify first trick ♣2 rule independently
      if (st.trickNumber === 0 && st.currentTrick.length === 0 && cfg.firstLead === 'club2') {
        assert.deepEqual(legal, [1]);
      }
      const chosen = legal[Math.floor(rng() * legal.length)];
      const res = C.playCard(st, seat, chosen);
      assert.equal(res.ok, true);
      if (res.trickCompleted) {
        assert.equal(res.trickCompleted.winner, refTrickWinner(res.trickCompleted.plays));
        trickCount++;
      }
      st = res.state;
    }
    assert.equal(trickCount, 13);
    assert.equal(st.takenBySeat.reduce((a, b) => a + b.length, 0), 52);

    // Check scoring differential
    const expected = cfg.pigGoatScoring
      ? refScoreGongZhu(st.takenBySeat, cfg, st.exposedBySeat)
      : refScoreClassic(st.takenBySeat, cfg, st.exposedBySeat);
    assert.deepEqual(st.roundScore.deltas, expected);
    // Ensure no -0 anywhere
    for (const v of st.roundScore.deltas) assert.equal(Object.is(v, -0), false);
    roundsTested++;
  }
}

// 2. Explicit edge cases: Shoot the Moon (Classic Add26, Sub26, Omnibus), Gong Zhu full hearts & grand slam & lone ♣10
{
  const allHearts = Array.from({ length: 13 }, (_, i) => 26 + i);
  const sClassic = C.scoreTakenCards([allHearts.concat([50]), [1, 2], [3, 4], [5, 6]], C.RULE_PRESETS.classic);
  assert.deepEqual(sClassic.deltas, [0, 26, 26, 26]);
  assert.equal(sClassic.moonShooter, 0);

  const sSub = C.scoreTakenCards([allHearts.concat([50]), [], [], []], Object.assign({}, C.RULE_PRESETS.classic, { shootRule: 'classicSub26' }));
  assert.deepEqual(sSub.deltas, [-26, 0, 0, 0]);

  const sOmni = C.scoreTakenCards([allHearts.concat([50, 23]), [], [], []], C.RULE_PRESETS.omnibus);
  assert.deepEqual(sOmni.deltas, [-10, 26, 26, 26]);

  const sGzFullH = C.scoreTakenCards([allHearts, [50], [23], [9]], C.RULE_PRESETS.gongzhu, [[], [], [], []]);
  assert.deepEqual(sGzFullH.deltas, [200, -100, 100, 50]);

  const sGzGrand = C.scoreTakenCards([allHearts.concat([50, 23, 9]), [], [], []], C.RULE_PRESETS.gongzhu, [[], [], [], []]);
  assert.deepEqual(sGzGrand.deltas, [800, 0, 0, 0]); // (200+100+100)*2 = 800

  const sGzExposed = C.scoreTakenCards([[50, 9], [23], [], []], C.RULE_PRESETS.gongzhu, [[50], [], [], [9]]);
  // Seat 0: Pig -100 * 2 (exposed ♠Q) * 4 (exposed ♣10) = -800! Seat 1: +100
  assert.deepEqual(sGzExposed.deltas, [-800, 100, 0, 0]);
}

// 3. Rules short-code & all 10 puzzles conservation check
for (const preset of Object.values(C.RULE_PRESETS)) {
  const code = C.encodeRules(preset);
  assert.deepEqual(C.decodeRules(code), C.normalizeRules(preset));
}
for (const pz of C.PUZZLES) {
  const st = C.loadPuzzleState(pz.id);
  assert.ok(st, 'Failed to load puzzle ' + pz.id);
  const all = new Set();
  for (const h of st.hands) for (const c of h) all.add(c);
  for (const p of st.currentTrick) all.add(p.card);
  for (const arr of st.takenBySeat) for (const c of arr) all.add(c);
  assert.equal(all.size, 52, 'Puzzle ' + pz.id + ' must conserve 52 unique cards');
}

// 4. Pass direction verification & HEARTS-RECORD v1 export/import exact replay roundtrip
assert.equal(C.getPassTargetSeat(0, 'left'), 1);
assert.equal(C.getPassTargetSeat(0, 'right'), 3);
assert.equal(C.getPassTargetSeat(0, 'across'), 2);
{
  let st = C.createRound({ rules: C.RULE_PRESETS.classic, roundNum: 1, rng });
  const passFrom0 = st.hands[0].slice(0, 3);
  for (let s = 0; s < 4; s++) st = C.submitPass(st, s, st.hands[s].slice(0, 3)).state;
  for (const c of passFrom0) assert.ok(st.hands[1].includes(c), 'Left pass must deliver seat 0 cards to seat 1');
  while (st.phase === 'playing') {
    const c = C.getLegalPlays(st, st.turn)[0];
    st = C.playCard(st, st.turn, c).state;
  }
  const txt = C.exportRecord(st);
  const imp = C.importRecord(txt);
  assert.equal(imp.ok, true);
  assert.deepEqual(imp.state.roundScore.deltas, st.roundScore.deltas);
}

console.log(`PASS differential: ${roundsTested} random rounds (5 rule profiles), moon/grand-slam/exposed edges, 10 puzzles, HEARTS-RECORD v1 roundtrip OK`);
