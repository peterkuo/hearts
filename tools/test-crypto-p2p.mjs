// Gate 5: Mental Poker 257-bit SRA + Pass SHA-256 Commit-Reveal + P2P Security Adversarial Suite
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const MP = require('../mental-poker.js');
const C = require('../hearts-core.js');
const P2P = require('../p2p-net.js');

// 1. Mental Poker SRA Mode A (4 players x 13 cards = 52 unique cards, zero-trust proof verification)
const proto = MP.runFullProtocol(['s0', 's1', 's2', 's3'], { deckSize: 52, handSize: 13 });
const dealt = proto.dealHands();
const allDealt = [...dealt.s0, ...dealt.s1, ...dealt.s2, ...dealt.s3];
assert.equal(allDealt.length, 52);
assert.equal(new Set(allDealt).size, 52);
assert.equal(dealt.s0.length, 13);

const proof = proto.buildProofBundle();
const vRes = MP.verifyProofBundle(proof);
assert.equal(vRes.ok, true, 'Honest SRA proof must pass verification');

// 2. Tamper detection: alter one card key or shuffle stage -> MUST fail verification!
{
  const badProof = JSON.parse(JSON.stringify(proof));
  const lastDeck = badProof.relockTranscript[badProof.relockTranscript.length - 1];
  lastDeck[0] = lastDeck[1];
  assert.equal(MP.verifyProofBundle(badProof).ok, false, 'Tampered relock deck must fail!');
}
{
  const badProof = JSON.parse(JSON.stringify(proof));
  badProof.participants[1].outerKey.e = '5';
  assert.equal(MP.verifyProofBundle(badProof).ok, false, 'Forged outer key must fail!');
}

// 3. Key handover on voluntary leave (export/import remaining keys cleanly)
{
  const p = proto.participants[2];
  const bundle = MP.exportRemainingKeys(p, [10, 11, 12]);
  const replacement = MP.createParticipantState('ai-takeover', 52);
  MP.importSeatKeys(replacement, bundle);
  assert.equal(replacement.cardKeys[10].d, p.cardKeys[10].d);
}

// 4. Simultaneous Pass Phase SHA-256 Commit-Reveal (FIPS 180-4 vector + tamper test!)
assert.equal(
  C.sha256Hex('abc'),
  'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  'SHA-256 must match FIPS 180-4 test vector'
);
{
  const cards = [50, 39, 12];
  const com = C.createPassCommitment('r-test', 1, cards);
  assert.equal(C.verifyPassCommitment('r-test', 1, cards, com.salt, com.commitment), true);
  assert.equal(C.verifyPassCommitment('r-test', 1, [12, 50, 39], com.salt, com.commitment), true, 'Order-insensitive canonical check');
  assert.equal(C.verifyPassCommitment('r-test', 1, [50, 39, 11], com.salt, com.commitment), false, 'Changed pass card MUST fail!');
  assert.equal(C.verifyPassCommitment('r-test', 2, cards, com.salt, com.commitment), false, 'Wrong seat MUST fail!');
  assert.equal(C.verifyPassCommitment('r-test', 1, cards, 'deadbeef', com.commitment), false, 'Wrong salt MUST fail!');
}

// 5. Spectator envelope sanitization & P2P prefix check
assert.equal(P2P.PEER_PREFIX, 'taione-hrt-');
assert.equal(P2P.MAX_SPECTATORS, 8);
assert.equal(P2P.filterForSpectator({ type: 'pass_reveal_private', cards: [1, 2, 3] }), null);
assert.equal(P2P.filterForSpectator({ type: 'private_hand', cards: [1, 2, 3] }), null);
assert.equal(P2P.filterForSpectator({ type: 'mp_card_key', scope: 'private' }), null);
assert.ok(P2P.filterForSpectator({ type: 'play', seat: 0, card: 1 }));

// 6. Replay guard test
{
  const tx = new P2P.PeerTransport({ mode: 'local', isHost: true, roomCode: 'HT99' });
  const msg = { msgId: 'dup-1', type: 'play', seat: 0, card: 1 };
  assert.equal(tx._markSeen(msg), true);
  assert.equal(tx._markSeen(msg), false, 'Duplicate msgId must be dropped by replay guard');
  tx.close();
}

// 7. Import record duplicate card tamper check (also kills M12!)
{
  let st = C.createRound({ rules: C.RULE_PRESETS.classic, roundNum: 4 });
  const txt = C.exportRecord(st);
  const badTxt = txt.replace(/HAND0:\s*\S+/, 'HAND0: C2').replace(/HAND1:\s*\S+/, 'HAND1: C2');
  assert.equal(C.importRecord(badTxt).ok, false, 'Duplicate cards in imported record must be rejected');
}

console.log('PASS crypto-p2p: SRA 257-bit verified, tamper rejected, SHA-256 commit-reveal OK, spectator zero-leak, replay guard OK');
