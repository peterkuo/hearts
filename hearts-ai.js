/*
 * Hearts / Gong Zhu AI Engine (Lv.1–Lv.6) & Real-Time Evaluation ("◎ Eval").
 * STRICT INFORMATION ISOLATION: consumes ONLY visibleState (own hand + public table + inferred voids).
 * Uses:
 *   - Smart passing (short-suit creation, spade high-card safety, Shoot-the-Moon retention)
 *   - Void-constrained CRN (Common Random Numbers) determinization sampling
 *   - Active Shoot-the-Moon defense & offense
 *   - Exact endgame search (<= 3 remaining cards per seat)
 *   - Opponent-level calibrated evaluation
 * Zero external dependencies. MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const C = root.HeartsCore || (typeof require !== 'undefined' ? require('./hearts-core.js') : null);
  const {
    CARD_CLUB2, CARD_CLUB10, CARD_DIAMD_J, CARD_HEART_A, CARD_SPADE_A, CARD_SPADE_Q, CARD_SPADE_K,
    suitOf, faceOf, rankVal, nz, isLowScoreWins, gongZhuHeartPoint, trickWinner,
    scoreTakenCards, getLegalPlaysFromView, createRng
  } = C;

  // Deterministic card value utility (negative = undesirable in Classic; positive = desirable in Gong Zhu)
  function cardBadnessClassic(card, rules) {
    if (card === CARD_SPADE_Q) return 13;
    if (suitOf(card) === 2) return 1;
    if (rules && rules.jackRule === 'omnibus' && card === CARD_DIAMD_J) return -10;
    return 0;
  }

  function trickPointValueForSeat(trickCards, rules) {
    if (!rules.pigGoatScoring) {
      let pts = 0;
      for (const c of trickCards) pts += cardBadnessClassic(c, rules);
      return pts; // lower is better
    }
    let pts = 0;
    let hasT = false;
    for (const c of trickCards) {
      if (c === CARD_SPADE_Q) pts -= 100;
      else if (c === CARD_DIAMD_J) pts += 100;
      else if (c === CARD_CLUB10 && rules.transformer) hasT = true;
      else if (suitOf(c) === 2) pts += gongZhuHeartPoint(faceOf(c));
    }
    if (hasT) pts = pts === 0 ? 50 : pts * 2;
    return pts; // higher is better
  }

  // Convert raw round score to a unified "utility for `seat`" where HIGHER IS ALWAYS BETTER
  function seatScoreUtility(deltas, seat, rules) {
    const mine = deltas[seat];
    let avgOpp = 0;
    for (let s = 0; s < 4; s++) if (s !== seat) avgOpp += deltas[s];
    avgOpp /= 3;
    if (isLowScoreWins(rules)) {
      return (avgOpp - mine) * 0.35 - mine;
    }
    return mine - avgOpp * 0.25;
  }

  // Detect any opponent threatening to Shoot the Moon (classic) or sweep hearts (gongzhu)
  function detectMoonThreat(vis) {
    const r = vis.rules;
    const hTaken = [0, 0, 0, 0];
    const qTaken = [false, false, false, false];
    let totalHTaken = 0;
    for (let s = 0; s < 4; s++) {
      for (const c of (vis.takenBySeat[s] || [])) {
        if (suitOf(c) === 2) { hTaken[s]++; totalHTaken++; }
        if (c === CARD_SPADE_Q) qTaken[s] = true;
      }
    }
    if (totalHTaken < 4) return -1;
    let holders = 0;
    let leader = -1;
    for (let s = 0; s < 4; s++) {
      if (hTaken[s] > 0) { holders++; leader = s; }
    }
    if (holders === 1 && leader !== vis.seat) {
      if (!r.pigGoatScoring && (hTaken[leader] >= 5 || (hTaken[leader] >= 4 && qTaken[leader]))) return leader;
      if (r.pigGoatScoring && hTaken[leader] >= 5) return leader;
    }
    return -1;
  }

  // Detect whether self has realistic Shoot-the-Moon offense potential
  function hasMoonAmbition(vis) {
    const r = vis.rules;
    if (r.shootRule === 'none' && !r.pigGoatScoring) return false;
    const myH = vis.myHand.filter(c => suitOf(c) === 2);
    let myTakenH = 0;
    let oppTakenH = 0;
    for (let s = 0; s < 4; s++) {
      for (const c of (vis.takenBySeat[s] || [])) {
        if (suitOf(c) === 2) {
          if (s === vis.seat) myTakenH++;
          else oppTakenH++;
        }
      }
    }
    if (oppTakenH > 0) return false; // already broken!
    if (myTakenH >= 4 && myH.length >= 3) {
      const highH = myH.filter(c => rankVal(c) >= 11).length;
      if (highH >= 2) return true;
    }
    if (vis.phase === 'passing' || vis.trickNumber <= 1) {
      const highAll = vis.myHand.filter(c => rankVal(c) >= 12).length;
      const highH = myH.filter(c => rankVal(c) >= 12).length;
      if (myH.length >= 6 && highH >= 3 && highAll >= 5) return true;
    }
    return false;
  }

  // --- Expose decision (Taiwan Gong Zhu) ---
  function chooseExposeCards(vis, level, rng) {
    if (!vis.rules.gongZhuExpose) return [];
    const hand = vis.myHand;
    const lv = Math.max(1, Math.min(6, Number(level) || 3));
    if (lv <= 1) {
      const rand = rng || Math.random;
      return hand.filter(c => C.EXPOSABLE_CARDS.includes(c) && rand() < 0.25);
    }
    const out = [];
    // Expose ♦J (Goat) if backed by ♦A or ♦K or >= 4 diamonds
    if (hand.includes(CARD_DIAMD_J)) {
      const ds = hand.filter(c => suitOf(c) === 1);
      const hasCover = ds.includes(13) || ds.includes(25) || ds.length >= 4;
      if (hasCover) out.push(CARD_DIAMD_J);
    }
    // Expose ♥A only with very strong heart length (>= 6 hearts)
    if (hand.includes(CARD_HEART_A) && lv >= 3) {
      const hs = hand.filter(c => suitOf(c) === 2);
      if (hs.length >= 6) out.push(CARD_HEART_A);
    }
    // Expose ♣10 only if no pig and very safe low hearts
    if (hand.includes(CARD_CLUB10) && lv >= 4 && !hand.includes(CARD_SPADE_Q)) {
      const hs = hand.filter(c => suitOf(c) === 2 && rankVal(c) >= 11);
      if (hs.length === 0 && hand.includes(CARD_DIAMD_J)) out.push(CARD_CLUB10);
    }
    return out;
  }

  // --- Smart Passing Strategy (3 cards) ---
  function scorePassCard(card, hand, rules, moonMode) {
    const s = suitOf(card);
    const rv = rankVal(card);
    const bySuit = [[], [], [], []];
    for (const c of hand) bySuit[suitOf(c)].push(c);
    const len = bySuit[s].length;

    if (moonMode) {
      // Keep hearts and high spade/club/diamond controllers; pass low off-suit cards
      if (s === 2) return -100 + rv;
      if (rv >= 13) return -60;
      return 30 - rv + (len <= 2 ? 12 : 0);
    }

    let danger = 0;
    // Classic Hearts / Omnibus
    if (!rules.pigGoatScoring) {
      if (card === CARD_SPADE_Q) {
        danger += bySuit[3].length <= 3 ? 95 : bySuit[3].length <= 4 ? 50 : 12;
      } else if (card === CARD_SPADE_A || card === CARD_SPADE_K) {
        danger += bySuit[3].length <= 3 ? 88 : bySuit[3].length <= 4 ? 42 : 10;
      } else if (s === 2) {
        danger += rv * 3.4; // pass high hearts!
        if (len <= 2) danger += 18;
      } else if (rules.jackRule === 'omnibus' && card === CARD_DIAMD_J) {
        danger -= 45; // KEEP omnibus ♦J!
      } else if (card === CARD_CLUB2) {
        danger += 16; // passing ♣2 avoids opening lead if desired, or keeps void
      } else {
        // Creating a void in Clubs or Diamonds is super valuable!
        if (len === 1) danger += 34 + rv * 1.1;
        else if (len === 2) danger += 22 + rv * 1.2;
        else if (len === 3) danger += 12 + rv * 1.3;
        else danger += rv * 1.5;
        if (s === 3 && rv <= 11) danger -= 25; // keep low spades to guard against ♠Q
      }
    } else {
      // Gong Zhu passing (rare variant)
      if (card === CARD_SPADE_Q) danger += 95;
      else if (card === CARD_DIAMD_J) danger -= 100;
      else if (card === CARD_CLUB10 && rules.transformer) danger += 38;
      else if (s === 2) danger += Math.abs(gongZhuHeartPoint(faceOf(card))) * 1.8;
      else danger += rv * 1.8 + (len <= 2 ? 20 : 0);
    }
    return danger;
  }

  function choosePassCards(vis, level, rng) {
    const hand = vis.myHand.slice();
    if (hand.length <= 3) return hand;
    const lv = Math.max(1, Math.min(6, Number(level) || 3));
    const rand = rng || Math.random;

    if (lv <= 1) {
      // Mostly random with tiny high-card nudge
      const scored = hand.map(c => ({ c, s: rankVal(c) * 0.4 + rand() * 35 }));
      scored.sort((a, b) => b.s - a.s);
      return scored.slice(0, 3).map(x => x.c);
    }

    const moonMode = lv >= 5 && hasMoonAmbition(vis);
    const noise = lv === 2 ? 14 : lv === 3 ? 3 : 0;

    // Greedy sequential void-aware evaluation (reevaluates suit lengths after removing each card!)
    const picked = [];
    let rem = hand.slice();
    for (let k = 0; k < 3; k++) {
      let bestCard = rem[0];
      let bestVal = -Infinity;
      for (const c of rem) {
        let val = scorePassCard(c, rem, vis.rules, moonMode);
        if (noise > 0) val += (rand() - 0.5) * noise * 2;
        if (val > bestVal) { bestVal = val; bestCard = c; }
      }
      picked.push(bestCard);
      rem = rem.filter(c => c !== bestCard);
    }
    return picked;
  }

  // --- Tactical Heuristic Play Score (used by L1–L3 and CRN Rollouts) ---
  function heuristicPlayUtility(vis, card, level, rng) {
    const r = vis.rules;
    const trick = vis.currentTrick;
    const hand = vis.myHand;
    const cSuit = suitOf(card);
    const cRank = rankVal(card);
    const lv = level || 3;
    const queenPlayed = vis.unseenCards ? !vis.unseenCards.includes(CARD_SPADE_Q) : false;
    const jackPlayed = vis.unseenCards ? !vis.unseenCards.includes(CARD_DIAMD_J) : false;
    const suitCounts = [0, 0, 0, 0];
    for (const h of hand) suitCounts[suitOf(h)]++;

    const moonThreat = lv >= 3 ? detectMoonThreat(vis) : -1;
    const moonSelf = lv >= 5 && hasMoonAmbition(vis);

    const rand = rng || Math.random;
    let util = 0;

    if (trick.length === 0) {
      // LEADING a trick
      if (moonSelf) {
        // Lead high spades/clubs/diamonds or high hearts to keep control
        util += cRank * 1.6 + (cSuit === 2 ? 12 : 0);
        return util;
      }
      if (!r.pigGoatScoring) {
        // Avoid leading high hearts unless forcing low
        if (cSuit === 2) util -= cRank * 2.1;
        // Never lead ♠Q/K/A unnecessarily if Queen is still unseen!
        if (!queenPlayed && cSuit === 3) {
          if (card === CARD_SPADE_Q) util -= 120;
          else if (cRank >= 13) util -= 48; // flush risk!
          else util += 14 - cRank; // safe low spade pulls out ♠Q from opponents!
        } else if (cSuit === 3) {
          util += 18 - cRank;
        } else if (cSuit === 1 && r.jackRule === 'omnibus' && !jackPlayed) {
          if (card === CARD_DIAMD_J) util -= 18;
          else util += (cRank <= 10 ? 6 : 12) - cRank * 0.5;
        } else {
          // Prefer leading low card from short or safe suit
          util += 16 - cRank;
          if (suitCounts[cSuit] === 1 && cRank <= 10) util += 8;
        }
        // If moon threat active, lead high heart if safe? No, keep hearts to capture!
        if (moonThreat >= 0 && cSuit === 2 && cRank >= 11) util += 10;
      } else {
        // Gong Zhu leading
        if (card === CARD_SPADE_Q) util -= 140;
        else if (card === CARD_CLUB10 && r.transformer) util -= 60;
        else if (cSuit === 1 && !jackPlayed) {
          if (card === CARD_DIAMD_J) util += (hand.includes(13) || hand.includes(25) ? 4 : -45);
          else util += cRank >= 13 ? 35 : (10 - cRank); // hunt the goat with D A/K!
        } else if (cSuit === 3 && !queenPlayed) {
          util += cRank >= 13 ? -55 : (18 - cRank);
        } else if (cSuit === 2) {
          util -= Math.abs(gongZhuHeartPoint(faceOf(card))) * 1.4;
        } else {
          util += 15 - cRank;
        }
      }
      return util;
    }

    // FOLLOWING / SLOUGHING
    const leadSuit = suitOf(trick[0].card);
    const highestLead = Math.max(...trick.filter(p => suitOf(p.card) === leadSuit).map(p => rankVal(p.card)));
    const isLast = trick.length === 3;
    const trickCards = trick.map(p => p.card).concat([card]);
    const trickPts = trickPointValueForSeat(trickCards, r);
    const winsTrick = cSuit === leadSuit && cRank > highestLead;
    const currentWinnerSeat = trickWinner(trick);

    if (cSuit === leadSuit) {
      // Must follow suit
      if (!r.pigGoatScoring) {
        if (winsTrick) {
          // Check Moon defense: WANT to win a heart trick to stop shooter!
          if (moonThreat === currentWinnerSeat && trickPts > 0) {
            util += 70 + (isLast ? 30 : 0);
          } else if (moonSelf && trickPts > 0 && !trickCards.includes(CARD_SPADE_Q)) {
            util += 45;
          } else {
            util -= trickPts * (r.jackRule === 'omnibus' && trickPts < 0 ? 12 : 11);
            // If last to play and safe (0 pts), winning with highest is fine!
            if (isLast && trickPts === 0) util += cRank * 0.9;
            else if (trickPts === 0 && !isLast) {
              // Risk of subsequent player dumping ♠Q or ♥
              if (!queenPlayed && leadSuit === 3 && card !== CARD_SPADE_Q) util -= 28 + cRank;
              else if (leadSuit !== 2) util -= cRank * 1.3;
              else util -= cRank * 1.6;
            }
            // Extra penalty for grabbing ♠Q
            if (trickCards.includes(CARD_SPADE_Q) && !moonSelf) util -= 130;
          }
          // When winning, use smallest winning card if saving high, or biggest if ducking next
          if (isLast && trickPts === 0) util += cRank * 0.5;
          else util -= cRank * 0.35;
        } else {
          // Safely ducking under the current high card -> DUMP HIGHEST safe rank below highestLead!
          util += 24 + cRank * 1.25;
          if (card === CARD_SPADE_Q && !moonSelf) util += 160; // dump ♠Q onto ♠A/♠K!
          if (card === CARD_DIAMD_J && r.jackRule === 'omnibus') util -= 90; // don't give away Omnibus ♦J!
        }
      } else {
        // Gong Zhu follow
        const hasGoatInTrick = trickCards.includes(CARD_DIAMD_J);
        const hasPigInTrick = trickCards.includes(CARD_SPADE_Q);
        if (winsTrick) {
          util += trickPts * 1.3;
          if (hasGoatInTrick && !hasPigInTrick) util += 140;
          if (hasPigInTrick) util -= 150;
          if (!queenPlayed && leadSuit === 3 && !isLast && cRank >= 13) util -= 70;
          if (trickPts === 0 && isLast) util += cRank * 0.6;
          if (trickPts === 0 && !isLast) util -= cRank * 0.9;
        } else {
          if (card === CARD_SPADE_Q) util += 190; // dump Pig under ♠A/K!
          else if (card === CARD_DIAMD_J) util -= 180; // never feed Goat to opponent!
          else if (card === CARD_CLUB10 && r.transformer) util -= 80;
          else if (cSuit === 2) util += Math.abs(gongZhuHeartPoint(faceOf(card))) * 1.6;
          else util += 20 + cRank * 1.1;
        }
      }
      return util;
    }

    // VOID in led suit — GOLDEN OPPORTUNITY to slough dangerous cards!
    if (moonSelf) {
      // Keep points! Dump low useless cards
      if (card === CARD_SPADE_Q || cSuit === 2) util -= 90;
      else util += 25 - cRank;
      return util;
    }
    if (!r.pigGoatScoring) {
      if (card === CARD_SPADE_Q) {
        util += (moonThreat === currentWinnerSeat) ? -80 : 210; // Dump ♠Q immediately unless feeding moon shooter!
      } else if (card === CARD_SPADE_A || card === CARD_SPADE_K) {
        util += queenPlayed ? (cRank * 2.2) : 95; // Slough naked spade K/A!
      } else if (cSuit === 2) {
        util += (moonThreat === currentWinnerSeat) ? -40 : (55 + cRank * 2.8);
      } else if (r.jackRule === 'omnibus' && card === CARD_DIAMD_J) {
        util -= 110;
      } else {
        // Void-making: slough highest card from shortest suit
        util += cRank * 2.1 + (suitCounts[cSuit] === 1 ? 18 : 0);
      }
    } else {
      if (card === CARD_SPADE_Q) util += 260;
      else if (card === CARD_DIAMD_J) util -= 240;
      else if (card === CARD_CLUB10 && r.transformer) util += 75;
      else if (cSuit === 2) util += 40 + Math.abs(gongZhuHeartPoint(faceOf(card))) * 2.6;
      else if (card === CARD_SPADE_A || card === CARD_SPADE_K) util += queenPlayed ? cRank * 1.5 : 85;
      else util += cRank * 1.8 + (suitCounts[cSuit] === 1 ? 14 : 0);
    }

    // Subtle tie-breaker noise only for lower levels
    if (lv <= 2) util += (rand() - 0.5) * 4;
    return util;
  }

  // --- Void-Constrained Determinization Sampler (strictly from visibleState!) ---
  function sampleHiddenHands(vis, rng) {
    const counts = vis.handCounts.slice();
    const others = [0, 1, 2, 3].filter(s => s !== vis.seat);
    const needed = {};
    let totalNeed = 0;
    for (const s of others) { needed[s] = counts[s]; totalNeed += counts[s]; }

    const pool = vis.unseenCards.slice();
    // Fisher-Yates shuffle
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const t = pool[i]; pool[i] = pool[j]; pool[j] = t;
    }

    const hands = [[], [], [], []];
    hands[vis.seat] = vis.myHand.slice();
    const cap = {};
    for (const s of others) cap[s] = needed[s];

    // Place most-constrained cards first (cards whose suit is void for some opponents!)
    const voidCount = c => {
      const su = suitOf(c);
      let k = 0;
      for (const s of others) if (vis.voidSuits[s][su]) k++;
      return k;
    };
    pool.sort((a, b) => voidCount(b) - voidCount(a));

    for (const c of pool) {
      const su = suitOf(c);
      const valid = others.filter(s => cap[s] > 0 && !vis.voidSuits[s][su]);
      const targets = valid.length > 0 ? valid : others.filter(s => cap[s] > 0);
      if (targets.length === 0) break;
      const pick = targets[Math.floor(rng() * targets.length)];
      hands[pick].push(c);
      cap[pick]--;
    }
    return hands;
  }

  // Lightweight fast rollout from a determinized state to round end (pure heuristics, zero recursion explosion)
  function rolloutFromState(simHands, vis, firstCard, rolloutDepth, rng) {
    const r = vis.rules;
    const hands = simHands.map(h => h.slice());
    let currentTrick = vis.currentTrick.map(p => ({ seat: p.seat, card: p.card }));
    const taken = vis.takenBySeat.map(a => a.slice());
    let heartsBroken = vis.heartsBroken;
    let trickNumber = vis.trickNumber;
    let turn = vis.seat;
    const voidSuits = vis.voidSuits.map(a => a.slice());
    const suitPlayedOnce = vis.suitPlayedOnce.slice();
    const exposedBySeat = vis.exposedBySeat;
    const playedSeen = new Set();
    for (let s = 0; s < 4; s++) for (const c of vis.playedBySeat[s]) playedSeen.add(c);

    function applySim(seat, card) {
      const h = hands[seat];
      const idx = h.indexOf(card);
      if (idx >= 0) h.splice(idx, 1);
      if (currentTrick.length > 0 && suitOf(card) !== suitOf(currentTrick[0].card)) {
        voidSuits[seat][suitOf(currentTrick[0].card)] = true;
      }
      currentTrick.push({ seat, card });
      playedSeen.add(card);
      if (suitOf(card) === 2) heartsBroken = true;
      if (r.queenBreaksHearts && card === CARD_SPADE_Q) heartsBroken = true;
      if (currentTrick.length === 4) {
        const w = trickWinner(currentTrick);
        suitPlayedOnce[suitOf(currentTrick[0].card)] = true;
        for (const p of currentTrick) taken[w].push(p.card);
        currentTrick = [];
        trickNumber++;
        turn = w;
      } else {
        turn = (seat + 1) % 4;
      }
    }

    applySim(vis.seat, firstCard);

    let plies = 0;
    const maxPlies = rolloutDepth || 52;
    while (trickNumber < 13 && plies < maxPlies) {
      const h = hands[turn];
      if (!h || h.length === 0) break;
      const legal = getLegalPlaysFromView(h, {
        rules: r, currentTrick, trickNumber, heartsBroken, exposedBySeat, suitPlayedOnce, seat: turn
      });
      let bestC = legal[0];
      if (legal.length > 1) {
        const miniVis = {
          seat: turn, rules: r, myHand: h, currentTrick, takenBySeat: taken,
          voidSuits, heartsBroken, trickNumber, unseenCards: playedSeen.has(CARD_SPADE_Q) ? [] : [CARD_SPADE_Q],
          phase: 'playing'
        };
        let bestU = -Infinity;
        for (const c of legal) {
          const u = heuristicPlayUtility(miniVis, c, 3, rng);
          if (u > bestU) { bestU = u; bestC = c; }
        }
      }
      applySim(turn, bestC);
      plies++;
    }

    const sc = scoreTakenCards(taken, r, exposedBySeat);
    return {
      utility: seatScoreUtility(sc.deltas, vis.seat, r),
      myDelta: sc.deltas[vis.seat],
      moonShooter: sc.moonShooter
    };
  }

  // Exact endgame search (remaining cards per seat <= 2, or <= 3 with single world)
  function exactSearchValue(hands, currentTrick, taken, heartsBroken, trickNumber, turn, visSeat, rules, exposedBySeat, suitPlayedOnce) {
    if (trickNumber >= 13 || hands.every(h => h.length === 0)) {
      const sc = scoreTakenCards(taken, rules, exposedBySeat);
      return seatScoreUtility(sc.deltas, visSeat, rules);
    }
    const h = hands[turn];
    const legal = getLegalPlaysFromView(h, {
      rules, currentTrick, trickNumber, heartsBroken, exposedBySeat, suitPlayedOnce, seat: turn
    });
    if (legal.length === 0) {
      const sc = scoreTakenCards(taken, rules, exposedBySeat);
      return seatScoreUtility(sc.deltas, visSeat, rules);
    }
    const isMax = turn === visSeat;
    let bestVal = isMax ? -Infinity : Infinity;
    for (const c of legal) {
      const nh = hands.map((arr, i) => (i === turn ? arr.filter(x => x !== c) : arr.slice()));
      const nt = currentTrick.concat([{ seat: turn, card: c }]);
      const nTaken = taken.map(a => a.slice());
      const nPlayedOnce = suitPlayedOnce.slice();
      let nBroken = heartsBroken || suitOf(c) === 2 || (rules.queenBreaksHearts && c === CARD_SPADE_Q);
      let nTrickNum = trickNumber;
      let nTurn = (turn + 1) % 4;
      let nextTrick = nt;
      if (nt.length === 4) {
        const w = trickWinner(nt);
        nPlayedOnce[suitOf(nt[0].card)] = true;
        for (const p of nt) nTaken[w].push(p.card);
        nextTrick = [];
        nTrickNum++;
        nTurn = w;
      }
      const val = exactSearchValue(nh, nextTrick, nTaken, nBroken, nTrickNum, nTurn, visSeat, rules, exposedBySeat, nPlayedOnce);
      if (isMax ? val > bestVal : val < bestVal) bestVal = val;
    }
    return bestVal;
  }

  // Rank all legal plays using CRN determinization / Exact endgame search
  function scoreLegalCandidates(vis, level, rng) {
    const legal = getLegalPlaysFromView(vis.myHand, {
      rules: vis.rules,
      currentTrick: vis.currentTrick,
      trickNumber: vis.trickNumber,
      heartsBroken: vis.heartsBroken,
      exposedBySeat: vis.exposedBySeat,
      suitPlayedOnce: vis.suitPlayedOnce,
      seat: vis.seat
    });
    if (legal.length <= 1) {
      return legal.map(c => ({ card: c, score: 0, expectedPts: 0, heuristic: 0, risk: 'safe' }));
    }

    const lv = Math.max(1, Math.min(6, Number(level) || 3));
    const rand = rng || Math.random;

    // L1: heavily noisy legal play (still obeys rules!)
    if (lv === 1) {
      const scored = legal.map(c => {
        const h = heuristicPlayUtility(vis, c, 1, rand);
        return { card: c, score: h * 0.08 + (rand() - 0.5) * 40, expectedPts: 0, heuristic: h };
      });
      scored.sort((a, b) => b.score - a.score);
      return scored;
    }

    // L2: basic heuristic with moderate noise & misses nuanced voids
    if (lv === 2) {
      const scored = legal.map(c => {
        const h = heuristicPlayUtility(vis, c, 2, rand);
        return { card: c, score: h * 0.55 + (rand() - 0.5) * 26, expectedPts: 0, heuristic: h };
      });
      scored.sort((a, b) => b.score - a.score);
      return scored;
    }

    // L3: crisp tactical heuristic (zero random blunder)
    if (lv === 3) {
      const scored = legal.map(c => {
        const h = heuristicPlayUtility(vis, c, 3, rand);
        return { card: c, score: h, expectedPts: 0, heuristic: h };
      });
      scored.sort((a, b) => b.score - a.score);
      return scored;
    }

    // L4 / L5 / L6: Void-Constrained CRN (Common Random Numbers) Determinization!
    const worldsCount = lv === 4 ? 8 : lv === 5 ? 16 : 26;
    const maxPlies = lv === 4 ? 12 : lv === 5 ? 24 : 52;
    const useExactEndgame = lv >= 5 && vis.myHand.length <= 2 && vis.unseenCards.length <= 8;

    const worlds = [];
    for (let w = 0; w < worldsCount; w++) worlds.push(sampleHiddenHands(vis, rand));

    const results = legal.map(c => {
      const hScore = heuristicPlayUtility(vis, c, lv, rand);
      let uSum = 0;
      let ptsSum = 0;
      for (let w = 0; w < worlds.length; w++) {
        if (useExactEndgame && w < 8) {
          const hands = worlds[w].map(arr => arr.slice());
          const idx = hands[vis.seat].indexOf(c);
          if (idx >= 0) hands[vis.seat].splice(idx, 1);
          let nt = vis.currentTrick.concat([{ seat: vis.seat, card: c }]);
          const nTaken = vis.takenBySeat.map(a => a.slice());
          const nPlayedOnce = vis.suitPlayedOnce.slice();
          let nBroken = vis.heartsBroken || suitOf(c) === 2 || (vis.rules.queenBreaksHearts && c === CARD_SPADE_Q);
          let nTN = vis.trickNumber;
          let nTurn = (vis.seat + 1) % 4;
          if (nt.length === 4) {
            const win = trickWinner(nt);
            nPlayedOnce[suitOf(nt[0].card)] = true;
            for (const p of nt) nTaken[win].push(p.card);
            nt = [];
            nTN++;
            nTurn = win;
          }
          const exactU = exactSearchValue(hands, nt, nTaken, nBroken, nTN, nTurn, vis.seat, vis.rules, vis.exposedBySeat, nPlayedOnce);
          uSum += exactU;
          ptsSum += 0;
        } else {
          const ro = rolloutFromState(worlds[w], vis, c, maxPlies, rand);
          uSum += ro.utility;
          ptsSum += ro.myDelta;
        }
      }
      const avgU = uSum / worlds.length;
      const avgPts = nz(Math.round((ptsSum / worlds.length) * 10) / 10);
      const blend = lv === 4 ? (avgU * 0.65 + hScore * 0.35)
        : lv === 5 ? (avgU * 0.85 + hScore * 0.15)
        : (avgU * 0.94 + hScore * 0.06);
      return {
        card: c,
        score: blend,
        expectedPts: avgPts,
        heuristic: hScore,
        risk: classifyRisk(vis, c, avgPts)
      };
    });

    results.sort((a, b) => b.score - a.score);
    return results;
  }

  function classifyRisk(vis, card, avgPts) {
    const r = vis.rules;
    if (!r.pigGoatScoring) {
      if (card === CARD_SPADE_Q && vis.currentTrick.length > 0 && suitOf(vis.currentTrick[0].card) !== 3) return 'dump';
      if (avgPts >= 9) return 'danger';
      if (avgPts >= 2) return 'warn';
      return 'safe';
    }
    if (avgPts >= 40) return 'gain';
    if (avgPts <= -60) return 'danger';
    if (avgPts < 0) return 'warn';
    return 'safe';
  }

  function choosePlay(vis, level, rng) {
    const ranked = scoreLegalCandidates(vis, level, rng);
    return ranked.length > 0 ? ranked[0].card : vis.myHand[0];
  }

  // Real-time evaluation payload for "◎ Eval" panel (strictly from visibleState!)
  function evaluatePosition(vis, opponentLevel) {
    const oppLv = Math.max(1, Math.min(6, Number(opponentLevel) || 3));
    const seed = 0x517cc1b7 ^ (vis.trickNumber * 997) ^ (vis.myHand.length * 131) ^ (vis.currentTrick.length * 37);
    const rng = createRng(seed);
    const moonThreatSeat = detectMoonThreat(vis);
    const moonSelf = hasMoonAmbition(vis);

    if (vis.phase === 'expose') {
      const rec = chooseExposeCards(vis, 5, rng);
      return {
        phase: 'expose',
        recommended: rec,
        moonThreatSeat,
        moonSelf,
        opponentLevel: oppLv,
        advantagePct: 50
      };
    }

    if (vis.phase === 'passing') {
      const rec = choosePassCards(vis, 6, rng);
      const reasons = rec.map(c => {
        if (c === CARD_SPADE_Q || c === CARD_SPADE_A || c === CARD_SPADE_K) return 'spadeRisk';
        if (suitOf(c) === 2) return 'highHeart';
        return 'voidBuild';
      });
      return {
        phase: 'passing',
        recommended: rec,
        reasons,
        moonThreatSeat,
        moonSelf,
        opponentLevel: oppLv,
        advantagePct: 50
      };
    }

    if (vis.phase === 'playing') {
      const evalLv = 5;
      const ranked = scoreLegalCandidates(vis, evalLv, rng);
      const top = ranked.slice(0, 5);
      // Calibrated advantage estimate relative to opponentLevel
      const skillBonus = (evalLv - oppLv) * 4.5;
      const bestPts = top[0] ? top[0].expectedPts : 0;
      const rawAdv = isLowScoreWins(vis.rules)
        ? 50 + (6.5 - bestPts) * 2.1 + skillBonus
        : 50 + bestPts * 0.14 + skillBonus;
      const advantagePct = Math.max(5, Math.min(95, Math.round(rawAdv)));

      return {
        phase: 'playing',
        recommended: top.map(x => x.card),
        candidates: top,
        moonThreatSeat,
        moonSelf,
        opponentLevel: oppLv,
        advantagePct,
        queenOut: vis.unseenCards.includes(CARD_SPADE_Q),
        jackOut: vis.unseenCards.includes(CARD_DIAMD_J),
        club10Out: vis.unseenCards.includes(CARD_CLUB10)
      };
    }

    return { phase: vis.phase, recommended: [], candidates: [], moonThreatSeat, moonSelf, opponentLevel: oppLv, advantagePct: 50 };
  }

  const api = {
    chooseExposeCards,
    choosePassCards,
    choosePlay,
    scoreLegalCandidates,
    evaluatePosition,
    detectMoonThreat,
    hasMoonAmbition,
    heuristicPlayUtility,
    sampleHiddenHands
  };

  root.HeartsAI = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
