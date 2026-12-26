/*
 * Hearts / Gong Zhu (傷心小棧 / 拱豬) Core Rules Engine.
 * Standard card ID from PokerCards: suit = (id / 13) | 0 (0=C,1=D,2=H,3=S), face = id % 13 (0=A,1=2..12=K).
 * Supports Classic Hearts, Omnibus Hearts (-10 ♦J), and Taiwan Gong Zhu (豬-100/羊+100/變壓器×2/紅心-200/亮牌).
 * Includes pure-JS synchronous FIPS 180-4 SHA-256 Commit-Reveal for simultaneous pass phase.
 * Zero external dependencies. MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const PC = root.PokerCards || (typeof require !== 'undefined' ? require('./poker-cards.js') : null);
  const CARD_CLUB2 = 1;    // 0*13 + 1
  const CARD_CLUB10 = 9;   // 0*13 + 9 (變壓器 Transformer)
  const CARD_DIAMD_J = 23; // 1*13 + 10 (羊 Goat / Omnibus Jack)
  const CARD_HEART_A = 26; // 2*13 + 0
  const CARD_SPADE_A = 39; // 3*13 + 0
  const CARD_SPADE_Q = 50; // 3*13 + 11 (豬 Pig / Queen of Spades)
  const CARD_SPADE_K = 51; // 3*13 + 12

  const EXPOSABLE_CARDS = [CARD_SPADE_Q, CARD_DIAMD_J, CARD_CLUB10, CARD_HEART_A];

  const suitOf = id => (id / 13) | 0;
  const faceOf = id => id % 13;
  // Trick-taking rank: 2 -> 2 ... K -> 13, A -> 14
  const rankVal = id => {
    const f = id % 13;
    return f === 0 ? 14 : f + 1;
  };
  const nz = n => (n === 0 || Object.is(n, -0) ? 0 : n);

  const PASS_CYCLE = ['left', 'right', 'across', 'none'];

  const DEFAULT_RULES = {
    preset: 'classic',
    passMode: 'rotate',          // 'rotate' | 'left' | 'right' | 'across' | 'none'
    firstLead: 'club2',          // 'club2' | 'winner'
    firstTrickNoPoints: true,    // cannot play hearts or ♠Q on trick 1 (unless void of safe cards)
    breakHearts: true,           // cannot lead hearts until broken (unless only hearts left)
    queenBreaksHearts: false,    // playing ♠Q also breaks hearts
    shootRule: 'classicAdd26',   // 'classicAdd26' | 'classicSub26' | 'none'
    jackRule: 'none',            // 'none' | 'omnibus' (♦J = -10 in classic scoring)
    pigGoatScoring: false,       // true = Taiwan Gong Zhu scoring (higher is better!)
    transformer: false,          // true = ♣10 multiplies player round score ×2 (or +50 alone)
    gongZhuExpose: false,        // true = allow exposing ♠Q/♦J/♣10/♥A before play for ×2
    targetScore: 100             // 100 for classic/omnibus (lowest wins), 1000 for gongzhu (highest wins)
  };

  const RULE_PRESETS = {
    classic: Object.assign({}, DEFAULT_RULES),
    omnibus: Object.assign({}, DEFAULT_RULES, {
      preset: 'omnibus',
      jackRule: 'omnibus'
    }),
    gongzhu: Object.assign({}, DEFAULT_RULES, {
      preset: 'gongzhu',
      passMode: 'none',
      firstLead: 'club2',
      firstTrickNoPoints: false,
      breakHearts: false,
      queenBreaksHearts: false,
      shootRule: 'classicAdd26',
      jackRule: 'none',
      pigGoatScoring: true,
      transformer: true,
      gongZhuExpose: true,
      targetScore: 1000
    })
  };

  function normalizeRules(r) {
    const base = RULE_PRESETS[r && r.preset] || DEFAULT_RULES;
    const out = Object.assign({}, base, r || {});
    if (!['classic', 'omnibus', 'gongzhu', 'custom'].includes(out.preset)) out.preset = 'classic';
    if (!['rotate', 'left', 'right', 'across', 'none'].includes(out.passMode)) out.passMode = 'rotate';
    if (!['club2', 'winner'].includes(out.firstLead)) out.firstLead = 'club2';
    if (!['classicAdd26', 'classicSub26', 'none'].includes(out.shootRule)) out.shootRule = 'classicAdd26';
    if (!['none', 'omnibus'].includes(out.jackRule)) out.jackRule = 'none';
    out.firstTrickNoPoints = Boolean(out.firstTrickNoPoints);
    out.breakHearts = Boolean(out.breakHearts);
    out.queenBreaksHearts = Boolean(out.queenBreaksHearts);
    out.pigGoatScoring = Boolean(out.pigGoatScoring);
    out.transformer = Boolean(out.transformer);
    out.gongZhuExpose = Boolean(out.gongZhuExpose);
    const t = Number(out.targetScore);
    if (out.pigGoatScoring) {
      out.targetScore = [500, 1000, 2000].includes(t) ? t : 1000;
    } else {
      out.targetScore = [50, 100, 150].includes(t) ? t : 100;
    }
    return out;
  }

  function isLowScoreWins(rules) {
    return !rules.pigGoatScoring;
  }

  function encodeRules(rules) {
    const r = normalizeRules(rules);
    const pMap = { classic: 'C', omnibus: 'O', gongzhu: 'G', custom: 'X' };
    const passMap = { rotate: 'R', left: 'L', right: 'I', across: 'A', none: 'N' };
    const shootMap = { classicAdd26: 'A', classicSub26: 'S', none: 'N' };
    return [
      pMap[r.preset] || 'C',
      passMap[r.passMode] || 'R',
      r.firstLead === 'club2' ? '2' : 'W',
      r.firstTrickNoPoints ? '1' : '0',
      r.breakHearts ? '1' : '0',
      r.queenBreaksHearts ? '1' : '0',
      shootMap[r.shootRule] || 'A',
      r.jackRule === 'omnibus' ? 'J' : '0',
      r.pigGoatScoring ? 'G' : '0',
      r.transformer ? 'T' : '0',
      r.gongZhuExpose ? 'E' : '0',
      String(r.targetScore)
    ].join('');
  }

  function decodeRules(code) {
    const s = String(code || '').trim();
    if (s.length < 12) return normalizeRules(DEFAULT_RULES);
    const pMap = { C: 'classic', O: 'omnibus', G: 'gongzhu', X: 'custom' };
    const passMap = { R: 'rotate', L: 'left', I: 'right', A: 'across', N: 'none' };
    const shootMap = { A: 'classicAdd26', S: 'classicSub26', N: 'none' };
    return normalizeRules({
      preset: pMap[s[0]] || 'classic',
      passMode: passMap[s[1]] || 'rotate',
      firstLead: s[2] === 'W' ? 'winner' : 'club2',
      firstTrickNoPoints: s[3] === '1',
      breakHearts: s[4] === '1',
      queenBreaksHearts: s[5] === '1',
      shootRule: shootMap[s[6]] || 'classicAdd26',
      jackRule: s[7] === 'J' ? 'omnibus' : 'none',
      pigGoatScoring: s[8] === 'G',
      transformer: s[9] === 'T',
      gongZhuExpose: s[10] === 'E',
      targetScore: Number(s.slice(11)) || (s[8] === 'G' ? 1000 : 100)
    });
  }

  function ruleSummaryKey(rules) {
    const r = normalizeRules(rules);
    if (r.pigGoatScoring) return 'presetGongzhu';
    if (r.jackRule === 'omnibus') return 'presetOmnibus';
    return 'presetClassic';
  }

  function getPassDirection(rules, roundNum) {
    const r = normalizeRules(rules);
    if (r.passMode === 'none') return 'none';
    if (r.passMode === 'rotate') {
      const idx = Math.max(0, (Number(roundNum) || 1) - 1) % 4;
      return PASS_CYCLE[idx];
    }
    return r.passMode;
  }

  function getPassTargetSeat(seat, direction) {
    if (direction === 'left') return (seat + 1) % 4;
    if (direction === 'right') return (seat + 3) % 4;
    if (direction === 'across') return (seat + 2) % 4;
    return seat;
  }

  // Sort hand: Clubs, Diamonds, Spades, Hearts (alternating dark/red) or standard C,D,H,S
  function sortBySuit(cards, alternating) {
    const suitOrder = alternating ? [0, 1, 3, 2] : [0, 1, 2, 3];
    return cards.slice().sort((a, b) => {
      const sa = suitOrder.indexOf(suitOf(a));
      const sb = suitOrder.indexOf(suitOf(b));
      if (sa !== sb) return sa - sb;
      return rankVal(a) - rankVal(b);
    });
  }

  function sortByRank(cards) {
    return cards.slice().sort((a, b) => {
      const ra = rankVal(a), rb = rankVal(b);
      if (ra !== rb) return ra - rb;
      return suitOf(a) - suitOf(b);
    });
  }

  // Gong Zhu heart individual card points (sum = -200)
  function gongZhuHeartPoint(face) {
    if (face === 0) return -50;  // A
    if (face === 12) return -40; // K
    if (face === 11) return -30; // Q
    if (face === 10) return -20; // J
    if (face >= 4 && face <= 9) return -10; // 5..10
    return 0; // 2, 3, 4
  }

  function isPenaltyCard(cardId, rules) {
    const r = normalizeRules(rules);
    if (cardId === CARD_SPADE_Q) return true;
    if (suitOf(cardId) === 2) {
      if (r.pigGoatScoring) return gongZhuHeartPoint(faceOf(cardId)) < 0 || true;
      return true;
    }
    return false;
  }

  function isSpecialCard(cardId, rules) {
    const r = normalizeRules(rules);
    if (cardId === CARD_SPADE_Q) return 'pig';
    if (r.pigGoatScoring) {
      if (cardId === CARD_DIAMD_J) return 'goat';
      if (r.transformer && cardId === CARD_CLUB10) return 'transformer';
    } else {
      if (r.jackRule === 'omnibus' && cardId === CARD_DIAMD_J) return 'omnibus';
      if (r.transformer && cardId === CARD_CLUB10) return 'transformer';
    }
    return null;
  }

  function trickWinner(trick) {
    // trick: [{ seat, card }, ...]
    const leadSuit = suitOf(trick[0].card);
    let win = trick[0];
    let bestRank = rankVal(trick[0].card);
    for (let i = 1; i < trick.length; i++) {
      const p = trick[i];
      if (suitOf(p.card) === leadSuit) {
        const rv = rankVal(p.card);
        if (rv > bestRank) {
          bestRank = rv;
          win = p;
        }
      }
    }
    return win.seat;
  }

  // Exact round scoring for all 3 presets + arbitrary custom flags (never returns -0!)
  function scoreTakenCards(takenBySeat, rules, exposedBySeat) {
    const r = normalizeRules(rules);
    const exposed = exposedBySeat || [[], [], [], []];
    const hasExp = cardId => {
      for (let s = 0; s < 4; s++) {
        if (Array.isArray(exposed[s]) && exposed[s].includes(cardId)) return true;
      }
      return false;
    };

    const heartsCount = [0, 0, 0, 0];
    const hasQueen = [false, false, false, false];
    const hasJack = [false, false, false, false];
    const hasClub10 = [false, false, false, false];
    for (let s = 0; s < 4; s++) {
      const cards = takenBySeat[s] || [];
      for (const c of cards) {
        if (suitOf(c) === 2) heartsCount[s]++;
        if (c === CARD_SPADE_Q) hasQueen[s] = true;
        if (c === CARD_DIAMD_J) hasJack[s] = true;
        if (c === CARD_CLUB10) hasClub10[s] = true;
      }
    }

    const deltas = [0, 0, 0, 0];
    let moonShooter = -1;
    let fullHeartsSeat = -1;
    let grandSlamSeat = -1;

    if (!r.pigGoatScoring) {
      // Classic Hearts / Omnibus scoring (lower is better)
      for (let s = 0; s < 4; s++) {
        if (heartsCount[s] === 13 && hasQueen[s]) {
          moonShooter = s;
          break;
        }
      }
      const jackBonus = r.jackRule === 'omnibus' ? -10 : 0;
      const expQ = r.gongZhuExpose && hasExp(CARD_SPADE_Q) ? 2 : 1;
      const expH = r.gongZhuExpose && hasExp(CARD_HEART_A) ? 2 : 1;
      const expJ = r.gongZhuExpose && hasExp(CARD_DIAMD_J) ? 2 : 1;
      const expT = r.gongZhuExpose && hasExp(CARD_CLUB10) ? 4 : 2;

      if (moonShooter >= 0 && r.shootRule !== 'none') {
        const moonVal = 13 * expH + 13 * expQ;
        for (let s = 0; s < 4; s++) {
          let sc = 0;
          if (r.shootRule === 'classicAdd26') sc = s === moonShooter ? 0 : moonVal;
          else sc = s === moonShooter ? -moonVal : 0;
          if (hasJack[s] && jackBonus !== 0) sc += jackBonus * expJ;
          if (r.transformer && hasClub10[s]) sc *= expT;
          deltas[s] = nz(sc);
        }
      } else {
        for (let s = 0; s < 4; s++) {
          let sc = heartsCount[s] * expH + (hasQueen[s] ? 13 * expQ : 0);
          if (hasJack[s] && jackBonus !== 0) sc += jackBonus * expJ;
          if (r.transformer && hasClub10[s]) sc *= expT;
          deltas[s] = nz(sc);
        }
      }
    } else {
      // Taiwan Gong Zhu scoring (higher is better; Pig -100, Goat +100, Hearts -200, Transformer ×2)
      const expQ = r.gongZhuExpose && hasExp(CARD_SPADE_Q) ? 2 : 1;
      const expJ = r.gongZhuExpose && hasExp(CARD_DIAMD_J) ? 2 : 1;
      const expH = r.gongZhuExpose && hasExp(CARD_HEART_A) ? 2 : 1;
      const expT = r.gongZhuExpose && hasExp(CARD_CLUB10) ? 4 : 2;

      for (let s = 0; s < 4; s++) {
        if (heartsCount[s] === 13) {
          fullHeartsSeat = s;
          if (hasQueen[s] && hasJack[s]) grandSlamSeat = s;
          break;
        }
      }
      if (grandSlamSeat >= 0) moonShooter = grandSlamSeat;
      else if (fullHeartsSeat >= 0) moonShooter = fullHeartsSeat;

      for (let s = 0; s < 4; s++) {
        const cards = takenBySeat[s] || [];
        let heartSum = 0;
        let hasOtherScored = false;
        for (const c of cards) {
          if (suitOf(c) === 2) {
            const p = gongZhuHeartPoint(faceOf(c));
            heartSum += p;
            if (p !== 0) hasOtherScored = true;
          }
        }
        if (heartsCount[s] === 13) heartSum = 200; // 豬羊全收紅心 / 全紅反轉為 +200
        heartSum *= expH;

        let pigSum = 0;
        if (hasQueen[s]) {
          hasOtherScored = true;
          pigSum = (s === grandSlamSeat ? 100 : -100) * expQ;
        }
        let goatSum = 0;
        if (hasJack[s]) {
          hasOtherScored = true;
          goatSum = 100 * expJ;
        }

        let sc = heartSum + pigSum + goatSum;
        if (r.transformer && hasClub10[s]) {
          if (!hasOtherScored) sc = 50 * (r.gongZhuExpose && hasExp(CARD_CLUB10) ? 2 : 1);
          else sc *= expT;
        }
        deltas[s] = nz(sc);
      }
    }

    return {
      deltas,
      heartsCount,
      hasQueen,
      hasJack,
      hasClub10,
      moonShooter,
      fullHeartsSeat,
      grandSlamSeat
    };
  }

  // Extract exposed status for a given card across seats
  function exposedCardOwner(exposedBySeat, cardId) {
    if (!exposedBySeat) return -1;
    for (let s = 0; s < 4; s++) {
      if (Array.isArray(exposedBySeat[s]) && exposedBySeat[s].includes(cardId)) return s;
    }
    return -1;
  }

  // Compute legal plays from a hand given public trick state (strict rule enforcement)
  function getLegalPlaysFromView(hand, opts) {
    const r = normalizeRules(opts.rules);
    const trick = opts.currentTrick || [];
    const trickNumber = opts.trickNumber || 0; // 0-indexed (0 = first trick)
    const heartsBroken = Boolean(opts.heartsBroken);
    const firstLead = r.firstLead || 'club2';
    const exposedBySeat = opts.exposedBySeat || [[], [], [], []];
    const suitPlayedOnce = opts.suitPlayedOnce || [false, false, false, false];
    const mySeat = opts.seat == null ? 0 : opts.seat;
    const myExposed = exposedBySeat[mySeat] || [];

    if (!hand || hand.length === 0) return [];
    if (hand.length === 1) return [hand[0]];

    // Helper: Gong Zhu exposed-card guard on first lead of that suit
    function filterExposedGuard(candidates, isFollow) {
      if (!r.gongZhuExpose || myExposed.length === 0) return candidates;
      const blocked = new Set();
      for (const ec of myExposed) {
        if (!candidates.includes(ec)) continue;
        const es = suitOf(ec);
        if (suitPlayedOnce[es]) continue;
        // First time this suit appears: cannot play exposed card if another card of same suit exists
        if (isFollow) {
          if (candidates.length > 1) blocked.add(ec);
        } else {
          const sameSuitOthers = candidates.filter(c => suitOf(c) === es && c !== ec);
          if (sameSuitOthers.length > 0) blocked.add(ec);
        }
      }
      if (blocked.size === 0) return candidates;
      const safe = candidates.filter(c => !blocked.has(c));
      return safe.length > 0 ? safe : candidates;
    }

    if (trick.length === 0) {
      // Very first trick lead
      if (trickNumber === 0 && firstLead === 'club2' && hand.includes(CARD_CLUB2)) {
        return [CARD_CLUB2];
      }
      let cands = hand.slice();
      if (r.breakHearts && !heartsBroken) {
        const nonHearts = cands.filter(c => suitOf(c) !== 2);
        if (nonHearts.length > 0) cands = nonHearts;
      }
      return filterExposedGuard(cands, false);
    }

    // Following suit
    const leadSuit = suitOf(trick[0].card);
    const sameSuit = hand.filter(c => suitOf(c) === leadSuit);
    if (sameSuit.length > 0) {
      let cands = sameSuit;
      if (trickNumber === 0 && r.firstTrickNoPoints) {
        const safe = cands.filter(c => !isPenaltyCard(c, r));
        if (safe.length > 0) cands = safe;
      }
      return filterExposedGuard(cands, true);
    }

    // Void in led suit: can slough anything (except first-trick point restriction if safe cards exist)
    let cands = hand.slice();
    if (trickNumber === 0 && r.firstTrickNoPoints) {
      const safe = cands.filter(c => !isPenaltyCard(c, r));
      if (safe.length > 0) cands = safe;
    }
    return cands;
  }

  // Deterministic PRNG & Fisher-Yates
  function createRng(seed) {
    let s = (Number(seed) >>> 0) || 0x2468ace1;
    return () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffleDeck(rng) {
    const d = Array.from({ length: 52 }, (_, i) => i);
    for (let i = 51; i > 0; i--) {
      let rVal;
      if (rng) rVal = rng();
      else if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.getRandomValues) {
        rVal = globalThis.crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296;
      } else rVal = Math.random();
      const j = Math.floor(rVal * (i + 1));
      const tmp = d[i]; d[i] = d[j]; d[j] = tmp;
    }
    return d;
  }

  function dealFourHands(rng) {
    const d = shuffleDeck(rng);
    return [
      sortBySuit(d.slice(0, 13), true),
      sortBySuit(d.slice(13, 26), true),
      sortBySuit(d.slice(26, 39), true),
      sortBySuit(d.slice(39, 52), true)
    ];
  }

  function findClub2Owner(hands) {
    for (let s = 0; s < 4; s++) {
      if (hands[s].includes(CARD_CLUB2)) return s;
    }
    return 0;
  }

  // Clone helper (strict immutable snapshots for Undo/Redo)
  function cloneState(st) {
    return {
      roundNum: st.roundNum,
      roundId: st.roundId,
      mode: st.mode,
      puzzleId: st.puzzleId || null,
      rules: Object.assign({}, st.rules),
      phase: st.phase, // 'expose' | 'passing' | 'playing' | 'ended'
      passDirection: st.passDirection,
      initialHands: st.initialHands.map(h => h.slice()),
      hands: st.hands.map(h => h.slice()),
      exposedBySeat: st.exposedBySeat.map(a => a.slice()),
      exposeSubmitted: st.exposeSubmitted.slice(),
      pendingPass: st.pendingPass.map(a => (a ? a.slice() : null)),
      passHistory: st.passHistory.map(a => (a ? a.slice() : null)),
      passCommitments: st.passCommitments ? st.passCommitments.map(c => (c ? Object.assign({}, c) : null)) : [null, null, null, null],
      currentTrick: st.currentTrick.map(t => ({ seat: t.seat, card: t.card })),
      tricks: st.tricks.map(tr => ({
        leader: tr.leader,
        winner: tr.winner,
        plays: tr.plays.map(p => ({ seat: p.seat, card: p.card }))
      })),
      takenBySeat: st.takenBySeat.map(a => a.slice()),
      playedBySeat: st.playedBySeat.map(a => a.slice()),
      voidSuits: st.voidSuits.map(a => a.slice()),
      suitPlayedOnce: st.suitPlayedOnce.slice(),
      heartsBroken: Boolean(st.heartsBroken),
      leader: st.leader,
      turn: st.turn,
      trickNumber: st.trickNumber,
      moveLog: st.moveLog.map(m => Object.assign({}, m)),
      roundScore: st.roundScore ? Object.assign({}, st.roundScore, {
        deltas: st.roundScore.deltas.slice(),
        heartsCount: st.roundScore.heartsCount.slice(),
        hasQueen: st.roundScore.hasQueen.slice(),
        hasJack: st.roundScore.hasJack.slice(),
        hasClub10: st.roundScore.hasClub10.slice()
      }) : null,
      cryptoVerified: Boolean(st.cryptoVerified),
      lastWinnerSeat: st.lastWinnerSeat == null ? 0 : st.lastWinnerSeat,
      hiddenSeats: Array.isArray(st.hiddenSeats) ? st.hiddenSeats.slice() : [false, false, false, false],
      seq: Number.isInteger(st.seq) ? st.seq : 0,
      controllerEpoch: Number.isInteger(st.controllerEpoch) ? st.controllerEpoch : 0,
      processedReqIds: Array.isArray(st.processedReqIds) ? st.processedReqIds.slice() : []
    };
  }

  function createRound(opts) {
    const o = opts || {};
    const rules = normalizeRules(o.rules);
    const roundNum = Number(o.roundNum) || 1;
    const hands = o.hands
      ? o.hands.map(h => sortBySuit(h, true))
      : dealFourHands(o.rng);
    const passDirection = o.passDirection || getPassDirection(rules, roundNum);
    const startPhase = (rules.gongZhuExpose && !o.skipExpose)
      ? 'expose'
      : (passDirection !== 'none' ? 'passing' : 'playing');
    const rawLastWin = Number(o.lastWinnerSeat);
    const lastWinnerSeat = (Number.isInteger(rawLastWin) && rawLastWin >= 0 && rawLastWin <= 3) ? rawLastWin : 0;
    const leader = rules.firstLead === 'club2' ? findClub2Owner(hands) : lastWinnerSeat;

    return {
      roundNum,
      roundId: o.roundId || ('r' + roundNum + '-' + Math.floor(Math.random() * 1e6).toString(36)),
      mode: o.mode || 'solo',
      puzzleId: o.puzzleId || null,
      rules,
      phase: startPhase,
      passDirection,
      initialHands: hands.map(h => h.slice()),
      hands: hands.map(h => h.slice()),
      exposedBySeat: [[], [], [], []],
      exposeSubmitted: [false, false, false, false],
      pendingPass: [null, null, null, null],
      passHistory: [null, null, null, null],
      passCommitments: [null, null, null, null],
      currentTrick: [],
      tricks: [],
      takenBySeat: [[], [], [], []],
      playedBySeat: [[], [], [], []],
      voidSuits: [[false, false, false, false], [false, false, false, false], [false, false, false, false], [false, false, false, false]],
      suitPlayedOnce: [false, false, false, false],
      heartsBroken: false,
      leader,
      turn: startPhase === 'playing' ? leader : 0,
      trickNumber: 0,
      moveLog: [],
      roundScore: null,
      cryptoVerified: Boolean(o.cryptoVerified),
      lastWinnerSeat,
      hiddenSeats: Array.isArray(o.hiddenSeats) ? o.hiddenSeats.slice() : [false, false, false, false],
      seq: 0,
      controllerEpoch: 0,
      processedReqIds: []
    };
  }

  function submitExpose(state, seat, cardsToExpose) {
    if (state.phase !== 'expose') return { ok: false, error: 'Not in expose phase' };
    if (!Number.isInteger(seat) || seat < 0 || seat > 3) return { ok: false, error: 'Invalid seat' };
    if (state.exposeSubmitted[seat]) return { ok: false, error: 'Already submitted expose' };
    if (cardsToExpose != null && !Array.isArray(cardsToExpose)) return { ok: false, error: 'Invalid expose cards' };
    const next = cloneState(state);
    const clean = [];
    const seen = new Set();
    const isHidden = Boolean(next.hiddenSeats && next.hiddenSeats[seat]);
    for (const c of (cardsToExpose || [])) {
      if (!EXPOSABLE_CARDS.includes(c)) continue;
      if (!isHidden && !next.hands[seat].includes(c)) return { ok: false, error: 'Exposed card not in hand' };
      if (!seen.has(c)) {
        seen.add(c);
        clean.push(c);
      }
    }
    next.exposedBySeat[seat] = clean;
    next.exposeSubmitted[seat] = true;
    if (clean.length > 0) {
      next.moveLog.push({ type: 'expose', seat, cards: clean.slice() });
    }
    if (next.exposeSubmitted.every(Boolean)) {
      if (next.passDirection !== 'none') {
        next.phase = 'passing';
        next.turn = 0;
      } else {
        next.phase = 'playing';
        next.leader = next.rules.firstLead === 'club2' ? findClub2Owner(next.hands) : next.lastWinnerSeat;
        next.turn = next.leader;
      }
    }
    return { ok: true, state: next };
  }

  function submitPass(state, seat, cards) {
    if (state.phase !== 'passing') return { ok: false, error: 'Not in passing phase' };
    if (!Number.isInteger(seat) || seat < 0 || seat > 3) return { ok: false, error: 'Invalid seat' };
    if (!Array.isArray(cards) || cards.length !== 3) return { ok: false, error: 'Must pass exactly 3 cards' };
    if (new Set(cards).size !== 3) return { ok: false, error: 'Duplicate pass card' };
    for (const c of cards) {
      if (!state.hands[seat].includes(c)) return { ok: false, error: 'Pass card not in hand' };
    }
    const next = cloneState(state);
    next.pendingPass[seat] = cards.slice();
    if (next.pendingPass.every(p => Array.isArray(p) && p.length === 3)) {
      // Simultaneously swap 3 cards between seats
      const incoming = [[], [], [], []];
      for (let s = 0; s < 4; s++) {
        const chosen = next.pendingPass[s];
        const target = getPassTargetSeat(s, next.passDirection);
        next.passHistory[s] = chosen.slice();
        next.hands[s] = next.hands[s].filter(c => !chosen.includes(c));
        incoming[target].push(...chosen);
      }
      for (let s = 0; s < 4; s++) {
        next.hands[s] = sortBySuit(next.hands[s].concat(incoming[s]), true);
      }
      next.pendingPass = [null, null, null, null];
      next.moveLog.push({ type: 'passComplete', direction: next.passDirection });
      next.phase = 'playing';
      next.leader = next.rules.firstLead === 'club2' ? findClub2Owner(next.hands) : next.lastWinnerSeat;
      next.turn = next.leader;
    }
    return { ok: true, state: next };
  }

  function getLegalPlays(state, seat) {
    const s = seat == null ? state.turn : seat;
    if (state.phase !== 'playing' || s !== state.turn) return [];
    return getLegalPlaysFromView(state.hands[s], {
      rules: state.rules,
      currentTrick: state.currentTrick,
      trickNumber: state.trickNumber,
      heartsBroken: state.heartsBroken,
      exposedBySeat: state.exposedBySeat,
      suitPlayedOnce: state.suitPlayedOnce,
      seat: s
    });
  }

  function playCard(state, seat, cardId) {
    if (state.phase !== 'playing') return { ok: false, error: 'Round not active' };
    if (!Number.isInteger(seat) || seat < 0 || seat > 3) return { ok: false, error: 'Invalid seat' };
    if (seat !== state.turn) return { ok: false, error: 'Not your turn' };
    const isHidden = Boolean(state.hiddenSeats && state.hiddenSeats[seat]);
    if (isHidden) {
      if (!Number.isInteger(cardId) || cardId < 0 || cardId >= 52) return { ok: false, error: 'Illegal play' };
      if (state.hands[seat].length === 0) return { ok: false, error: 'Illegal play' };
      if (state.playedBySeat.some(a => a.includes(cardId)) || state.currentTrick.some(p => p.card === cardId)) {
        return { ok: false, error: 'Illegal play' };
      }
    } else {
      const legal = getLegalPlays(state, seat);
      if (!legal.includes(cardId)) return { ok: false, error: 'Illegal play' };
    }

    const next = cloneState(state);
    if (isHidden) next.hands[seat].pop();
    else next.hands[seat] = next.hands[seat].filter(c => c !== cardId);
    next.playedBySeat[seat].push(cardId);

    // Track publicly exposed void suits!
    if (next.currentTrick.length > 0) {
      const leadSuit = suitOf(next.currentTrick[0].card);
      if (suitOf(cardId) !== leadSuit) {
        next.voidSuits[seat][leadSuit] = true;
      }
    }

    next.currentTrick.push({ seat, card: cardId });
    next.moveLog.push({ type: 'play', seat, card: cardId, trick: next.trickNumber + 1 });

    if (suitOf(cardId) === 2) next.heartsBroken = true;
    if (next.rules.queenBreaksHearts && cardId === CARD_SPADE_Q) next.heartsBroken = true;

    let trickCompleted = null;
    if (next.currentTrick.length === 4) {
      const winner = trickWinner(next.currentTrick);
      const leadSuit = suitOf(next.currentTrick[0].card);
      next.suitPlayedOnce[leadSuit] = true;
      const trickCards = next.currentTrick.map(p => p.card);
      next.takenBySeat[winner].push(...trickCards);
      trickCompleted = {
        leader: next.leader,
        winner,
        plays: next.currentTrick.slice()
      };
      next.tricks.push(trickCompleted);
      next.moveLog.push({ type: 'trick', winner, trick: next.trickNumber + 1, cards: trickCards.slice() });
      next.currentTrick = [];
      next.trickNumber++;
      next.leader = winner;
      next.turn = winner;

      if (next.trickNumber === 13 || next.hands.every(h => h.length === 0)) {
        next.phase = 'ended';
        next.roundScore = scoreTakenCards(next.takenBySeat, next.rules, next.exposedBySeat);
        next.lastWinnerSeat = winner;
      }
    } else {
      next.turn = (seat + 1) % 4;
    }

    return { ok: true, state: next, trickCompleted };
  }

  // Strictly isolated public + own-hand view for AI and Evaluation ("zero peeking" invariant!)
  function createVisibleState(state, seat) {
    const s = seat == null ? state.turn : seat;
    const seen = new Set();
    const isHidden = Boolean(state.hiddenSeats && state.hiddenSeats[s]);
    const myHand = isHidden ? [] : (state.hands[s] || []).slice();
    for (const c of myHand) seen.add(c);
    for (const p of state.currentTrick) seen.add(p.card);
    for (let i = 0; i < 4; i++) {
      for (const c of state.playedBySeat[i]) seen.add(c);
    }
    const unseen = [];
    for (let c = 0; c < 52; c++) {
      if (!seen.has(c)) unseen.push(c);
    }
    return {
      seat: s,
      phase: state.phase,
      rules: Object.assign({}, state.rules),
      passDirection: state.passDirection,
      myHand,
      handCounts: state.hands.map(h => h.length),
      exposedBySeat: state.exposedBySeat.map(a => a.slice()),
      exposeSubmitted: state.exposeSubmitted.slice(),
      currentTrick: state.currentTrick.map(p => ({ seat: p.seat, card: p.card })),
      takenBySeat: state.takenBySeat.map(a => a.slice()),
      playedBySeat: state.playedBySeat.map(a => a.slice()),
      voidSuits: state.voidSuits.map(a => a.slice()),
      suitPlayedOnce: state.suitPlayedOnce.slice(),
      heartsBroken: Boolean(state.heartsBroken),
      leader: state.leader,
      turn: state.turn,
      trickNumber: state.trickNumber,
      unseenCards: unseen,
      // Only cards this seat itself passed (never reveal other seats' passes!)
      myPassedCards: state.passHistory[s] ? state.passHistory[s].slice() : null
    };
  }

  // --- Pure-JS Synchronous SHA-256 (FIPS 180-4) for Simultaneous Pass Commit-Reveal ---
  const SHA_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));

  function sha256Hex(str) {
    const bytes = typeof TextEncoder !== 'undefined'
      ? Array.from(new TextEncoder().encode(String(str)))
      : Array.from(String(str), ch => ch.charCodeAt(0) & 0xff);
    const bitLen = bytes.length * 8;
    bytes.push(0x80);
    while ((bytes.length % 64) !== 56) bytes.push(0);
    const hi = Math.floor(bitLen / 0x100000000);
    const lo = bitLen >>> 0;
    bytes.push((hi >>> 24) & 0xff, (hi >>> 16) & 0xff, (hi >>> 8) & 0xff, hi & 0xff);
    bytes.push((lo >>> 24) & 0xff, (lo >>> 16) & 0xff, (lo >>> 8) & 0xff, lo & 0xff);

    let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    const w = new Uint32Array(64);
    for (let i = 0; i < bytes.length; i += 64) {
      for (let t = 0; t < 16; t++) {
        w[t] = (bytes[i + t * 4] << 24) | (bytes[i + t * 4 + 1] << 16) |
               (bytes[i + t * 4 + 2] << 8) | bytes[i + t * 4 + 3];
      }
      for (let t = 16; t < 64; t++) {
        const s0 = rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3);
        const s1 = rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10);
        w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0;
      }
      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (let t = 0; t < 64; t++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ ((~e) & g);
        const temp1 = (h + S1 + ch + SHA_K[t] + w[t]) >>> 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const temp2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + temp1) >>> 0;
        d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
      }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
    }
    return [h0, h1, h2, h3, h4, h5, h6, h7].map(v => v.toString(16).padStart(8, '0')).join('');
  }

  function makeSalt() {
    const buf = new Uint8Array(16);
    if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.getRandomValues) {
      globalThis.crypto.getRandomValues(buf);
    } else {
      for (let i = 0; i < 16; i++) buf[i] = Math.floor(Math.random() * 256);
    }
    return Array.from(buf, b => b.toString(16).padStart(2, '0')).join('');
  }

  function canonicalPass(cards) {
    return cards.slice().sort((a, b) => a - b).map(PC.cardCode).join(',');
  }

  function createPassCommitment(roundId, seat, cards, salt) {
    const s = salt || makeSalt();
    const canon = canonicalPass(cards);
    const commitment = sha256Hex('HRT|' + roundId + '|' + seat + '|' + s + '|' + canon);
    return { commitment, salt: s, canonical: canon };
  }

  function verifyPassCommitment(roundId, seat, cards, salt, expectedHash) {
    if (!Array.isArray(cards) || cards.length !== 3 || !salt || typeof expectedHash !== 'string') return false;
    return sha256Hex('HRT|' + roundId + '|' + seat + '|' + salt + '|' + canonicalPass(cards)) === expectedHash;
  }

  // --- Record Export / Import (HEARTS-RECORD v1) ---
  function formatCardsList(cards) {
    return cards.map(PC.cardCode).join(' ');
  }

  function parseCardsList(text) {
    const tokens = String(text || '').trim().split(/[\s,]+/).filter(Boolean);
    const out = [];
    for (const tok of tokens) {
      const id = PC.parseCard(tok);
      if (id < 0) return null;
      out.push(id);
    }
    return out;
  }

  function exportRecord(state) {
    const lines = [
      'HEARTS-RECORD v1',
      'RULES: ' + encodeRules(state.rules),
      'MODE: ' + (state.mode || 'solo'),
      'ROUND: ' + (state.roundId || ('r' + state.roundNum)),
      'PASSDIR: ' + (state.passDirection || 'none'),
      'LEADER: ' + (state.lastWinnerSeat || 0)
    ];
    if (state.puzzleId) lines.push('PUZZLE: ' + state.puzzleId);
    if (state.cryptoVerified) lines.push('CRYPTO: VERIFIED-SRA-V1');
    for (let i = 0; i < 4; i++) {
      lines.push('HAND' + i + ': ' + formatCardsList(state.initialHands[i] || []));
    }
    for (let i = 0; i < 4; i++) {
      if (state.exposedBySeat[i] && state.exposedBySeat[i].length > 0) {
        lines.push('EXP' + i + ': ' + formatCardsList(state.exposedBySeat[i]));
      }
    }
    if (state.passDirection !== 'none' && state.passHistory.every(p => Array.isArray(p) && p.length === 3)) {
      for (let i = 0; i < 4; i++) {
        lines.push('PASS' + i + ': ' + formatCardsList(state.passHistory[i]));
      }
    }
    const plays = state.moveLog.filter(m => m.type === 'play').map(m => m.seat + ':' + PC.cardCode(m.card));
    if (plays.length > 0) {
      lines.push('PLAYS: ' + plays.join(' '));
    }
    return lines.join('\n');
  }

  function importRecord(text) {
    const lines = String(text || '').replace(/\r/g, '').split('\n').map(l => l.trim()).filter(Boolean);
    if (lines.length < 5 || !/^HEARTS-RECORD v1$/i.test(lines[0])) {
      return { ok: false, error: 'Missing HEARTS-RECORD v1 header' };
    }
    const kv = {};
    for (let i = 1; i < lines.length; i++) {
      const idx = lines[i].indexOf(':');
      if (idx === -1) continue;
      kv[lines[i].slice(0, idx).trim().toUpperCase()] = lines[i].slice(idx + 1).trim();
    }
    const rules = decodeRules(kv.RULES || '');
    const hands = [];
    const seen = new Set();
    for (let i = 0; i < 4; i++) {
      const h = parseCardsList(kv['HAND' + i] || '');
      if (!h || h.length !== 13) return { ok: false, error: 'Invalid HAND' + i };
      for (const c of h) {
        if (seen.has(c)) return { ok: false, error: 'Duplicate card in hands' };
        seen.add(c);
      }
      hands.push(h);
    }
    if (seen.size !== 52) return { ok: false, error: 'Deck must contain all 52 unique cards' };

    const passDirection = ['left', 'right', 'across', 'none'].includes(kv.PASSDIR) ? kv.PASSDIR : getPassDirection(rules, 1);
    let st = createRound({
      rules,
      mode: kv.MODE || 'solo',
      roundId: kv.ROUND || 'imported',
      hands,
      passDirection,
      puzzleId: kv.PUZZLE || null,
      cryptoVerified: kv.CRYPTO === 'VERIFIED-SRA-V1',
      lastWinnerSeat: Number(kv.LEADER) || 0,
      skipExpose: !rules.gongZhuExpose
    });

    if (st.phase === 'expose') {
      for (let i = 0; i < 4; i++) {
        const exp = kv['EXP' + i] ? (parseCardsList(kv['EXP' + i]) || []) : [];
        const res = submitExpose(st, i, exp);
        if (!res.ok) return { ok: false, error: res.error };
        st = res.state;
      }
    }

    if (st.phase === 'passing' && kv.PASS0 && kv.PASS1 && kv.PASS2 && kv.PASS3) {
      for (let i = 0; i < 4; i++) {
        const p = parseCardsList(kv['PASS' + i]);
        if (!p || p.length !== 3) return { ok: false, error: 'Invalid PASS' + i };
        const res = submitPass(st, i, p);
        if (!res.ok) return { ok: false, error: res.error };
        st = res.state;
      }
    }

    if (kv.PLAYS && st.phase === 'playing') {
      const toks = kv.PLAYS.split(/\s+/).filter(Boolean);
      for (const tok of toks) {
        const m = tok.match(/^([0-3]):(.+)$/);
        if (!m) return { ok: false, error: 'Bad play token: ' + tok };
        const seat = Number(m[1]);
        const cid = PC.parseCard(m[2]);
        if (cid < 0) return { ok: false, error: 'Bad card code: ' + m[2] };
        const res = playCard(st, seat, cid);
        if (!res.ok) return { ok: false, error: 'Illegal replay step ' + tok + ': ' + res.error };
        st = res.state;
      }
    }

    return { ok: true, state: st };
  }

  // --- 10 Classic Hearts & Gong Zhu Tactical / Endgame Puzzles ---
  const PUZZLES = [
    {
      id: 'p1-avoid-queen',
      titleKey: 'pz1Title', descKey: 'pz1Desc', hintKey: 'pz1Hint',
      preset: 'classic', passDirection: 'none', kind: 'play',
      turn: 0, trickNumber: 5, heartsBroken: true,
      currentTrick: [{ seat: 2, card: 'SJ' }, { seat: 3, card: 'SQ' }],
      hands: [
        ['SA', 'S9', 'S4', 'H7', 'H5', 'D9', 'D3', 'C8'],
        ['S10', 'S5', 'S3', 'HK', 'H6', 'D10', 'D4', 'C7'],
        ['S8', 'S6', 'HA', 'H8', 'H2', 'DJ', 'D5', 'C6'],
        ['S7', 'S2', 'HQ', 'HJ', 'H4', 'DK', 'D2', 'C5']
      ],
      takenBySeat: [
        ['C2', 'C3', 'C4', 'CK', 'D6', 'D7', 'D8', 'DA'],
        ['CA', 'CQ', 'CJ', 'C10', 'C9', 'DQ', 'H3', 'H9'],
        ['H10', 'SJ', 'SQ', 'SK'], // placeholder normalized below
        []
      ],
      useAutoHistory: true
    },
    {
      id: 'p2-dump-queen',
      titleKey: 'pz2Title', descKey: 'pz2Desc', hintKey: 'pz2Hint',
      preset: 'classic', passDirection: 'none', kind: 'play',
      turn: 0, trickNumber: 4, heartsBroken: true,
      currentTrick: [{ seat: 3, card: 'DK' }],
      hands: [
        ['SQ', 'S8', 'S5', 'H10', 'H6', 'H3', 'CJ', 'C9', 'C4'],
        ['SA', 'S6', 'S3', 'HQ', 'H8', 'H2', 'D4', 'CQ', 'C5'],
        ['SK', 'S9', 'S2', 'HJ', 'H5', 'D7', 'D3', 'CK', 'C7'],
        ['S10', 'S7', 'S4', 'HA', 'HK', 'H9', 'D9', 'D5', 'C8']
      ],
      useAutoHistory: true
    },
    {
      id: 'p3-stop-moon',
      titleKey: 'pz3Title', descKey: 'pz3Desc', hintKey: 'pz3Hint',
      preset: 'classic', passDirection: 'none', kind: 'play',
      turn: 0, trickNumber: 9, heartsBroken: true,
      currentTrick: [{ seat: 1, card: 'H9' }, { seat: 2, card: 'HA' }, { seat: 3, card: 'H2' }],
      hands: [
        ['HK', 'H3', 'S8', 'D5'],
        ['H4', 'S6', 'D9', 'C4'],
        ['H5', 'SA', 'DA', 'CA'],
        ['H6', 'S4', 'D4', 'C5']
      ],
      moonSeedSeat: 2,
      moonHeartsSoFar: ['H7', 'H8', 'H10', 'HJ', 'HQ'],
      moonHasQueen: true,
      useAutoHistory: true
    },
    {
      id: 'p4-shoot-moon',
      titleKey: 'pz4Title', descKey: 'pz4Desc', hintKey: 'pz4Hint',
      preset: 'classic', passDirection: 'none', kind: 'play',
      turn: 0, trickNumber: 9, heartsBroken: true,
      currentTrick: [],
      hands: [
        ['SA', 'HA', 'HK', 'HQ'],
        ['S5', 'H7', 'H4', 'D3'],
        ['S6', 'H8', 'H5', 'D4'],
        ['S7', 'H9', 'H6', 'D5']
      ],
      moonSeedSeat: 0,
      moonHeartsSoFar: ['H2', 'H3', 'H10', 'HJ'],
      moonHasQueen: true,
      useAutoHistory: true
    },
    {
      id: 'p5-first-trick-safe',
      titleKey: 'pz5Title', descKey: 'pz5Desc', hintKey: 'pz5Hint',
      preset: 'classic', passDirection: 'none', kind: 'play',
      turn: 0, trickNumber: 0, heartsBroken: false,
      currentTrick: [{ seat: 2, card: 'C2' }, { seat: 3, card: 'CJ' }],
      hands: [
        ['CA', 'CK', 'C4', 'SA', 'SQ', 'S4', 'H10', 'H8', 'H3', 'DA', 'D9', 'D5', 'D2'],
        ['CQ', 'C9', 'C6', 'SK', 'S9', 'S6', 'S2', 'HA', 'H6', 'H2', 'DK', 'D7', 'D3'],
        ['C10', 'C7', 'C3', 'SJ', 'S8', 'S3', 'HK', 'HQ', 'H5', 'DQ', 'DJ', 'D8'],
        ['C8', 'C5', 'S10', 'S7', 'S5', 'HJ', 'H9', 'H7', 'H4', 'D10', 'D6', 'D4']
      ],
      useAutoHistory: true
    },
    {
      id: 'p6-void-setup',
      titleKey: 'pz6Title', descKey: 'pz6Desc', hintKey: 'pz6Hint',
      preset: 'classic', passDirection: 'left', kind: 'pass',
      hands: [
        ['SA', 'SK', 'S4', 'DA', 'D9', 'HA', 'HQ', 'H6', 'H4', 'H2', 'CK', 'C8', 'C5'],
        ['SQ', 'S10', 'S8', 'S3', 'DK', 'DQ', 'D6', 'H9', 'H7', 'H3', 'CA', 'C9', 'C2'],
        ['SJ', 'S9', 'S5', 'S2', 'DJ', 'D8', 'D4', 'HK', 'HJ', 'H5', 'CQ', 'C7', 'C4'],
        ['S7', 'S6', 'D10', 'D7', 'D5', 'D3', 'D2', 'H10', 'H8', 'CJ', 'C10', 'C6', 'C3']
      ]
    },
    {
      id: 'p7-omnibus-jack',
      titleKey: 'pz7Title', descKey: 'pz7Desc', hintKey: 'pz7Hint',
      preset: 'omnibus', passDirection: 'none', kind: 'play',
      turn: 0, trickNumber: 8, heartsBroken: true,
      currentTrick: [{ seat: 3, card: 'D10' }],
      hands: [
        ['DA', 'D5', 'S6', 'H4', 'C3'],
        ['DQ', 'D4', 'S5', 'H3', 'C4'],
        ['DJ', 'D3', 'S4', 'H5', 'C5'],
        ['D6', 'S3', 'H2', 'C6']
      ],
      useAutoHistory: true
    },
    {
      id: 'p8-gongzhu-pig',
      titleKey: 'pz8Title', descKey: 'pz8Desc', hintKey: 'pz8Hint',
      preset: 'gongzhu', passDirection: 'none', kind: 'play',
      turn: 0, trickNumber: 6, heartsBroken: true,
      currentTrick: [{ seat: 1, card: 'D8' }, { seat: 2, card: 'DJ' }, { seat: 3, card: 'D4' }],
      hands: [
        ['DK', 'D3', 'SA', 'S4', 'H7', 'H3', 'C5'],
        ['S8', 'S5', 'H8', 'H4', 'C8', 'C3'],
        ['S7', 'S3', 'H9', 'H5', 'C7', 'C4'],
        ['SQ', 'S6', 'H10', 'H6', 'C9', 'C2']
      ],
      useAutoHistory: true
    },
    {
      id: 'p9-gongzhu-transformer',
      titleKey: 'pz9Title', descKey: 'pz9Desc', hintKey: 'pz9Hint',
      preset: 'gongzhu', passDirection: 'none', kind: 'play',
      turn: 0, trickNumber: 7, heartsBroken: true,
      currentTrick: [{ seat: 2, card: 'C9' }, { seat: 3, card: 'CJ' }],
      hands: [
        ['C10', 'C3', 'S7', 'S4', 'D6', 'H4'],
        ['CA', 'C5', 'SA', 'S5', 'D5', 'H3'],
        ['C7', 'SK', 'S3', 'D4', 'H2'],
        ['C6', 'SQ', 'S2', 'D3', 'H5']
      ],
      useAutoHistory: true
    },
    {
      id: 'p10-endgame-exact',
      titleKey: 'pz10Title', descKey: 'pz10Desc', hintKey: 'pz10Hint',
      preset: 'classic', passDirection: 'none', kind: 'play',
      turn: 0, trickNumber: 10, heartsBroken: true,
      currentTrick: [],
      hands: [
        ['S9', 'H4', 'D6'],
        ['SQ', 'H9', 'D8'],
        ['SK', 'H6', 'DA'],
        ['S5', 'H3', 'D3']
      ],
      useAutoHistory: true
    }
  ];

  // Build a strictly card-conserved playable state from a puzzle definition
  function loadPuzzleState(puzzleId) {
    const pz = PUZZLES.find(p => p.id === puzzleId);
    if (!pz) return null;
    const rules = normalizeRules(RULE_PRESETS[pz.preset] || DEFAULT_RULES);
    rules.gongZhuExpose = false; // puzzles jump right into the tactical decision

    const parseArr = arr => arr.map(c => PC.parseCard(c));
    const hands = pz.hands.map(parseArr);
    const trickPlays = (pz.currentTrick || []).map(p => ({ seat: p.seat, card: PC.parseCard(p.card) }));

    // Ensure every card in hands + trick is unique and fill takenBySeat with all remaining cards so sum = 52!
    const used = new Set();
    for (const h of hands) for (const c of h) {
      if (c < 0 || used.has(c)) throw new Error('Duplicate or invalid card in puzzle ' + puzzleId);
      used.add(c);
    }
    for (const p of trickPlays) {
      if (p.card < 0 || used.has(p.card)) throw new Error('Duplicate trick card in puzzle ' + puzzleId);
      used.add(p.card);
    }

    const rem = [];
    for (let c = 0; c < 52; c++) if (!used.has(c)) rem.push(c);

    const takenBySeat = [[], [], [], []];
    const playedBySeat = [[], [], [], []];

    if (pz.moonSeedSeat != null) {
      const mSeat = pz.moonSeedSeat;
      const mustHave = [];
      for (const code of (pz.moonHeartsSoFar || [])) mustHave.push(PC.parseCard(code));
      if (pz.moonHasQueen) mustHave.push(CARD_SPADE_Q);
      for (const c of mustHave) {
        const idx = rem.indexOf(c);
        if (idx >= 0) {
          rem.splice(idx, 1);
          takenBySeat[mSeat].push(c);
          playedBySeat[mSeat].push(c);
        }
      }
      // Give shooter extra hearts so moon threat is obvious
      for (let i = rem.length - 1; i >= 0; i--) {
        if (suitOf(rem[i]) === 2) {
          const c = rem.splice(i, 1)[0];
          takenBySeat[mSeat].push(c);
          playedBySeat[(mSeat + 1) % 4].push(c);
        }
      }
    }

    // Distribute remaining cards evenly across takenBySeat & playedBySeat
    let idx = 0;
    for (const c of rem) {
      const s = idx % 4;
      takenBySeat[s].push(c);
      playedBySeat[(idx + 1) % 4].push(c);
      idx++;
    }
    for (const p of trickPlays) playedBySeat[p.seat].push(p.card);

    // Reconstruct pseudo initialHands (for export integrity, each seat gets 13 unique cards)
    const allCardsForInit = hands.map(h => h.slice());
    for (const p of trickPlays) allCardsForInit[p.seat].push(p.card);
    let fillIdx = 0;
    for (const c of rem) {
      while (allCardsForInit[fillIdx % 4].length >= 13) fillIdx++;
      allCardsForInit[fillIdx % 4].push(c);
      fillIdx++;
    }
    // Wait: moonSeedSeat hearts should also appear in playedBySeat correctly without dupes
    const playedSeen = new Set();
    const cleanPlayed = [[], [], [], []];
    for (let s = 0; s < 4; s++) {
      for (const c of playedBySeat[s]) {
        if (!playedSeen.has(c)) {
          playedSeen.add(c);
          cleanPlayed[s].push(c);
        }
      }
    }

    const st = {
      roundNum: 1,
      roundId: 'pz-' + pz.id,
      mode: 'puzzle',
      puzzleId: pz.id,
      rules,
      phase: pz.kind === 'pass' ? 'passing' : 'playing',
      passDirection: pz.passDirection || 'none',
      initialHands: allCardsForInit.map(h => sortBySuit(h, true)),
      hands: hands.map(h => sortBySuit(h, true)),
      exposedBySeat: [[], [], [], []],
      exposeSubmitted: [true, true, true, true],
      pendingPass: [null, null, null, null],
      passHistory: [null, null, null, null],
      passCommitments: [null, null, null, null],
      currentTrick: trickPlays,
      tricks: [],
      takenBySeat,
      playedBySeat: cleanPlayed,
      voidSuits: [[false, false, false, false], [false, false, false, false], [false, false, false, false], [false, false, false, false]],
      suitPlayedOnce: [true, true, true, true],
      heartsBroken: Boolean(pz.heartsBroken),
      leader: trickPlays.length > 0 ? trickPlays[0].seat : (pz.turn || 0),
      turn: pz.turn || 0,
      trickNumber: pz.trickNumber || 0,
      moveLog: [],
      roundScore: null,
      cryptoVerified: false,
      lastWinnerSeat: 0,
      hiddenSeats: [false, false, false, false],
      seq: 0,
      controllerEpoch: 0,
      processedReqIds: []
    };
    return st;
  }

  function sanitizeStateForPlayer(state, seat) {
    return createVisibleState(state, seat);
  }

  function recordReqId(list, reqId) {
    const out = Array.isArray(list) ? list.slice() : [];
    if (typeof reqId === 'string' && reqId.length > 0 && !out.includes(reqId)) {
      out.push(reqId);
      if (out.length > 64) out.splice(0, out.length - 64);
    }
    return out;
  }

  function applyAction(state, action) {
    if (!state || !action || typeof action !== 'object') {
      return { ok: false, error: 'Invalid action', state };
    }
    // Check idempotency, monotonic seq, and controllerEpoch BEFORE phase/ended guards.
    const reqId = typeof action.reqId === 'string' ? action.reqId : null;
    if (reqId && Array.isArray(state.processedReqIds) && state.processedReqIds.includes(reqId)) {
      return { ok: true, state, duplicate: true };
    }
    const curSeq = Number.isInteger(state.seq) ? state.seq : 0;
    if (action.seq !== undefined) {
      if (typeof action.seq !== 'number' || !Number.isFinite(action.seq) || action.seq < curSeq) {
        return { ok: true, state, stale: true };
      }
    }
    const curEpoch = Number.isInteger(state.controllerEpoch) ? state.controllerEpoch : 0;
    if (action.controllerEpoch !== undefined) {
      if (typeof action.controllerEpoch !== 'number' || !Number.isFinite(action.controllerEpoch) || action.controllerEpoch !== curEpoch) {
        return { ok: true, state, staleEpoch: true };
      }
    }

    if (action.type === 'reconnectTakeover') {
      const next = cloneState(state);
      next.seq = curSeq + 1;
      next.controllerEpoch = curEpoch + 1;
      next.processedReqIds = recordReqId(state.processedReqIds, reqId);
      return { ok: true, state: next };
    }

    let res;
    if (action.type === 'expose') res = submitExpose(state, action.seat, action.cards);
    else if (action.type === 'pass') res = submitPass(state, action.seat, action.cards);
    else if (action.type === 'play') res = playCard(state, action.seat, action.card);
    else return { ok: false, error: 'Unknown action type', state };

    if (!res.ok) return { ok: false, error: res.error, state };
    const next = res.state;
    next.seq = curSeq + 1;
    next.controllerEpoch = curEpoch;
    next.processedReqIds = recordReqId(state.processedReqIds, reqId);
    return Object.assign({}, res, { state: next });
  }

  const api = {
    CARD_CLUB2,
    CARD_CLUB10,
    CARD_DIAMD_J,
    CARD_HEART_A,
    CARD_SPADE_A,
    CARD_SPADE_Q,
    CARD_SPADE_K,
    EXPOSABLE_CARDS,
    PASS_CYCLE,
    DEFAULT_RULES,
    RULE_PRESETS,
    PUZZLES,
    suitOf,
    faceOf,
    rankVal,
    nz,
    normalizeRules,
    isLowScoreWins,
    encodeRules,
    decodeRules,
    ruleSummaryKey,
    getPassDirection,
    getPassTargetSeat,
    sortBySuit,
    sortByRank,
    gongZhuHeartPoint,
    isPenaltyCard,
    isSpecialCard,
    exposedCardOwner,
    trickWinner,
    scoreTakenCards,
    getLegalPlaysFromView,
    getLegalPlays,
    createRng,
    shuffleDeck,
    dealFourHands,
    findClub2Owner,
    cloneState,
    createRound,
    submitExpose,
    submitPass,
    playCard,
    applyAction,
    createVisibleState,
    sanitizeStateForPlayer,
    sha256Hex,
    canonicalPass,
    createPassCommitment,
    verifyPassCommitment,
    exportRecord,
    importRecord,
    loadPuzzleState
  };

  root.HeartsCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
