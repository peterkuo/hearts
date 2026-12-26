// 1,000-game headless state-machine & invariant stress test (uses webapp-kit shared-invariants.mjs)
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Invariants, runStressTest } from '../../webapp-kit/tools/shared-invariants.mjs';

const require = createRequire(import.meta.url);
const C = require('../hearts-core.js');
const AI = require('../hearts-ai.js');
const P2P = require('../p2p-net.js');

const RULE_PROFILES = [
  C.RULE_PRESETS.classic,
  C.RULE_PRESETS.omnibus,
  C.RULE_PRESETS.gongzhu,
  Object.assign({}, C.RULE_PRESETS.classic, { shootRule: 'classicSub26', queenBreaksHearts: true }),
  Object.assign({}, C.RULE_PRESETS.gongzhu, { passMode: 'rotate' })
];

const STRICT_SECRET_KEYS = [
  'hands', 'initialHands', 'pendingPass', 'passHistory', 'passCommitments',
  'holeCards', 'hand', 'seed', 'deck', 'wall', 'stock', 'uraInd', 'rinshan', 'swapSelected'
];

const totalCardsInPlay = (st) => {
  let total = st.currentTrick.length;
  for (let s = 0; s < 4; s++) total += st.hands[s].length + st.takenBySeat[s].length;
  return total;
};

let lastEndedSample = null;

const adapter = {
  createGame(seed) {
    const rng = C.createRng(seed);
    const rules = RULE_PROFILES[seed % RULE_PROFILES.length];
    return C.createRound({
      rules,
      roundNum: (seed % 4) + 1,
      roundId: `stress-${seed}`,
      rng
    });
  },

  getTotalResources: totalCardsInPlay,

  isGameOver(state) {
    return state.phase === 'ended';
  },

  getCurrentActor(state) {
    if (state.phase === 'expose') {
      const s = state.exposeSubmitted.indexOf(false);
      return s >= 0 ? s : 0;
    }
    if (state.phase === 'passing') {
      const s = state.pendingPass.findIndex(p => !Array.isArray(p));
      return s >= 0 ? s : 0;
    }
    return state.turn;
  },

  generateRandomAction(state, actorId, seed) {
    const rng = C.createRng(seed);
    if (state.phase === 'expose') {
      const cards = C.EXPOSABLE_CARDS.filter(c => state.hands[actorId].includes(c) && rng() < 0.5);
      return { type: 'expose', seat: actorId, cards, controllerEpoch: state.controllerEpoch };
    }
    if (state.phase === 'passing') {
      const h = state.hands[actorId];
      const offset = Math.floor(rng() * h.length);
      const cards = [h[offset % h.length], h[(offset + 1) % h.length], h[(offset + 2) % h.length]];
      return { type: 'pass', seat: actorId, cards, controllerEpoch: state.controllerEpoch };
    }
    const legal = C.getLegalPlays(state, actorId);
    assert.ok(legal.length > 0, `No legal plays for seat ${actorId} in playing phase`);
    const card = legal[Math.floor(rng() * legal.length)];
    return { type: 'play', seat: actorId, card, controllerEpoch: state.controllerEpoch };
  },

  applyAction(state, action) {
    const res = C.applyAction(state, action);
    if (!res.ok) {
      throw new Error(`Unexpected rejected action ${JSON.stringify(action)}: ${res.error}`);
    }
    return res.state;
  },

  simulateReconnectTakeover(state, actorId) {
    const oldEpoch = state.controllerEpoch;
    const oldSeq = state.seq;
    const taken = C.applyAction(state, {
      type: 'reconnectTakeover',
      reqId: `recon_${oldSeq}_${actorId}`
    });
    assert.equal(taken.ok, true);
    assert.equal(taken.state.controllerEpoch, oldEpoch + 1);
    assert.equal(taken.state.seq, oldSeq + 1);

    // Verify a late action carrying the stale pre-reconnect controllerEpoch is silently discarded
    const nextActor = adapter.getCurrentActor(taken.state);
    const dummy = taken.state.phase === 'ended'
      ? { type: 'play', seat: 0, card: 0 }
      : adapter.generateRandomAction(taken.state, nextActor, oldSeq + 999);
    const stale = C.applyAction(taken.state, {
      ...dummy,
      controllerEpoch: oldEpoch,
      reqId: `stale_epoch_${oldSeq}_${actorId}`
    });
    assert.equal(stale.ok, true);
    assert.equal(stale.staleEpoch, true);
    assert.equal(JSON.stringify(stale.state), JSON.stringify(taken.state));
    return taken.state;
  },

  serialize(state) {
    return JSON.stringify(state);
  },

  deserialize(raw) {
    return JSON.parse(raw);
  },

  sanitizeStateForPlayer(state, actorId) {
    const vis = C.sanitizeStateForPlayer(state, actorId);
    // Strict side-channel checks beyond key-name scanning
    const ownSet = new Set(state.hands[actorId]);
    assert.equal(vis.myHand.length, ownSet.size);
    for (const c of vis.myHand) assert.equal(ownSet.has(c), true);
    const seen = new Set(vis.myHand);
    for (const p of vis.currentTrick) seen.add(p.card);
    for (const arr of vis.playedBySeat) for (const c of arr) seen.add(c);
    assert.equal(vis.unseenCards.length + seen.size, 52);
    for (const c of vis.unseenCards) assert.equal(seen.has(c), false);
    return vis;
  },

  deriveUIState(state, actorId) {
    const vis = C.sanitizeStateForPlayer(state, actorId);
    const legal = state.phase === 'playing' && state.turn === actorId
      ? C.getLegalPlays(state, actorId)
      : [];
    const liveScore = C.scoreTakenCards(state.takenBySeat, state.rules, state.exposedBySeat);
    return { phase: vis.phase, handCount: vis.myHand.length, legalCount: legal.length, deltas: liveScore.deltas };
  },

  checkCustomInvariants(state, expectedTotal) {
    assert.equal(expectedTotal, 52);
    const uniqueCards = new Set();
    for (let s = 0; s < 4; s++) {
      for (const c of state.hands[s]) {
        assert.equal(uniqueCards.has(c), false, `Duplicate card ${c} in hand ${s}`);
        uniqueCards.add(c);
      }
      for (const c of state.takenBySeat[s]) {
        assert.equal(uniqueCards.has(c), false, `Duplicate card ${c} in takenBySeat ${s}`);
        uniqueCards.add(c);
      }
    }
    for (const p of state.currentTrick) {
      assert.equal(uniqueCards.has(p.card), false, `Duplicate card ${p.card} in currentTrick`);
      uniqueCards.add(p.card);
    }
    assert.equal(uniqueCards.size, 52, `Expected 52 unique cards, got ${uniqueCards.size}`);

    const playedFlat = state.playedBySeat.flat();
    const tableCount = state.currentTrick.length + state.takenBySeat.reduce((sum, a) => sum + a.length, 0);
    assert.equal(playedFlat.length, tableCount, 'playedBySeat count must equal currentTrick + takenBySeat');
    assert.equal(new Set(playedFlat).size, playedFlat.length, 'playedBySeat must contain no duplicates');

    if (state.phase === 'ended') {
      assert.ok(state.roundScore, 'Ended round must have roundScore');
      assert.equal(state.roundScore.deltas.length, 4);
      for (const d of state.roundScore.deltas) {
        assert.equal(Number.isInteger(d), true, `Non-integer delta: ${d}`);
        assert.equal(Object.is(d, -0), false, 'Delta must never be -0');
      }
      const sum = state.roundScore.deltas.reduce((a, b) => a + b, 0);
      if (state.rules.preset === 'classic' && !state.rules.gongZhuExpose && !state.rules.transformer) {
        const validSums = state.rules.shootRule === 'classicSub26' ? [26, -26] : [26, 78];
        assert.ok(validSums.includes(sum), `Unexpected classic score sum ${sum}`);
      } else if (state.rules.preset === 'omnibus' && !state.rules.gongZhuExpose && !state.rules.transformer) {
        assert.ok([16, 68].includes(sum), `Unexpected omnibus score sum ${sum}`);
      }
      lastEndedSample = C.cloneState(state);
    }
  },

  cleanup() {
    // No persistent timers or references retained between stress rounds
  }
};

runStressTest(adapter, {
  games: 1000,
  maxActionsPerGame: 120,
  baseSeed: 42,
  allowedStates: ['expose', 'passing', 'playing', 'ended'],
  allowNegativeChips: true,
  maxHeapGrowthMB: 50,
  secretKeys: STRICT_SECRET_KEYS,
  label: 'hearts'
});

// Additional targeted contract checks (KNOWN_BUGS #13, #15, #17, puzzles & P2P spectator filtering)
{
  // 1. Ended-state idempotency, stale seq, and stale controllerEpoch must precede ended guard
  assert.ok(lastEndedSample);
  const ended = lastEndedSample;
  const endedJson = JSON.stringify(ended);
  const lastReq = ended.processedReqIds[ended.processedReqIds.length - 1];
  const dupEnd = C.applyAction(ended, { type: 'play', seat: 0, card: 0, reqId: lastReq });
  assert.equal(dupEnd.ok, true);
  assert.equal(dupEnd.duplicate, true);
  assert.equal(JSON.stringify(dupEnd.state), endedJson);

  const staleSeqEnd = C.applyAction(ended, { type: 'play', seat: 0, card: 0, seq: Math.max(0, ended.seq - 1) });
  assert.equal(staleSeqEnd.ok, true);
  assert.equal(staleSeqEnd.stale, true);
  assert.equal(JSON.stringify(staleSeqEnd.state), endedJson);

  const nanSeqEnd = C.applyAction(ended, { type: 'play', seat: 0, card: 0, seq: Number.NaN });
  assert.equal(nanSeqEnd.ok, true);
  assert.equal(nanSeqEnd.stale, true);

  const staleEpEnd = C.applyAction(ended, { type: 'play', seat: 0, card: 0, controllerEpoch: ended.controllerEpoch - 1 });
  assert.equal(staleEpEnd.ok, true);
  assert.equal(staleEpEnd.staleEpoch, true);

  // Fresh legal action after ended must be rejected
  assert.equal(C.playCard(ended, 0, 0).ok, false);
  assert.equal(C.submitPass(ended, 0, [0, 1, 2]).ok, false);
  assert.equal(C.submitExpose(ended, 0, [50]).ok, false);

  // 2. Invalid seats & duplicate expose guards
  const gz = C.createRound({ rules: C.RULE_PRESETS.gongzhu, roundNum: 1, roundId: 'edge-gz', rng: C.createRng(7) });
  assert.equal(C.submitExpose(gz, Number.NaN, []).ok, false);
  assert.equal(C.submitExpose(gz, -1, []).ok, false);
  assert.equal(C.submitExpose(gz, 4, []).ok, false);
  assert.equal(C.submitExpose(gz, 0, 'bad').ok, false);
  const expOnce = C.submitExpose(gz, 0, []);
  assert.equal(expOnce.ok, true);
  assert.equal(C.submitExpose(expOnce.state, 0, []).ok, false);

  const cl = C.createRound({ rules: C.RULE_PRESETS.classic, roundNum: 1, roundId: 'edge-cl', rng: C.createRng(8) });
  assert.equal(C.submitPass(cl, Number.NaN, cl.hands[0].slice(0, 3)).ok, false);
  assert.equal(C.submitPass(cl, 1.5, cl.hands[1].slice(0, 3)).ok, false);
  assert.equal(C.playCard(cl, Number.NaN, 1).ok, false);

  // Invalid lastWinnerSeat clamped safely to 0..3
  const clampSt = C.createRound({ rules: C.RULE_PRESETS.classic, roundNum: 4, lastWinnerSeat: Number.POSITIVE_INFINITY, rng: C.createRng(9) });
  assert.ok(clampSt.lastWinnerSeat >= 0 && clampSt.lastWinnerSeat <= 3);

  // 3. Puzzle state JSON symmetry
  for (const pz of C.PUZZLES) {
    const st = C.loadPuzzleState(pz.id);
    Invariants.checkSerializationSymmetry(st, JSON.stringify, JSON.parse);
    assert.deepEqual(C.cloneState(st), st);
  }

  // 4. Spectator envelope isolation (including player-only undo prompts)
  for (const type of ['pass_reveal_private', 'pass_received', 'private_hand', 'seat_assign', 'undo_req', 'undo_resp', 'mp_hand_private', 'mp_key_handover']) {
    assert.equal(P2P.filterForSpectator({ type, seat: 1, cards: [1, 2, 3] }), null, `Spectator must not receive ${type}`);
  }
  assert.equal(P2P.filterForSpectator({ type: 'mp_card_key', scope: 'private' }), null);
  assert.ok(P2P.filterForSpectator({ type: 'play', seat: 0, card: 1 }));

  // 5. AI visible-state isolation sanity check
  const sampleRound = C.createRound({ rules: C.RULE_PRESETS.classic, roundNum: 4, roundId: 'ai-iso', rng: C.createRng(123) });
  const vis = C.sanitizeStateForPlayer(sampleRound, sampleRound.turn);
  Invariants.checkInfoIsolation(vis, sampleRound.turn, STRICT_SECRET_KEYS);
  const chosen = AI.choosePlay(vis, 3, C.createRng(321));
  assert.ok(C.getLegalPlays(sampleRound, sampleRound.turn).includes(chosen));
}
