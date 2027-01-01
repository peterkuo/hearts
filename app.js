/*
 * Hearts / Gong Zhu (傷心小棧 / 拱豬) UI Controller.
 * Zero external dependencies / Zero CDN.
 * Supports Solo vs AI (Lv.1-6), Pass & Play (anti-peek curtain), Online P2P
 * (Mental Poker SRA 13-card deal + SHA-256 Commit-Reveal pass phase + 8 spectators),
 * 4-tab mobile layout (Table / Tracker / Record / Eval), Card Tracker with Void detection,
 * Real-time Evaluation, 10 Tactical Puzzles, HEARTS-RECORD v1 save/load, and 18 languages.
 * MIT License (c) 2026 TaiOne.
 */
(() => {
  'use strict';

  const C = window.HeartsCore;
  const AI = window.HeartsAI;
  const PC = window.PokerCards;
  const MP = window.MentalPoker;
  const P2P = window.HeartsP2P || null;

  const STORE_KEY = 'hearts:v1:state';
  const LANG_KEY = 'hearts:v1:lang';
  const SUPPORTED_LANGS = Object.keys(messages);
  const COMPASS_KEYS = ['south', 'west', 'north', 'east'];

  // Safe browser storage wrapper (handles private mode / quota errors gracefully)
  const memStore = new Map();
  function safeGet(key) {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return memStore.get(key) || null;
    }
  }
  function safeSet(key, val) {
    try {
      window.localStorage.setItem(key, val);
    } catch {
      memStore.set(key, val);
    }
  }
  function safeRemove(key) {
    try {
      window.localStorage.removeItem(key);
    } catch {
      memStore.delete(key);
    }
  }

  function showFatal(msg) {
    const ov = document.getElementById('fatalOverlay');
    const txt = document.getElementById('fatalMsg');
    if (txt) txt.textContent = String(msg || 'Unexpected error');
    if (ov) ov.hidden = false;
  }
  window.addEventListener('error', ev => {
    if (ev && ev.message) showFatal(ev.message);
  });
  window.addEventListener('unhandledrejection', ev => {
    const reason = ev && ev.reason ? (ev.reason.message || String(ev.reason)) : 'Promise rejected';
    showFatal(reason);
  });

  // Persistent app preferences & separated scoreboards
  const defaultPrefs = () => ({
    schemaVersion: 1,
    aiLevel: 3,
    felt: 'pine',
    shellTheme: 'warm',
    shellCustomColor: '#e6dfd3',
    sideWidth: 336,
    fourColor: false,
    sortAlt: true, // alternating clubs/diamonds/spades/hearts
    mode: 'solo',
    seats: [
      { kind: 'human', aiLevel: 3 },
      { kind: 'ai', aiLevel: 3 },
      { kind: 'ai', aiLevel: 3 },
      { kind: 'ai', aiLevel: 3 }
    ],
    assistPolicy: 'all', // 'off' | 'all' | 'seat0'
    rules: Object.assign({}, C.DEFAULT_RULES),
    scoresSolo: { rounds: 0, totals: [0, 0, 0, 0] },
    scoresMulti: { rounds: 0, totals: [0, 0, 0, 0] },
    matchRound: 1,
    lastWinnerSeat: 0
  });

  function loadPrefs() {
    const raw = safeGet(STORE_KEY);
    if (!raw) return defaultPrefs();
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return defaultPrefs();
      const base = defaultPrefs();
      const out = Object.assign(base, parsed);
      out.rules = C.normalizeRules(parsed.rules || base.rules);
      out.aiLevel = Math.max(1, Math.min(6, Number(parsed.aiLevel) || 3));
      if (!['pine', 'linen', 'navy', 'dark'].includes(out.felt)) out.felt = 'pine';
      if (!Array.isArray(out.seats) || out.seats.length !== 4) out.seats = base.seats;
      if (!['off', 'all', 'seat0'].includes(out.assistPolicy)) out.assistPolicy = 'all';
      if (!['solo', 'local', 'p2p'].includes(out.mode)) out.mode = 'solo';
      if (!out.scoresSolo || !Array.isArray(out.scoresSolo.totals)) out.scoresSolo = base.scoresSolo;
      if (!out.scoresMulti || !Array.isArray(out.scoresMulti.totals)) out.scoresMulti = base.scoresMulti;
      return out;
    } catch {
      return defaultPrefs();
    }
  }

  let prefs = loadPrefs();
  function savePrefs() {
    safeSet(STORE_KEY, JSON.stringify(prefs));
  }

  // Runtime game state
  let currentLang = 'en';
  let state = null;
  let undoStack = [];
  let redoStack = [];
  let selectedCards = [];
  let evalEnabled = false;
  let evalCache = null;
  let viewSeat = 0; // perspective seat (always 0 in solo, rotating in local, assigned seat in P2P)
  let curtainPendingSeat = null;
  let aiTimer = null;
  let aiEpoch = 0;
  let trickHoldTimer = null;
  let lastCompletedTrick = null;
  let pendingUndoCallback = null;
  let sortMode = 'suit'; // 'suit' | 'rank'
  let scoredCurrentRound = false;
  let resultDismissed = false;
  let toastTimer = null;

  // P2P runtime state
  let p2p = null;
  let p2pRole = 'player'; // 'player' | 'spectator'
  let p2pRoomCode = '';
  let p2pMySeat = 0;
  let p2pSeatPeers = [null, null, null, null];
  let p2pSeatTokens = [null, null, null, null];
  let p2pDisconnectTimers = new Map();
  let p2pCommitState = null; // { roundId, commits[4], reveals[4], salts[4], myCards }

  function t(key, vars) {
    const dict = messages[currentLang] || messages.en;
    let str = dict[key] != null ? dict[key] : (messages.en[key] != null ? messages.en[key] : '');
    if (vars) {
      for (const [k, v] of Object.entries(vars)) {
        str = str.replaceAll('{' + k + '}', String(v));
      }
    }
    return str;
  }

  function seatName(seat) {
    const dir = t(COMPASS_KEYS[seat]);
    if (prefs.mode === 'local' && state?.mode !== 'puzzle') {
      if (prefs.seats[seat]?.kind === 'human') {
        const tag = dir + ' ' + (seat + 1);
        return (seat === viewSeat && curtainPendingSeat == null) ? t('seatYou', { dir: tag }) : tag;
      }
      return dir;
    }
    if (p2p) {
      if (p2pRole === 'player' && seat === p2pMySeat) return t('seatYou', { dir });
      return dir;
    }
    return seat === 0 ? t('seatYou', { dir }) : dir;
  }

  function seatIsHuman(seat) {
    if (p2p) {
      if (p2pRole === 'spectator') return false;
      return seat === p2pMySeat;
    }
    if (prefs.mode === 'solo' || state?.mode === 'puzzle') return seat === 0;
    return prefs.seats[seat]?.kind === 'human';
  }

  function seatAiLevel(seat) {
    return Math.max(1, Math.min(6, Number(prefs.seats[seat]?.aiLevel || prefs.aiLevel) || 3));
  }

  function activeScoreBucket() {
    if (prefs.mode === 'solo' || state?.mode === 'puzzle') return prefs.scoresSolo;
    return prefs.scoresMulti;
  }

  function toast(text) {
    const el = document.getElementById('appToast');
    if (!el) return;
    el.textContent = text;
    try {
      if (typeof el.showPopover === 'function') {
        if (!el.matches(':popover-open')) el.showPopover();
      } else {
        el.hidden = false;
      }
    } catch {
      el.hidden = false;
    }
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      try {
        if (typeof el.hidePopover === 'function' && el.matches(':popover-open')) el.hidePopover();
        else el.hidden = true;
      } catch {
        el.hidden = true;
      }
    }, 1800);
  }

  // Expose update guard for site.js
  window.heartsCanRefresh = () => !state || state.phase === 'ended' || state.moveLog.length === 0;

  // --- Language Detection & Applying ---
  function resolveInitialLang() {
    const params = new URLSearchParams(location.search);
    const qLang = params.get('lang');
    if (qLang && SUPPORTED_LANGS.includes(qLang)) return qLang;
    const saved = safeGet(LANG_KEY);
    if (saved && SUPPORTED_LANGS.includes(saved)) return saved;
    return detectLanguage(navigator.languages, navigator.language);
  }

  function applyLanguage(lang, saveManual) {
    currentLang = SUPPORTED_LANGS.includes(lang) ? lang : 'en';
    if (saveManual === true) safeSet(LANG_KEY, currentLang);
    if (saveManual === false) safeRemove(LANG_KEY);
    document.documentElement.lang = currentLang;
    document.documentElement.dir = currentLang === 'ar' ? 'rtl' : 'ltr';
    document.title = t('appTitle');
    const verEl = document.getElementById('version');
    if (verEl) verEl.textContent = RELEASE + ' by TaiOne';

    document.querySelectorAll('[data-text]').forEach(el => {
      const key = el.dataset.text;
      if (key === 'download' || key === 'browserUpdates' || key === 'updates') {
        if (key === 'updates' || key === 'browserUpdates') {
          el.textContent = t(key);
          return;
        }
      }
      if (el.id === 'offline') return;
      el.textContent = t(key);
    });
    const offlineSpan = document.querySelector('#offline [data-text="download"]');
    if (offlineSpan) offlineSpan.textContent = t('download');
    const moreLink = document.getElementById('moreAppsLink');
    if (moreLink) moreLink.textContent = t('moreApps');
    const shareBtn = document.getElementById('shareBtn');
    if (shareBtn) { shareBtn.setAttribute('aria-label', t('share')); shareBtn.title = t('share'); }
    const helpBtn = document.getElementById('help');
    if (helpBtn) { helpBtn.setAttribute('aria-label', t('help')); helpBtn.title = t('help'); }
    const resClose = document.getElementById('resultCloseBtn');
    if (resClose) { resClose.setAttribute('aria-label', t('close')); resClose.title = t('close'); }
    const swatchKeys = { warm: 'shellWarm', parchment: 'shellParchment', moss: 'shellMoss', stone: 'shellStone', pineDark: 'shellPineDark', walnut: 'shellWalnut' };
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      const lbl = t(swatchKeys[btn.dataset.swatch] || 'shellWarm');
      if (lbl) { btn.setAttribute('aria-label', lbl); btn.title = lbl; }
    });
    const sg = document.getElementById('helpShellSwatches'); if (sg) sg.setAttribute('aria-label', t('shellTheme'));
    const cl = document.getElementById('helpShellColor')?.closest('.shell-swatch-custom'); if (cl) cl.title = t('shellCustom');
    const ci = document.getElementById('helpShellColor'); if (ci) ci.setAttribute('aria-label', t('shellCustom'));

    populateLangSelect();
    populateLevelSelect();
    renderAll();
  }

  function populateLangSelect() {
    const sel = document.getElementById('language');
    if (!sel) return;
    const saved = safeGet(LANG_KEY);
    sel.replaceChildren();
    const autoOpt = document.createElement('option');
    autoOpt.value = 'auto';
    autoOpt.textContent = t('auto');
    sel.append(autoOpt);
    for (const code of SUPPORTED_LANGS) {
      const opt = document.createElement('option');
      opt.value = code;
      opt.textContent = messages[code].name;
      sel.append(opt);
    }
    sel.value = saved && SUPPORTED_LANGS.includes(saved) ? saved : 'auto';
  }

  function populateLevelSelect() {
    const sel = document.getElementById('levelSelect');
    if (!sel) return;
    sel.replaceChildren();
    for (let lv = 1; lv <= 6; lv++) {
      const opt = document.createElement('option');
      opt.value = String(lv);
      opt.textContent = t('aiLevel', { n: lv });
      sel.append(opt);
    }
    sel.value = String(prefs.aiLevel);
  }

  function applyAppearance() {
    document.documentElement.dataset.felt = prefs.felt || 'pine';
    const fs2 = document.getElementById('helpFeltSelect');
    if (fs2) fs2.value = prefs.felt;
    const fc2 = document.getElementById('helpFourColor');
    if (fc2) fc2.checked = Boolean(prefs.fourColor);
    const sp2 = document.getElementById('helpAiSpeedSelect');
    if (sp2) sp2.value = prefs.aiSpeed || 'normal';
    applyShellTheme();
    applySideWidth(prefs.sideWidth);
  }

  const SHELL_PRESETS = {
    warm: { tone: 'light', bg: '#f4f1e8' },
    parchment: { tone: 'light', bg: '#ded8ca' },
    moss: { tone: 'light', bg: '#d1ddd5' },
    stone: { tone: 'light', bg: '#d7dcd9' },
    pineDark: { tone: 'dark', bg: '#17211d' },
    walnut: { tone: 'dark', bg: '#1e1b18' }
  };
  const SHELL_CUSTOM_VARS = ['--bg', '--surface', '--surface-2', '--line', '--ink', '--muted', '--accent', '--accent-ink', '--danger'];
  function parseHexColor(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return null;
    const v = parseInt(m[1], 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  }
  function rgbToHex(rgb) {
    return '#' + rgb.map(n => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')).join('');
  }
  function mixRgb(a, b, r) { return [a[0] + (b[0] - a[0]) * r, a[1] + (b[1] - a[1]) * r, a[2] + (b[2] - a[2]) * r]; }
  function relLum(rgb) {
    const f = c => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
  }
  function contrastRatio(a, b) {
    const l1 = relLum(a), l2 = relLum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }
  function applyShellTheme() {
    const root = document.documentElement;
    const theme = prefs.shellTheme || 'warm';
    const customHex = parseHexColor(prefs.shellCustomColor) ? prefs.shellCustomColor : '#e6dfd3';
    for (const v of SHELL_CUSTOM_VARS) root.style.removeProperty(v);
    let metaBg = '#f4f1e8';
    if (theme === 'custom') {
      const bg = parseHexColor(customHex);
      const isDark = relLum(bg) < 0.25;
      const white = [255, 255, 255], black = [0, 0, 0];
      const surface = isDark ? mixRgb(bg, white, 0.065) : mixRgb(bg, white, relLum(bg) > 0.78 ? 0.55 : 0.28);
      const surface2 = isDark ? mixRgb(bg, white, 0.13) : mixRgb(bg, black, 0.075);
      const line = isDark ? mixRgb(bg, white, 0.26) : mixRgb(bg, black, 0.18);
      let ink = isDark ? [237, 244, 240] : [22, 24, 21];
      if (contrastRatio(ink, bg) < 7 || contrastRatio(ink, surface) < 7) {
        ink = contrastRatio(white, bg) >= contrastRatio(black, bg) ? white : black;
      }
      const tone = relLum(ink) > 0.5 ? 'dark' : 'light';
      let muted = mixRgb(ink, surface, 0.28);
      if (contrastRatio(muted, surface) < 4.8) muted = mixRgb(ink, surface, 0.16);
      root.dataset.shell = 'custom';
      root.dataset.themeTone = tone;
      root.style.setProperty('--bg', rgbToHex(bg));
      root.style.setProperty('--surface', rgbToHex(surface));
      root.style.setProperty('--surface-2', rgbToHex(surface2));
      root.style.setProperty('--line', rgbToHex(line));
      root.style.setProperty('--ink', rgbToHex(ink));
      root.style.setProperty('--muted', rgbToHex(muted));
      root.style.setProperty('--accent', tone === 'dark' ? '#83d4ad' : '#254a3c');
      root.style.setProperty('--accent-ink', tone === 'dark' ? '#102019' : '#f7f9f8');
      root.style.setProperty('--danger', tone === 'dark' ? '#ff8a80' : '#a8261c');
      metaBg = rgbToHex(bg);
    } else {
      const preset = SHELL_PRESETS[theme] || SHELL_PRESETS.warm;
      root.dataset.shell = SHELL_PRESETS[theme] ? theme : 'warm';
      root.dataset.themeTone = preset.tone;
      metaBg = preset.bg;
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', metaBg);
    const activeKey = theme === 'custom' ? 'custom' : (SHELL_PRESETS[theme] ? theme : 'warm');
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      const on = btn.dataset.swatch === activeKey;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-checked', String(on));
    });
    const cw = document.getElementById('helpShellColor')?.closest('.shell-swatch-custom'); if (cw) cw.classList.toggle('active', activeKey === 'custom');
    const ci = document.getElementById('helpShellColor'); if (ci) ci.value = customHex;
  }
  function trackerSuitColor(suit) {
    if (prefs.fourColor) return ['var(--suit-club)', 'var(--suit-diamond)', 'var(--suit-red)', 'var(--suit-black)'][suit];
    return suit === 1 || suit === 2 ? 'var(--suit-red)' : 'var(--suit-black)';
  }
  function clampSideWidth(w) {
    const maxW = Math.min(640, Math.max(300, Math.floor((window.innerWidth || 1280) * 0.5)));
    return Math.max(300, Math.min(maxW, Math.round(Number(w) || 336)));
  }
  function applySideWidth(w) {
    const clamped = clampSideWidth(w);
    prefs.sideWidth = clamped;
    document.documentElement.style.setProperty('--side-w', clamped + 'px');
    const res = document.getElementById('sideResizer');
    if (res) {
      res.setAttribute('aria-valuemax', String(Math.min(640, Math.max(300, Math.floor((window.innerWidth || 1280) * 0.5)))));
      res.setAttribute('aria-valuenow', String(clamped));
    }
  }

  // --- Timers ---
  function clearTimers() {
    aiEpoch++;
    if (aiTimer) { clearTimeout(aiTimer); aiTimer = null; }
    if (trickHoldTimer) { clearTimeout(trickHoldTimer); trickHoldTimer = null; }
  }

  // --- Start / Reset Round ---
  function startNewRound(opts) {
    clearTimers();
    lastCompletedTrick = null;
    selectedCards = [];
    evalCache = null;
    scoredCurrentRound = false;
    resultDismissed = false;
    undoStack = [];
    redoStack = [];
    const o = opts || {};
    const rules = C.normalizeRules(o.rules || prefs.rules);
    const roundNum = o.nextRound ? (prefs.matchRound + 1) : (o.roundNum || prefs.matchRound || 1);
    prefs.matchRound = roundNum;

    let hands = o.hands || null;
    let cryptoVerified = Boolean(o.cryptoVerified);
    if (!hands && !p2p && MP && !o.skipSra) {
      // Single-player / local pass-and-play optional fast SRA check skipped for instant 1-ms start;
      // SRA full 257-bit encryption runs automatically in P2P rooms!
      hands = C.dealFourHands();
    }

    state = C.createRound({
      rules,
      mode: o.mode || prefs.mode,
      roundNum,
      hands,
      cryptoVerified,
      lastWinnerSeat: prefs.lastWinnerSeat || 0
    });

    viewSeat = determineNextViewSeat();
    savePrefs();
    renderAll();

    if (prefs.mode === 'local' && state.mode !== 'puzzle') {
      maybeShowLocalCurtain();
    }
    scheduleAiIfNeeded();
  }

  function determineNextViewSeat() {
    if (p2p) return p2pRole === 'spectator' ? 0 : p2pMySeat;
    if (prefs.mode === 'solo' || state?.mode === 'puzzle') return 0;
    if (!state) return 0;
    if (state.phase === 'expose') {
      for (let s = 0; s < 4; s++) if (seatIsHuman(s) && !state.exposeSubmitted[s]) return s;
    }
    if (state.phase === 'passing') {
      for (let s = 0; s < 4; s++) if (seatIsHuman(s) && !state.pendingPass[s]) return s;
    }
    if (state.phase === 'playing' && seatIsHuman(state.turn)) return state.turn;
    return viewSeat;
  }

  function humanSeatsCount() {
    if (prefs.mode === 'solo' || state?.mode === 'puzzle') return 1;
    let k = 0;
    for (let s = 0; s < 4; s++) if (prefs.seats[s]?.kind === 'human') k++;
    return k;
  }

  function maybeShowLocalCurtain() {
    if (prefs.mode !== 'local' || humanSeatsCount() < 2 || !state || state.phase === 'ended') {
      curtainPendingSeat = null;
      document.getElementById('passCurtain').hidden = true;
      return;
    }
    const nextSeat = determineNextViewSeat();
    if (seatIsHuman(nextSeat)) {
      curtainPendingSeat = nextSeat;
      viewSeat = nextSeat;
      const curtain = document.getElementById('passCurtain');
      document.getElementById('curtainTitle').textContent = t('passCurtainTitle', { name: seatName(nextSeat) });
      document.getElementById('curtainDesc').textContent = t('passCurtainDesc');
      curtain.hidden = false;
      renderAll();
    }
  }

  // --- Record Undo Snapshot ---
  function pushUndo() {
    if (!state) return;
    undoStack.push(C.cloneState(state));
    if (undoStack.length > 160) undoStack.shift();
    redoStack = [];
  }

  function performUndoNow() {
    if (undoStack.length === 0) return;
    clearTimers();
    lastCompletedTrick = null;
    redoStack.push(C.cloneState(state));
    // Pop back to last human decision point in solo mode so player doesn't undo one AI step at a time
    let restored = undoStack.pop();
    if (prefs.mode === 'solo' && state.mode !== 'puzzle') {
      while (undoStack.length > 0 && restored.phase === 'playing' && restored.turn !== 0) {
        redoStack.push(restored);
        restored = undoStack.pop();
      }
    }
    if (scoredCurrentRound && state.phase === 'ended' && restored.phase !== 'ended') {
      const bucket = activeScoreBucket();
      if (state.roundScore) {
        for (let s = 0; s < 4; s++) bucket.totals[s] = C.nz(bucket.totals[s] - state.roundScore.deltas[s]);
        bucket.rounds = Math.max(0, bucket.rounds - 1);
      }
      scoredCurrentRound = false;
      savePrefs();
    }
    state = restored;
    selectedCards = [];
    evalCache = null;
    resultDismissed = false;
    viewSeat = determineNextViewSeat();
    renderAll();
    scheduleAiIfNeeded();
  }

  function requestUndo() {
    if (undoStack.length === 0) return;
    if (p2p) {
      if (p2pRole === 'spectator') return;
      const anyOtherHuman = [0, 1, 2, 3].some(s => s !== p2pMySeat && p2pSeatPeers[s]);
      if (!anyOtherHuman) {
        performUndoNow();
        toast(t('undoAccepted'));
        return;
      }
      p2p.broadcast({ type: 'undo_req', seat: p2pMySeat, roundId: state?.roundId }, 'player');
      toast(t('undoReqSent'));
      return;
    }
    if (prefs.mode === 'solo' || humanSeatsCount() <= 1 || state?.mode === 'puzzle') {
      performUndoNow();
      toast(t('undoAccepted'));
      return;
    }
    // Pass & Play: Human-to-Human consent rule!
    const asker = seatName(viewSeat);
    openUndoConsentDialog(asker, ok => {
      if (ok) { performUndoNow(); toast(t('undoAccepted')); }
      else toast(t('undoDenied'));
    });
  }

  function performForward() {
    if (redoStack.length === 0) return;
    clearTimers();
    lastCompletedTrick = null;
    undoStack.push(C.cloneState(state));
    state = redoStack.pop();
    if (state.phase === 'ended' && state.roundScore && !scoredCurrentRound) {
      applyRoundScoreToBucket();
    }
    selectedCards = [];
    evalCache = null;
    resultDismissed = state.phase === 'ended' ? resultDismissed : false;
    viewSeat = determineNextViewSeat();
    renderAll();
  }

  function openUndoConsentDialog(askerName, cb) {
    pendingUndoCallback = cb;
    document.getElementById('undoReqDesc').textContent = t('undoRequestDesc', { name: askerName });
    document.getElementById('undoReqDialog').showModal();
  }

  function applyRoundScoreToBucket() {
    if (scoredCurrentRound || !state || !state.roundScore) return;
    if (state.mode === 'puzzle') { scoredCurrentRound = true; return; }
    const bucket = activeScoreBucket();
    for (let s = 0; s < 4; s++) {
      bucket.totals[s] = C.nz(bucket.totals[s] + state.roundScore.deltas[s]);
    }
    bucket.rounds += 1;
    prefs.lastWinnerSeat = state.lastWinnerSeat || 0;
    scoredCurrentRound = true;
    savePrefs();
  }

  // --- Core Actions (Expose / Pass / Play) ---
  function handleCardClick(cardId) {
    if (!state || curtainPendingSeat != null) return;
    if (p2pRole === 'spectator') return;

    if (state.phase === 'expose') {
      if (!seatIsHuman(viewSeat)) return;
      if (!C.EXPOSABLE_CARDS.includes(cardId)) {
        toast(t('exposeOnlyKey'));
        return;
      }
      const idx = selectedCards.indexOf(cardId);
      if (idx >= 0) selectedCards.splice(idx, 1);
      else selectedCards.push(cardId);
      renderHand();
      renderActionButtons();
      return;
    }

    if (state.phase === 'passing') {
      if (!seatIsHuman(viewSeat)) return;
      const idx = selectedCards.indexOf(cardId);
      if (idx >= 0) selectedCards.splice(idx, 1);
      else if (selectedCards.length < 3) selectedCards.push(cardId);
      else {
        selectedCards.shift();
        selectedCards.push(cardId);
      }
      renderHand();
      renderActionButtons();
      return;
    }

    if (state.phase === 'playing') {
      if (trickHoldTimer) return;
      if (!seatIsHuman(state.turn) || state.turn !== viewSeat) return;
      const legal = C.getLegalPlays(state, state.turn);
      if (!legal.includes(cardId)) {
        toast(explainIllegalPlay(cardId));
        return;
      }
      if (selectedCards.length === 1 && selectedCards[0] === cardId) {
        submitHumanPlay(cardId);
      } else {
        selectedCards = [cardId];
        renderHand();
        renderActionButtons();
      }
    }
  }

  function explainIllegalPlay(cardId) {
    if (state.currentTrick.length === 0) {
      if (state.trickNumber === 0 && state.rules.firstLead === 'club2' && state.hands[state.turn].includes(C.CARD_CLUB2)) {
        return t('errMustClub2');
      }
      if (state.rules.breakHearts && !state.heartsBroken && C.suitOf(cardId) === 2) {
        return t('errHeartsNotBroken');
      }
      return t('errExposedGuard');
    }
    if (state.trickNumber === 0 && state.rules.firstTrickNoPoints && C.isPenaltyCard(cardId, state.rules)) {
      return t('errFirstTrickNoPts');
    }
    const leadSuit = C.suitOf(state.currentTrick[0].card);
    if (C.suitOf(cardId) !== leadSuit) return t('errMustFollowSuit');
    return t('errExposedGuard');
  }

  function handlePrimaryAction() {
    if (!state || curtainPendingSeat != null) return;
    if (state.phase === 'ended' && resultDismissed) {
      resultDismissed = false;
      renderRoundResult();
      renderActionButtons();
      return;
    }
    if (state.phase === 'expose') {
      submitHumanExpose(selectedCards.slice());
      return;
    }
    if (state.phase === 'passing') {
      if (selectedCards.length !== 3) { toast(t('need3Pass')); return; }
      submitHumanPass(selectedCards.slice());
      return;
    }
    if (state.phase === 'playing') {
      if (selectedCards.length !== 1) {
        const legal = C.getLegalPlays(state, state.turn);
        if (legal.length === 1) submitHumanPlay(legal[0]);
        else toast(t('pickOneCard'));
        return;
      }
      submitHumanPlay(selectedCards[0]);
    }
  }

  function submitHumanExpose(cards) {
    const seat = viewSeat;
    if (!seatIsHuman(seat)) return;
    if (p2p) {
      p2p.broadcast({ type: 'expose', seat, cards, roundId: state.roundId });
    }
    pushUndo();
    const res = C.submitExpose(state, seat, cards);
    if (!res.ok) { undoStack.pop(); toast(res.error); return; }
    state = res.state;
    selectedCards = [];
    evalCache = null;
    if (p2p && p2p.isHost) {
      if (state.phase === 'playing') p2p.broadcast({ type: 'phase_playing', leader: state.leader });
      broadcastSpectatorSync();
    }
    if (prefs.mode === 'local' && state.phase === 'expose') {
      const prev = viewSeat;
      viewSeat = determineNextViewSeat();
      if (viewSeat !== prev && humanSeatsCount() >= 2) maybeShowLocalCurtain();
    } else if (state.phase !== 'expose') {
      viewSeat = determineNextViewSeat();
      if (prefs.mode === 'local' && humanSeatsCount() >= 2) maybeShowLocalCurtain();
    }
    renderAll();
    scheduleAiIfNeeded();
  }

  function submitHumanPass(cards) {
    const seat = viewSeat;
    if (!seatIsHuman(seat) || cards.length !== 3) return;
    if (p2p) {
      // Simultaneous SHA-256 Commit-Reveal pass phase! Prevent duplicate/conflicting re-commits.
      if (p2pCommitState && p2pCommitState.roundId === state.roundId && p2pCommitState.commits[seat]) {
        return;
      }
      const com = C.createPassCommitment(state.roundId, seat, cards);
      if (!p2pCommitState || p2pCommitState.roundId !== state.roundId) {
        p2pCommitState = { roundId: state.roundId, commits: [null, null, null, null], reveals: [null, null, null, null], salts: [null, null, null, null], myCards: null };
      }
      p2pCommitState.commits[seat] = com.commitment;
      p2pCommitState.salts[seat] = com.salt;
      p2pCommitState.myCards = cards.slice();
      p2p.broadcast({ type: 'pass_commit', seat, commitment: com.commitment, roundId: state.roundId });
      selectedCards = [];
      toast(t('passCommitted'));
      if (p2p.isHost) checkHostAiCommits();
      maybeRevealMyPass();
      renderAll();
      return;
    }
    pushUndo();
    const res = C.submitPass(state, seat, cards);
    if (!res.ok) { undoStack.pop(); toast(res.error); return; }
    state = res.state;
    selectedCards = [];
    evalCache = null;
    if (state.phase === 'passing') {
      const prev = viewSeat;
      viewSeat = determineNextViewSeat();
      if (prefs.mode === 'local' && viewSeat !== prev && humanSeatsCount() >= 2) maybeShowLocalCurtain();
    } else {
      // Complete any AI passes immediately if needed
      viewSeat = determineNextViewSeat();
      if (prefs.mode === 'local' && humanSeatsCount() >= 2 && seatIsHuman(state.turn)) maybeShowLocalCurtain();
    }
    renderAll();
    scheduleAiIfNeeded();
  }

  function submitHumanPlay(cardId) {
    if (trickHoldTimer) return;
    const seat = state.turn;
    if (!seatIsHuman(seat)) return;
    if (p2p) {
      p2p.broadcast({ type: 'play', seat, card: cardId, roundId: state.roundId });
    }
    applyPlayStep(seat, cardId, true);
  }

  function applyPlayStep(seat, cardId, fromHuman, skipProofBroadcast) {
    if (fromHuman) pushUndo();
    const res = C.playCard(state, seat, cardId);
    if (!res.ok) {
      if (fromHuman) undoStack.pop();
      toast(res.error);
      return false;
    }
    state = res.state;
    selectedCards = [];
    evalCache = null;

    if (res.trickCompleted) {
      lastCompletedTrick = res.trickCompleted;
      if (state.phase === 'ended') {
        applyRoundScoreToBucket();
        if (!skipProofBroadcast && p2p && p2p.isHost && p2pProofBundle) {
          p2p.broadcast({ type: 'proof_bundle', proof: p2pProofBundle, roundId: state.roundId });
        }
      }
      renderAll();
      const delay = state.mode === 'puzzle' && state.phase === 'ended' ? 180 : currentSpeedTiming().hold;
      const holdEpoch = aiEpoch;
      const holdRoundId = state.roundId;
      const finishHold = () => {
        trickHoldTimer = null;
        trickHoldRun = null;
        setAiWaitingFlag(false);
        if (holdEpoch !== aiEpoch || !state || state.roundId !== holdRoundId) return;
        lastCompletedTrick = null;
        if (state.phase === 'playing' && prefs.mode === 'local' && humanSeatsCount() >= 2 && seatIsHuman(state.turn)) {
          maybeShowLocalCurtain();
        } else {
          renderAll();
          scheduleAiIfNeeded();
        }
      };
      trickHoldRun = finishHold;
      setAiWaitingFlag(true);
      trickHoldTimer = setTimeout(finishHold, delay);
      return true;
    }

    if (state.phase === 'playing' && prefs.mode === 'local' && humanSeatsCount() >= 2 && seatIsHuman(state.turn)) {
      maybeShowLocalCurtain();
    } else {
      renderAll();
      scheduleAiIfNeeded();
    }
    return true;
  }

  let aiPendingRun = null;
  let trickHoldRun = null;
  const AI_SPEED_MS = {
    slow:   { play: 1400, hold: 1300 },
    normal: { play: 900,  hold: 1000 },
    fast:   { play: 450,  hold: 900  }
  };
  function currentSpeedTiming() {
    return AI_SPEED_MS[prefs.aiSpeed] || AI_SPEED_MS.normal;
  }
  function setAiWaitingFlag(waiting) {
    const felt = document.querySelector('.table-felt');
    if (!felt) return;
    if (waiting) felt.dataset.aiWaiting = '1';
    else delete felt.dataset.aiWaiting;
  }
  function flushPendingPacing() {
    if (trickHoldTimer && trickHoldRun) {
      const fn = trickHoldRun;
      clearTimeout(trickHoldTimer);
      trickHoldTimer = null;
      trickHoldRun = null;
      setAiWaitingFlag(false);
      fn();
      return true;
    }
    if (aiTimer && aiPendingRun) {
      const fn = aiPendingRun;
      clearTimeout(aiTimer);
      aiTimer = null;
      aiPendingRun = null;
      setAiWaitingFlag(false);
      fn();
      return true;
    }
    return false;
  }

  function scheduleAiIfNeeded() {
    if (aiTimer || trickHoldTimer || !state || state.phase === 'ended') return;
    if (p2p && !p2p.isHost) return; // only host drives AI seats in P2P

    const scheduledEpoch = aiEpoch;
    const scheduledRoundId = state.roundId;

    if (state.phase === 'expose') {
      for (let s = 0; s < 4; s++) {
        if (!state.exposeSubmitted[s] && !seatIsHuman(s) && !(p2p && p2pSeatPeers[s])) {
          aiTimer = setTimeout(() => {
            aiTimer = null;
            if (scheduledEpoch !== aiEpoch || !state || state.roundId !== scheduledRoundId || state.phase !== 'expose') return;
            if (state.exposeSubmitted[s] || seatIsHuman(s) || (p2p && p2pSeatPeers[s])) return;
            const vis = C.createVisibleState(state, s);
            const exp = AI.chooseExposeCards(vis, seatAiLevel(s));
            const res = C.submitExpose(state, s, exp);
            if (res.ok) {
              state = res.state;
              if (p2p) {
                p2p.broadcast({ type: 'expose', seat: s, cards: exp, roundId: state.roundId });
                if (state.phase === 'playing') p2p.broadcast({ type: 'phase_playing', leader: state.leader, roundId: state.roundId });
                broadcastSpectatorSync();
              }
              renderAll();
              scheduleAiIfNeeded();
            }
          }, 220);
          return;
        }
      }
      return;
    }

    if (state.phase === 'passing') {
      if (p2p) { checkHostAiCommits(); return; }
      for (let s = 0; s < 4; s++) {
        if (!state.pendingPass[s] && !seatIsHuman(s)) {
          aiTimer = setTimeout(() => {
            aiTimer = null;
            if (scheduledEpoch !== aiEpoch || !state || state.roundId !== scheduledRoundId || state.phase !== 'passing') return;
            if (state.pendingPass[s] || seatIsHuman(s)) return;
            const vis = C.createVisibleState(state, s);
            const cards = AI.choosePassCards(vis, seatAiLevel(s));
            const res = C.submitPass(state, s, cards);
            if (res.ok) {
              state = res.state;
              renderAll();
              scheduleAiIfNeeded();
            }
          }, 180);
          return;
        }
      }
      return;
    }

    if (state.phase === 'playing') {
      const turn = state.turn;
      if (seatIsHuman(turn)) return;
      if (p2p && p2pSeatPeers[turn]) return; // waiting for remote human
      const runMove = () => {
        aiTimer = null;
        aiPendingRun = null;
        setAiWaitingFlag(false);
        if (scheduledEpoch !== aiEpoch || !state || state.roundId !== scheduledRoundId || state.phase !== 'playing' || state.turn !== turn) return;
        if (seatIsHuman(turn) || (p2p && p2pSeatPeers[turn])) return;
        // STRICT ZERO-PEEKING: AI receives ONLY createVisibleState(state, turn)!
        const vis = C.createVisibleState(state, turn);
        const card = AI.choosePlay(vis, seatAiLevel(turn));
        if (p2p && p2p.isHost) p2p.broadcast({ type: 'play', seat: turn, card, roundId: state.roundId });
        applyPlayStep(turn, card, false);
      };
      aiPendingRun = runMove;
      setAiWaitingFlag(true);
      aiTimer = setTimeout(runMove, currentSpeedTiming().play);
    }
  }

  // --- Evaluation ("◎ 評估") ---
  function isAssistAllowed() {
    if (p2pRole === 'spectator') return false;
    if (prefs.mode === 'solo' || state?.mode === 'puzzle') return true;
    if (prefs.assistPolicy === 'off') return false;
    if (prefs.assistPolicy === 'seat0' && viewSeat !== 0) return false;
    return true;
  }

  function refreshEval() {
    if (!evalEnabled || !state || state.phase === 'ended' || !isAssistAllowed()) {
      evalCache = null;
      return;
    }
    if (curtainPendingSeat != null) { evalCache = null; return; }
    const targetSeat = state.phase === 'playing' && seatIsHuman(state.turn) ? state.turn : viewSeat;
    if (!seatIsHuman(targetSeat)) { evalCache = null; return; }
    const vis = C.createVisibleState(state, targetSeat);
    const oppLv = seatAiLevel((targetSeat + 1) % 4);
    evalCache = AI.evaluatePosition(vis, oppLv);
  }

  function runHintSelection() {
    if (!state || state.phase === 'ended' || curtainPendingSeat != null) return;
    if (!isAssistAllowed()) { toast(t('evalLocked')); return; }
    const vis = C.createVisibleState(state, viewSeat);
    const ev = AI.evaluatePosition(vis, prefs.aiLevel);
    if (ev.recommended && ev.recommended.length > 0) {
      if (state.phase === 'passing') selectedCards = ev.recommended.slice(0, 3);
      else if (state.phase === 'expose') selectedCards = ev.recommended.slice();
      else selectedCards = [ev.recommended[0]];
      evalCache = ev;
      evalEnabled = true;
      renderAll();
      toast(t('hintApplied'));
    }
  }

  // --- Special card badge helper ---
  function specialPipHTML(cardId) {
    const sp = C.isSpecialCard(cardId, state ? state.rules : prefs.rules);
    if (!sp) return '';
    const map = {
      pig: { cls: 'pig', label: t('pipPig') },
      goat: { cls: 'goat', label: t('pipGoat') },
      omnibus: { cls: 'omnibus', label: '-10' },
      transformer: { cls: 'transformer', label: '×2' }
    };
    const m = map[sp];
    return m ? '<span class="sp-pip ' + m.cls + '">' + m.label + '</span>' : '';
  }

  // --- Render Helpers ---
  function renderAll() {
    if (!state) return;
    applyAppearance();
    refreshEval();
    renderHeader();
    renderSeatsAndBadges();
    renderTrickCompass();
    renderPuzzleBanner();
    renderHand();
    renderActionButtons();
    renderScoreboard();
    renderTracker();
    renderMoveLog();
    renderEvalPanel();
    renderRoundResult();
    renderToolbar();
  }

  function renderHeader() {
    const badge = document.getElementById('modeBadge');
    if (badge) {
      if (state.mode === 'puzzle') badge.textContent = t('modePuzzle');
      else if (p2p && p2pRole === 'spectator') badge.textContent = t('modeSpectate');
      else if (p2p || prefs.mode === 'p2p') badge.textContent = t('modeP2P');
      else if (prefs.mode === 'local') badge.textContent = t('modeLocal');
      else badge.textContent = t('modeSolo');
    }
    const ruleTag = document.getElementById('ruleTag');
    if (ruleTag) {
      let label = t(C.ruleSummaryKey(state.rules));
      if (state.passDirection && state.passDirection !== 'none' && state.phase === 'passing') {
        label += ' · ' + t('passDir_' + state.passDirection);
      }
      ruleTag.textContent = label;
    }
    const quickBtn = document.getElementById('quickVariantBtn');
    if (quickBtn) {
      const hideQuick = state.mode === 'puzzle' || (p2p && !p2p.isHost);
      quickBtn.hidden = hideQuick;
      if (!hideQuick) {
        quickBtn.textContent = state.rules.pigGoatScoring ? t('switchToClassic') : t('switchToGongzhu');
      }
    }
    const hbTag = document.getElementById('heartsStatusTag');
    if (hbTag) {
      if (state.rules.breakHearts && !state.rules.pigGoatScoring) {
        hbTag.hidden = false;
        hbTag.textContent = state.heartsBroken ? t('heartsBroken') : t('heartsUnbroken');
        hbTag.classList.toggle('broken', state.heartsBroken);
      } else {
        hbTag.hidden = true;
      }
    }
    const cb = document.getElementById('cryptoBadge');
    if (cb) {
      if (p2p && state.cryptoVerified) {
        cb.hidden = false;
        cb.textContent = t('cryptoVerified');
      } else cb.hidden = true;
    }
    const hb = document.getElementById('hostAiBadge');
    if (hb) {
      const hasAi = [0, 1, 2, 3].some(s => !p2pSeatPeers[s] && s !== p2pMySeat);
      hb.hidden = !(p2p && hasAi);
      if (!hb.hidden) hb.textContent = t('hostAiNotice');
    }
  }

  function renderSeatsAndBadges() {
    const bucket = activeScoreBucket();
    const moonThreat = state.phase === 'playing' ? AI.detectMoonThreat(C.createVisibleState(state, viewSeat)) : -1;

    for (let s = 0; s < 4; s++) {
      // Visual mapping: viewSeat always renders at bottom slot (seat0), clockwise -> seat1(W), seat2(N), seat3(E)
      const rel = (s - viewSeat + 4) % 4;
      const nameEl = document.getElementById('seat' + rel + 'Name');
      const roleEl = document.getElementById('seat' + rel + 'Role');
      const countEl = document.getElementById('seat' + rel + 'Count');
      const scoreEl = document.getElementById('seat' + rel + 'Score');
      const badgesEl = document.getElementById('seat' + rel + 'Badges');
      const backsEl = document.getElementById('seat' + rel + 'Backs');
      const wrapEl = document.getElementById('seat' + rel);

      if (nameEl) {
        const sLabel = seatName(s);
        nameEl.textContent = sLabel;
        nameEl.title = sLabel;
      }
      if (roleEl) roleEl.textContent = seatIsHuman(s) || (p2p && p2pSeatPeers[s]) ? t('human') : (t('ai') + ' ' + seatAiLevel(s));
      const cnt = state.hands[s].length;
      if (countEl) countEl.textContent = String(cnt);
      if (scoreEl) scoreEl.textContent = String(bucket.totals[s] || 0);
      if (wrapEl) wrapEl.classList.toggle('active-turn', state.phase === 'playing' && state.turn === s);

      if (backsEl) {
        const show = Math.min(cnt, 10);
        let bHtml = '';
        for (let k = 0; k < show; k++) bHtml += PC.renderMiniBack();
        backsEl.innerHTML = bHtml;
      }

      if (badgesEl) {
        const pills = [];
        const taken = state.takenBySeat[s] || [];
        let hCnt = 0;
        let qHas = false, jHas = false, tHas = false;
        for (const c of taken) {
          if (C.suitOf(c) === 2) hCnt++;
          if (c === C.CARD_SPADE_Q) qHas = true;
          if (c === C.CARD_DIAMD_J) jHas = true;
          if (c === C.CARD_CLUB10) tHas = true;
        }
        if (qHas) pills.push('<span class="s-badge pig">♠Q</span>');
        if (jHas && (state.rules.pigGoatScoring || state.rules.jackRule === 'omnibus')) pills.push('<span class="s-badge goat">♦J</span>');
        if (tHas && state.rules.transformer) pills.push('<span class="s-badge trans">♣10</span>');
        if (hCnt > 0) pills.push('<span class="s-badge hearts">♥' + hCnt + '</span>');
        if (state.exposedBySeat[s] && state.exposedBySeat[s].length > 0) {
          pills.push('<span class="s-badge exp">' + state.exposedBySeat[s].map(PC.cardLabel).join(' ') + '</span>');
        }
        if (moonThreat === s) pills.push('<span class="s-badge moon">' + t('moonWarnShort') + '</span>');
        badgesEl.innerHTML = pills.join('');
      }
    }

    const banner = document.getElementById('turnBanner');
    if (banner) {
      if (state.phase === 'expose') banner.textContent = t('phaseExpose');
      else if (state.phase === 'passing') banner.textContent = t('phasePass', { dir: t('passDir_' + state.passDirection) });
      else if (state.phase === 'ended') banner.textContent = t('roundComplete');
      else if (seatIsHuman(state.turn)) banner.textContent = t('yourTurn');
      else banner.textContent = t('seatTurn', { name: seatName(state.turn) });
    }

    const phaseHint = document.getElementById('phaseHint');
    if (phaseHint) {
      if (state.phase === 'expose') phaseHint.textContent = t('exposeHint');
      else if (state.phase === 'passing') phaseHint.textContent = t('passHint', { n: selectedCards.length, dir: t('passDir_' + state.passDirection) });
      else if (state.phase === 'playing' && state.currentTrick.length === 0 && state.trickNumber === 0 && state.rules.firstLead === 'club2') {
        phaseHint.textContent = t('mustClub2');
      } else phaseHint.textContent = '';
    }
  }

  function renderTrickCompass() {
    const trick = lastCompletedTrick ? lastCompletedTrick.plays : state.currentTrick;
    const winnerSeat = lastCompletedTrick ? lastCompletedTrick.winner : (trick.length > 0 ? C.trickWinner(trick) : -1);
    for (let rel = 0; rel < 4; rel++) {
      const slot = document.getElementById('trickSlot' + rel);
      if (!slot) continue;
      slot.classList.remove('empty', 'winner');
      const seat = (viewSeat + rel) % 4;
      const play = trick.find(p => p.seat === seat);
      if (!play) {
        slot.classList.add('empty');
        slot.innerHTML = '';
      } else {
        if (seat === winnerSeat) slot.classList.add('winner');
        slot.innerHTML = '<span class="pcard-wrap">' +
          PC.renderCardSVG(play.card, { fourColor: prefs.fourColor }) +
          specialPipHTML(play.card) + '</span>';
      }
    }
    const meta = document.getElementById('centerMeta');
    if (meta) {
      if (lastCompletedTrick) {
        meta.textContent = t('trickWonBy', { name: seatName(lastCompletedTrick.winner) });
      } else if (state.phase === 'playing') {
        meta.textContent = t('trickNum', { n: state.trickNumber + 1 });
      } else {
        meta.textContent = '';
      }
    }
    const mEval = document.getElementById('mobileEvalBar');
    if (mEval) {
      if (evalEnabled && evalCache && evalCache.recommended && evalCache.recommended.length > 0 && window.innerWidth < 960) {
        mEval.hidden = false;
        const recs = state.phase === 'passing' ? evalCache.recommended.slice(0, 3) : [evalCache.recommended[0]];
        mEval.textContent = '◎ ' + recs.map(PC.cardLabel).join(' ');
      } else {
        mEval.hidden = true;
      }
    }
  }

  function renderPuzzleBanner() {
    const box = document.getElementById('puzzleBanner');
    const titleEl = document.getElementById('puzzleTitle');
    if (!box || !titleEl) return;
    if (state.mode === 'puzzle' && state.puzzleId) {
      const pz = C.PUZZLES.find(p => p.id === state.puzzleId);
      if (pz) {
        box.hidden = false;
        titleEl.textContent = t(pz.titleKey) + ' — ' + t(pz.descKey);
        return;
      }
    }
    box.hidden = true;
  }

  function renderHand() {
    const box = document.getElementById('playerHand');
    if (!box) return;
    if (curtainPendingSeat != null || p2pRole === 'spectator') {
      box.innerHTML = '';
      return;
    }
    const rawHand = state.hands[viewSeat] || [];
    const hand = sortMode === 'rank' ? C.sortByRank(rawHand) : C.sortBySuit(rawHand, prefs.sortAlt);
    const legal = state.phase === 'playing' && state.turn === viewSeat ? C.getLegalPlays(state, viewSeat) : [];
    const hintedSet = new Set(evalEnabled && evalCache && evalCache.recommended ? evalCache.recommended : []);

    const frag = document.createDocumentFragment();
    for (const cid of hand) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'card-btn';
      btn.dataset.card = String(cid);
      const isSel = selectedCards.includes(cid);
      if (isSel) btn.classList.add('selected');
      if (evalEnabled && hintedSet.has(cid)) {
        if (state.phase === 'passing' || state.phase === 'expose' || evalCache.recommended[0] === cid) {
          btn.classList.add('hinted');
        }
      }
      if (state.phase === 'playing' && state.turn === viewSeat && !legal.includes(cid)) {
        btn.classList.add('illegal');
      }
      if (state.phase === 'expose' && !C.EXPOSABLE_CARDS.includes(cid)) {
        btn.classList.add('illegal');
      }
      btn.setAttribute('aria-label', PC.cardLabel(cid));
      btn.setAttribute('aria-pressed', isSel ? 'true' : 'false');
      btn.innerHTML = PC.renderCardSVG(cid, { selected: isSel, hinted: evalEnabled && hintedSet.has(cid) && (state.phase === 'passing' || evalCache.recommended[0] === cid), fourColor: prefs.fourColor }) + specialPipHTML(cid);
      btn.addEventListener('click', () => handleCardClick(cid));
      frag.append(btn);
    }
    box.replaceChildren(frag);
  }

  function renderActionButtons() {
    const actBtn = document.getElementById('actionBtn');
    const skipBtn = document.getElementById('skipExposeBtn');
    const sortBtn = document.getElementById('sortBtn');
    const clearBtn = document.getElementById('clearSelBtn');
    const hintBtn = document.getElementById('hintBtn');

    if (sortBtn) sortBtn.textContent = sortMode === 'suit' ? t('sortRank') : t('sortSuit');
    if (clearBtn) clearBtn.disabled = selectedCards.length === 0;
    if (hintBtn) hintBtn.disabled = state.phase === 'ended' || !isAssistAllowed() || p2pRole === 'spectator';

    if (!actBtn) return;
    if (state.phase === 'expose') {
      actBtn.textContent = selectedCards.length > 0 ? t('exposeSelected', { n: selectedCards.length }) : t('skipExpose');
      actBtn.disabled = !seatIsHuman(viewSeat) || state.exposeSubmitted[viewSeat];
      if (skipBtn) skipBtn.hidden = selectedCards.length === 0;
    } else if (state.phase === 'passing') {
      if (skipBtn) skipBtn.hidden = true;
      const p2pCommitted = Boolean(p2p && p2pCommitState && p2pCommitState.roundId === state.roundId && p2pCommitState.commits[viewSeat]);
      actBtn.textContent = t('passCountBtn', { n: selectedCards.length });
      actBtn.disabled = selectedCards.length !== 3 || !seatIsHuman(viewSeat) || Boolean(state.pendingPass[viewSeat]) || p2pCommitted;
    } else if (state.phase === 'ended' && resultDismissed) {
      if (skipBtn) skipBtn.hidden = true;
      actBtn.textContent = t('viewResult');
      actBtn.disabled = false;
    } else {
      if (skipBtn) skipBtn.hidden = true;
      actBtn.textContent = t('play');
      actBtn.disabled = state.phase !== 'playing' || !seatIsHuman(state.turn) || state.turn !== viewSeat || Boolean(trickHoldTimer);
    }
  }

  function renderToolbar() {
    const uBtn = document.getElementById('undoBtn');
    const rBtn = document.getElementById('redoBtn');
    const eBtn = document.getElementById('evalToggleBtn');
    if (uBtn) uBtn.disabled = undoStack.length === 0 || p2pRole === 'spectator';
    if (rBtn) rBtn.disabled = redoStack.length === 0 || p2pRole === 'spectator';
    if (eBtn) {
      eBtn.setAttribute('aria-pressed', evalEnabled ? 'true' : 'false');
      eBtn.disabled = !isAssistAllowed();
    }
  }

  function renderScoreboard() {
    const grid = document.getElementById('scoreboardGrid');
    const note = document.getElementById('scoreScopeNote');
    const targetTag = document.getElementById('targetScoreTag');
    const bucket = activeScoreBucket();
    if (targetTag) {
      targetTag.textContent = state.rules.pigGoatScoring
        ? ('±' + state.rules.targetScore)
        : (t('targetLabel') + ' ' + state.rules.targetScore);
    }
    if (grid) {
      const lowWins = C.isLowScoreWins(state.rules);
      grid.innerHTML = [0, 1, 2, 3].map(s => {
        const val = C.nz(bucket.totals[s] || 0);
        const cls = val === 0 ? '' : (lowWins ? (val >= state.rules.targetScore * 0.7 ? 'neg' : '') : (val > 0 ? 'pos' : 'neg'));
        const nm = seatName(s);
        return '<div class="sb-cell"><span class="sb-name" title="' + nm.replaceAll('"', '&quot;') + '">' + nm + '</span><span class="sb-val ' + cls + '" dir="ltr">' + (val > 0 && !lowWins ? '+' + val : val) + '</span></div>';
      }).join('');
    }
    if (note) {
      const scope = (prefs.mode === 'solo' || state.mode === 'puzzle') ? t('scoreSolo') : t('scoreMulti');
      const goal = state.rules.pigGoatScoring ? t('higherWins') : t('lowerWins');
      note.textContent = scope + ' · ' + goal + ' · ' + t('roundsPlayed', { n: bucket.rounds });
    }
  }

  function renderTracker() {
    const matrix = document.getElementById('deckMatrix');
    const summary = document.getElementById('trackerSummary');
    const voidBox = document.getElementById('voidMatrix');
    const takenBox = document.getElementById('playerTakenList');
    const hideMine = p2pRole === 'spectator' || curtainPendingSeat != null;
    const legendMine = document.getElementById('trackerLegendMineWrap');
    if (legendMine) legendMine.hidden = hideMine;

    const playedSet = new Set();
    for (let s = 0; s < 4; s++) for (const c of state.playedBySeat[s]) playedSet.add(c);
    const mineSet = new Set(hideMine ? [] : state.hands[viewSeat]);
    const playedCnt = playedSet.size;
    const mineCnt = mineSet.size;
    const unseenCnt = 52 - playedCnt - mineCnt;
    if (summary) {
      summary.textContent = hideMine
        ? t('trackerStatsPublic', { p: playedCnt, u: unseenCnt })
        : t('trackerStats', { p: playedCnt, m: mineCnt, u: unseenCnt });
    }

    if (matrix) {
      const ranks = ['A', 'K', 'Q', 'J', '10', '9', '8', '7', '6', '5', '4', '3', '2'];
      const faceIdx = [0, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1];
      let html = '<div class="dm-head"></div>';
      for (const r of ranks) html += '<div class="dm-head">' + r + '</div>';
      for (const su of [3, 2, 1, 0]) {
        const col = trackerSuitColor(su);
        html += '<div class="dm-suit" style="color:' + col + '">' + PC.SUIT_SYMBOLS[su] + '</div>';
        for (const f of faceIdx) {
          const cid = su * 13 + f;
          const cls = ['dm-cell'];
          if (playedSet.has(cid)) cls.push('played');
          else if (mineSet.has(cid)) cls.push('mine');
          else cls.push('unseen');

          if (cid === C.CARD_SPADE_Q) cls.push('key-pig');
          else if (cid === C.CARD_DIAMD_J && (state.rules.pigGoatScoring || state.rules.jackRule === 'omnibus')) cls.push('key-goat');
          else if (cid === C.CARD_CLUB10 && state.rules.transformer) cls.push('key-trans');
          else if (su === 2) cls.push('key-heart');

          html += '<div class="' + cls.join(' ') + '" title="' + PC.cardLabel(cid) + '">' + ranks[faceIdx.indexOf(f)] + '</div>';
        }
      }
      matrix.innerHTML = html;
    }

    if (voidBox) {
      voidBox.innerHTML = [0, 1, 2, 3].map(s => {
        const tags = [];
        for (let su = 0; su < 4; su++) {
          if (state.voidSuits[s][su]) {
            tags.push('<span class="void-tag" style="color:' + trackerSuitColor(su) + '">' + PC.SUIT_SYMBOLS[su] + '∅</span>');
          }
        }
        return '<div class="void-cell"><span class="void-name">' + seatName(s) + '</span><div class="void-suits">' +
          (tags.length ? tags.join('') : '<span class="void-none">' + t('voidNone') + '</span>') + '</div></div>';
      }).join('');
    }

    if (takenBox) {
      const liveScore = C.scoreTakenCards(state.takenBySeat, state.rules, state.exposedBySeat);
      takenBox.innerHTML = [0, 1, 2, 3].map(s => {
        const ptsCards = state.takenBySeat[s].filter(c =>
          C.suitOf(c) === 2 || c === C.CARD_SPADE_Q ||
          (c === C.CARD_DIAMD_J && (state.rules.pigGoatScoring || state.rules.jackRule === 'omnibus')) ||
          (c === C.CARD_CLUB10 && state.rules.transformer)
        ).sort((a, b) => a - b);
        const scVal = liveScore.deltas[s];
        const toks = ptsCards.map(c => {
          const col = trackerSuitColor(C.suitOf(c));
          return '<span class="played-card-tok" style="color:' + col + '">' + PC.cardLabel(c) + '</span>';
        }).join('');
        return '<div class="played-seat-card"><div class="played-seat-head"><strong>' + seatName(s) + '</strong>' +
          '<span class="played-seat-meta" dir="ltr">' + (scVal > 0 && state.rules.pigGoatScoring ? '+' + scVal : scVal) + '</span></div>' +
          '<div class="played-groups">' + (toks || '<span class="played-empty">' + t('trackerNoPtsYet') + '</span>') + '</div></div>';
      }).join('');
    }
  }

  function renderMoveLog() {
    const ol = document.getElementById('moveLog');
    if (!ol) return;
    const frag = document.createDocumentFragment();
    for (const entry of state.moveLog) {
      const li = document.createElement('li');
      if (entry.type === 'expose') {
        li.textContent = seatName(entry.seat) + ' ' + t('logExpose') + ': ' + entry.cards.map(PC.cardLabel).join(' ');
      } else if (entry.type === 'passComplete') {
        li.textContent = t('logPassDone', { dir: t('passDir_' + entry.direction) });
      } else if (entry.type === 'play') {
        li.innerHTML = '<span class="log-seat">' + seatName(entry.seat) + '</span>' + PC.cardLabel(entry.card);
      } else if (entry.type === 'trick') {
        li.className = 'log-trick';
        li.textContent = t('logTrickWin', { t: entry.trick, name: seatName(entry.winner), cards: entry.cards.map(PC.cardLabel).join(' ') });
      }
      frag.append(li);
    }
    ol.replaceChildren(frag);
    ol.scrollTop = ol.scrollHeight;
  }

  function renderEvalPanel() {
    const pill = document.getElementById('evalStatusTag');
    const body = document.getElementById('evalBody');
    if (!pill || !body) return;
    if (!isAssistAllowed()) {
      pill.textContent = t('evalLocked');
      pill.classList.remove('on');
      pill.setAttribute('aria-pressed', 'false');
      pill.disabled = true;
      body.innerHTML = '<p class="eval-empty">' + t('evalLocked') + '</p>';
      return;
    }
    pill.disabled = false;
    if (!evalEnabled) {
      pill.textContent = t('evalOff');
      pill.classList.remove('on');
      pill.setAttribute('aria-pressed', 'false');
      body.innerHTML = '<p class="eval-empty">' + t('evalPrompt') + '</p>';
      return;
    }
    pill.textContent = t('evalOn');
    pill.classList.add('on');
    pill.setAttribute('aria-pressed', 'true');
    if (!evalCache) {
      body.innerHTML = '<p class="eval-empty">' + t('waitingTurn') + '</p>';
      return;
    }

    const parts = [];
    parts.push('<div class="eval-summary"><span>' + t('evalAdvVs', { n: evalCache.opponentLevel }) + '</span><span class="eval-rate" dir="ltr">' + evalCache.advantagePct + '%</span></div>');
    if (evalCache.moonThreatSeat >= 0) {
      parts.push('<div class="eval-warn">⚠ ' + t('evalMoonAlert', { name: seatName(evalCache.moonThreatSeat) }) + '</div>');
    } else if (evalCache.moonSelf) {
      parts.push('<div class="eval-good">★ ' + t('evalMoonSelf') + '</div>');
    }

    if (evalCache.phase === 'passing') {
      parts.push('<div><strong>' + t('evalPassRec') + '</strong></div>');
      parts.push('<ul class="eval-move-list">' + evalCache.recommended.map((c, i) =>
        '<li class="eval-move-item"><span class="eval-cards-txt">' + PC.cardLabel(c) + '</span><span class="eval-meta">' + t('reason_' + (evalCache.reasons[i] || 'voidBuild')) + '</span></li>'
      ).join('') + '</ul>');
    } else if (evalCache.phase === 'expose') {
      parts.push('<div><strong>' + (evalCache.recommended.length ? evalCache.recommended.map(PC.cardLabel).join(' ') : t('evalNoExpose')) + '</strong></div>');
    } else if (evalCache.phase === 'playing' && evalCache.candidates) {
      parts.push('<ul class="eval-move-list">' + evalCache.candidates.map(cand => {
        const expText = (cand.expectedPts > 0 && state.rules.pigGoatScoring ? '+' : '') + cand.expectedPts;
        return '<li class="eval-move-item" data-pick="' + cand.card + '">' +
          '<span class="eval-cards-txt">' + PC.cardLabel(cand.card) + '</span>' +
          '<span class="eval-meta" dir="ltr">' + t('evalExpPts', { v: expText }) + ' · ' + t('risk_' + (cand.risk || 'safe')) + '</span></li>';
      }).join('') + '</ul>');
    }

    body.innerHTML = parts.join('');
    body.querySelectorAll('[data-pick]').forEach(el => {
      el.addEventListener('click', () => {
        const cid = Number(el.dataset.pick);
        if (state.phase === 'playing' && seatIsHuman(state.turn) && state.turn === viewSeat) {
          selectedCards = [cid];
          renderHand();
          renderActionButtons();
        }
      });
    });
  }

  function renderRoundResult() {
    const ov = document.getElementById('roundResult');
    if (!ov) return;
    if (state.phase !== 'ended' || !state.roundScore) {
      resultDismissed = false;
      ov.hidden = true;
      return;
    }
    if (resultDismissed) {
      ov.hidden = true;
      return;
    }
    ov.hidden = false;
    const sc = state.roundScore;
    const lowWins = C.isLowScoreWins(state.rules);
    const bestVal = lowWins ? Math.min(...sc.deltas) : Math.max(...sc.deltas);
    const winSeat = sc.deltas.indexOf(bestVal);

    document.getElementById('resultHeadline').textContent = sc.grandSlamSeat >= 0
      ? t('grandSlamText', { name: seatName(sc.grandSlamSeat) })
      : sc.moonShooter >= 0
        ? t('moonShootText', { name: seatName(sc.moonShooter) })
        : t('winnerText', { name: seatName(winSeat), r: state.roundNum });

    const bucket = activeScoreBucket();
    const matchOver = lowWins
      ? bucket.totals.some(v => v >= state.rules.targetScore)
      : bucket.totals.some(v => Math.abs(v) >= state.rules.targetScore);
    if (matchOver) {
      const mBest = lowWins ? Math.min(...bucket.totals) : Math.max(...bucket.totals);
      const mWin = bucket.totals.indexOf(mBest);
      document.getElementById('resultSub').textContent = t('matchOverWinner', { name: seatName(mWin), s: bucket.totals[mWin] });
    } else {
      document.getElementById('resultSub').textContent = t('roundCompleteSub');
    }
    const nonHostP2P = Boolean(p2p && !p2p.isHost);
    const newMatchBtn = document.getElementById('resultNewMatchBtn');
    const nextBtn = document.getElementById('resultNextBtn');
    if (newMatchBtn) {
      newMatchBtn.hidden = !matchOver || nonHostP2P;
      newMatchBtn.disabled = nonHostP2P;
    }
    if (nextBtn) {
      nextBtn.hidden = nonHostP2P;
      nextBtn.classList.toggle('primary', !matchOver);
      nextBtn.textContent = matchOver ? t('continueMatch') : t('nextRound');
    }

    const cryptoEl = document.getElementById('resultCrypto');
    if (cryptoEl) {
      cryptoEl.hidden = !state.cryptoVerified;
      if (state.cryptoVerified) cryptoEl.textContent = t('cryptoVerified');
    }

    document.getElementById('resultScores').innerHTML = [0, 1, 2, 3].map(s => {
      const d = C.nz(sc.deltas[s]);
      const prefix = d > 0 ? '+' : '';
      return '<div class="rs-row"><span>' + seatName(s) + '</span><span dir="ltr">' + prefix + d + ' (' + bucket.totals[s] + ')</span></div>';
    }).join('');

    document.getElementById('showdownDetails').innerHTML = [0, 1, 2, 3].map(s => {
      const taken = state.takenBySeat[s].filter(c => C.suitOf(c) === 2 || c === C.CARD_SPADE_Q || c === C.CARD_DIAMD_J || c === C.CARD_CLUB10);
      return '<div class="sd-row"><strong>' + seatName(s) + ':</strong> ' + (taken.length ? taken.map(PC.cardLabel).join(' ') : '—') + '</div>';
    }).join('');
  }

  // --- Mode / Rules / Seats Dialog ---
  function populateTargetScoreSelect(isGongZhu, currentTarget) {
    const sel = document.getElementById('rTargetScore');
    if (!sel) return;
    const opts = isGongZhu ? [500, 1000, 2000] : [50, 100, 150];
    sel.replaceChildren();
    for (const v of opts) {
      const opt = document.createElement('option');
      opt.value = String(v);
      opt.textContent = isGongZhu ? ('±' + v) : String(v);
      sel.append(opt);
    }
    const chosen = opts.includes(Number(currentTarget)) ? Number(currentTarget) : (isGongZhu ? 1000 : 100);
    sel.value = String(chosen);
  }

  function syncModeDialogVisibility(mode) {
    const p2pBox = document.getElementById('p2pLobbyBox');
    const seatBox = document.getElementById('seatConfigBox');
    const assistRow = document.getElementById('assistPolicyRow');
    if (p2pBox) p2pBox.hidden = mode !== 'p2p';
    if (seatBox) seatBox.hidden = mode !== 'local';
    if (assistRow) assistRow.hidden = mode === 'solo';
  }

  function syncModeDialogFromPrefs() {
    document.querySelectorAll('#modeSegRow .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === prefs.mode));
    syncModeDialogVisibility(prefs.mode);
    document.getElementById('assistPolicySelect').value = prefs.assistPolicy;
    renderSeatConfigBox();

    const r = prefs.rules;
    document.querySelectorAll('#presetSegRow .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.preset === r.preset));
    document.getElementById('rPassMode').value = r.passMode;
    document.getElementById('rFirstLead').value = r.firstLead;
    document.getElementById('rShootRule').value = r.shootRule;
    document.getElementById('rJackRule').value = r.jackRule;
    document.getElementById('rFirstNoPts').checked = r.firstTrickNoPoints;
    document.getElementById('rBreakHearts').checked = r.breakHearts;
    document.getElementById('rQueenBreaks').checked = r.queenBreaksHearts;
    document.getElementById('rPigGoat').checked = r.pigGoatScoring;
    document.getElementById('rTransformer').checked = r.transformer;
    document.getElementById('rExpose').checked = r.gongZhuExpose;
    populateTargetScoreSelect(r.pigGoatScoring, r.targetScore);
    applyAppearance();
  }

  function renderSeatConfigBox() {
    const box = document.getElementById('seatConfigBox');
    if (!box) return;
    box.innerHTML = [0, 1, 2, 3].map(s => {
      const cfg = prefs.seats[s] || { kind: s === 0 ? 'human' : 'ai', aiLevel: prefs.aiLevel };
      return '<div class="seat-cfg-row"><strong>' + t('seatLabel', { n: s + 1 }) + '</strong>' +
        '<select data-seat-kind="' + s + '"><option value="human"' + (cfg.kind === 'human' ? ' selected' : '') + '>' + t('human') + '</option>' +
        '<option value="ai"' + (cfg.kind === 'ai' ? ' selected' : '') + '>' + t('ai') + '</option></select>' +
        '<select data-seat-lv="' + s + '">' + [1, 2, 3, 4, 5, 6].map(lv => '<option value="' + lv + '"' + (cfg.aiLevel === lv ? ' selected' : '') + '>Lv.' + lv + '</option>').join('') + '</select></div>';
    }).join('');
  }

  function readRulesFromDialog() {
    const pigGoat = document.getElementById('rPigGoat').checked;
    return C.normalizeRules({
      preset: document.querySelector('#presetSegRow .seg-btn.active')?.dataset.preset || 'custom',
      passMode: document.getElementById('rPassMode').value,
      firstLead: document.getElementById('rFirstLead').value,
      shootRule: document.getElementById('rShootRule').value,
      jackRule: document.getElementById('rJackRule').value,
      firstTrickNoPoints: document.getElementById('rFirstNoPts').checked,
      breakHearts: document.getElementById('rBreakHearts').checked,
      queenBreaksHearts: document.getElementById('rQueenBreaks').checked,
      pigGoatScoring: pigGoat,
      transformer: document.getElementById('rTransformer').checked,
      gongZhuExpose: document.getElementById('rExpose').checked,
      targetScore: Number(document.getElementById('rTargetScore')?.value) || (pigGoat ? 1000 : 100)
    });
  }

  // --- P2P & Mental Poker SRA + Pass Commit-Reveal ---
  let p2pProofBundle = null;
  function cleanupP2P() {
    clearTimers();
    if (p2p) { p2p.close(); p2p = null; }
    for (const tm of p2pDisconnectTimers.values()) clearTimeout(tm);
    p2pDisconnectTimers.clear();
    p2pSeatPeers = [null, null, null, null];
    p2pSeatTokens = [null, null, null, null];
    p2pMySeat = 0;
    p2pRole = 'player';
    p2pRoomCode = '';
    p2pProofBundle = null;
    p2pCommitState = null;
    const info = document.getElementById('p2pRoomInfo');
    if (info) info.hidden = true;
    const lr = document.getElementById('p2pLeaveRow');
    if (lr) lr.hidden = true;
  }

  function startP2PSession(opts) {
    if (!P2P) { toast(t('roomOfflineMsg')); return; }
    cleanupP2P();
    const isHost = Boolean(opts.isHost);
    const transportMode = opts.mode || document.getElementById('p2pTransportSelect')?.value || 'webrtc';
    const role = opts.role || 'player';
    p2pRole = role;
    p2pRoomCode = P2P.normalizeRoomCode(opts.roomCode) || P2P.genRoomCode();
    p2pMySeat = isHost ? 0 : -1;
    prefs.mode = 'p2p';

    p2p = new P2P.PeerTransport({
      mode: transportMode,
      roomCode: p2pRoomCode,
      isHost,
      role,
      onStatus: (status, detail) => {
        if (status === 'ready') {
          updateP2PInfo();
          if (isHost) launchHostEncryptedRound();
        } else if (status === 'rejected') {
          toast(t('spectatorFull'));
        } else if (status === 'error') {
          toast(String(detail || 'P2P error'));
        }
      },
      onPeerJoin: (peerId, pRole, joinMsg) => {
        if (!isHost) return;
        if (pRole === 'spectator') {
          p2p.sendTo(peerId, { type: 'spectator_sync', state: makeSpectatorView() });
          updateP2PInfo();
          return;
        }
        // Reclaim seat by reconnectToken first, else assign first free non-host seat
        const tok = joinMsg && typeof joinMsg.reconnectToken === 'string' ? joinMsg.reconnectToken : null;
        const reconSeat = tok ? [1, 2, 3].find(s => p2pSeatTokens[s] && p2pSeatTokens[s] === tok) : undefined;
        const seat = reconSeat != null ? reconSeat : [1, 2, 3].find(s => !p2pSeatPeers[s]);
        if (seat == null) {
          p2p.sendTo(peerId, { type: '_rejected', reason: 'room_full' });
          return;
        }
        aiEpoch++;
        p2pSeatPeers[seat] = peerId;
        if (tok) p2pSeatTokens[seat] = tok;
        if (p2pDisconnectTimers.has(seat)) {
          clearTimeout(p2pDisconnectTimers.get(seat));
          p2pDisconnectTimers.delete(seat);
          toast(t('peerReconnected', { name: seatName(seat) }));
        }
        if (state && state.phase === 'passing' && p2pCommitState && !p2pCommitState.reveals[seat]) {
          p2pCommitState.commits[seat] = null;
          p2pCommitState.reveals[seat] = null;
          p2pCommitState.salts[seat] = null;
        }
        sendSeatAssignToPeer(peerId, seat);
        updateP2PInfo();
        renderAll();
      },
      onPeerLeave: (peerId, reason) => {
        if (!isHost) return;
        const seat = p2pSeatPeers.indexOf(peerId);
        if (seat < 0) return;
        if (p2pDisconnectTimers.has(seat)) {
          clearTimeout(p2pDisconnectTimers.get(seat));
          p2pDisconnectTimers.delete(seat);
        }
        if (reason === 'voluntary') {
          aiEpoch++;
          p2pSeatPeers[seat] = null;
          p2pSeatTokens[seat] = null;
          if (state && state.phase === 'passing' && p2pCommitState && !p2pCommitState.reveals[seat]) {
            p2pCommitState.commits[seat] = null;
            p2pCommitState.salts[seat] = null;
          }
          toast(t('peerHandover', { name: seatName(seat) }));
          scheduleAiIfNeeded();
          return;
        }
        // 90s reconnect window before safe settlement
        toast(t('peerDisconnected', { name: seatName(seat), s: 90 }));
        const tm = setTimeout(() => {
          p2pDisconnectTimers.delete(seat);
          p2pSeatPeers[seat] = null;
          p2pSeatTokens[seat] = null;
          if (state && state.phase !== 'ended') {
            clearTimers();
            state.phase = 'ended';
            state.roundScore = C.scoreTakenCards(state.takenBySeat, state.rules, state.exposedBySeat);
            applyRoundScoreToBucket();
            broadcastSpectatorSync();
            if (p2p) p2p.broadcast({ type: 'round_timeout', seat, roundId: state.roundId, roundScore: state.roundScore }, 'player');
            toast(t('peerTimeout', { name: seatName(seat) }));
            renderAll();
          }
        }, P2P.RECONNECT_WINDOW_MS);
        p2pDisconnectTimers.set(seat, tm);
      },
      onMessage: (msg, fromPeer) => handleP2PMessage(msg, fromPeer)
    });
    p2p.start();
    updateP2PInfo();
  }

  function sendSeatAssignToPeer(peerId, seat) {
    if (!p2p || !state) return;
    p2p.sendTo(peerId, {
      type: 'seat_assign',
      seat,
      roomCode: p2pRoomCode,
      rules: state.rules,
      roundId: state.roundId,
      passDirection: state.passDirection,
      roundNum: state.roundNum,
      phase: state.phase,
      leader: state.leader,
      turn: state.turn,
      trickNumber: state.trickNumber,
      heartsBroken: state.heartsBroken,
      exposedBySeat: state.exposedBySeat,
      exposeSubmitted: state.exposeSubmitted,
      currentTrick: state.currentTrick,
      takenBySeat: state.takenBySeat,
      playedBySeat: state.playedBySeat,
      voidSuits: state.voidSuits,
      suitPlayedOnce: state.suitPlayedOnce,
      handCounts: state.hands.map(h => h.length),
      passCommits: p2pCommitState ? p2pCommitState.commits.slice() : null,
      cryptoVerified: state.cryptoVerified,
      hand: state.hands[seat].slice()
    });
  }

  function broadcastSpectatorSync() {
    if (!p2p || !p2p.isHost || !state) return;
    p2p.broadcast({ type: 'spectator_sync', state: makeSpectatorView() }, 'spectator');
  }

  function launchHostEncryptedRound(opts) {
    const o = opts || {};
    // Run zero-trust 257-bit SRA shuffle & per-card lock verification (Mode A: 13 cards per seat)
    const proto = MP.runFullProtocol(['s0', 's1', 's2', 's3'], { deckSize: 52, handSize: 13 });
    const dealt = proto.dealHands();
    p2pProofBundle = proto.buildProofBundle();
    const verified = MP.verifyProofBundle(p2pProofBundle).ok;
    const hands = [dealt.s0, dealt.s1, dealt.s2, dealt.s3];
    startNewRound({
      hands,
      mode: 'p2p',
      cryptoVerified: verified,
      skipSra: true,
      nextRound: Boolean(o.nextRound),
      roundNum: o.roundNum
    });
    p2pCommitState = { roundId: state.roundId, commits: [null, null, null, null], reveals: [null, null, null, null], salts: [null, null, null, null], myCards: null };
    for (let s = 1; s < 4; s++) {
      if (p2pSeatPeers[s]) sendSeatAssignToPeer(p2pSeatPeers[s], s);
    }
    broadcastSpectatorSync();
  }

  function makeSpectatorView() {
    return {
      rules: state.rules,
      roundNum: state.roundNum,
      roundId: state.roundId,
      phase: state.phase,
      passDirection: state.passDirection,
      currentTrick: state.currentTrick,
      takenBySeat: state.takenBySeat,
      playedBySeat: state.playedBySeat,
      voidSuits: state.voidSuits,
      exposedBySeat: state.exposedBySeat,
      exposeSubmitted: state.exposeSubmitted,
      suitPlayedOnce: state.suitPlayedOnce,
      heartsBroken: state.heartsBroken,
      leader: state.leader,
      turn: state.turn,
      trickNumber: state.trickNumber,
      handCounts: state.hands.map(h => h.length),
      cryptoVerified: state.cryptoVerified,
      moveLog: state.moveLog,
      roundScore: state.roundScore
    };
  }

  function applySpectatorSnapshot(snap) {
    if (!snap || typeof snap !== 'object') return;
    clearTimers();
    lastCompletedTrick = null;
    selectedCards = [];
    evalCache = null;
    const counts = Array.isArray(snap.handCounts) && snap.handCounts.length === 4 ? snap.handCounts : [13, 13, 13, 13];
    const placeholder = counts.map(cnt => new Array(Math.max(0, Number(cnt) || 0)).fill(-1));
    const st = C.createRound({
      rules: snap.rules || prefs.rules,
      mode: 'p2p',
      roundNum: snap.roundNum || 1,
      roundId: snap.roundId || 'spectate',
      passDirection: snap.passDirection || 'none',
      hands: placeholder,
      cryptoVerified: Boolean(snap.cryptoVerified),
      hiddenSeats: [true, true, true, true],
      skipExpose: true
    });
    st.phase = snap.phase || st.phase;
    st.currentTrick = Array.isArray(snap.currentTrick) ? snap.currentTrick.map(p => ({ seat: p.seat, card: p.card })) : [];
    st.takenBySeat = Array.isArray(snap.takenBySeat) ? snap.takenBySeat.map(a => a.slice()) : [[], [], [], []];
    st.playedBySeat = Array.isArray(snap.playedBySeat) ? snap.playedBySeat.map(a => a.slice()) : [[], [], [], []];
    st.voidSuits = Array.isArray(snap.voidSuits) ? snap.voidSuits.map(a => a.slice()) : st.voidSuits;
    st.exposedBySeat = Array.isArray(snap.exposedBySeat) ? snap.exposedBySeat.map(a => a.slice()) : [[], [], [], []];
    st.exposeSubmitted = Array.isArray(snap.exposeSubmitted) ? snap.exposeSubmitted.slice() : [true, true, true, true];
    st.suitPlayedOnce = Array.isArray(snap.suitPlayedOnce) ? snap.suitPlayedOnce.slice() : st.suitPlayedOnce;
    st.heartsBroken = Boolean(snap.heartsBroken);
    st.leader = snap.leader == null ? 0 : snap.leader;
    st.turn = snap.turn == null ? st.leader : snap.turn;
    st.trickNumber = Number(snap.trickNumber) || 0;
    st.moveLog = Array.isArray(snap.moveLog) ? snap.moveLog.map(m => Object.assign({}, m)) : [];
    st.roundScore = snap.roundScore || null;
    state = st;
    prefs.rules = C.normalizeRules(st.rules);
    viewSeat = 0;
    renderAll();
  }

  function checkHostAiCommits() {
    if (!p2p || !p2p.isHost || !state || state.phase !== 'passing' || !p2pCommitState) return;
    for (let s = 1; s < 4; s++) {
      if (!p2pSeatPeers[s] && !p2pCommitState.commits[s]) {
        const vis = C.createVisibleState(state, s);
        const cards = AI.choosePassCards(vis, seatAiLevel(s));
        const com = C.createPassCommitment(state.roundId, s, cards);
        p2pCommitState.commits[s] = com.commitment;
        p2pCommitState.salts[s] = com.salt;
        p2pCommitState.reveals[s] = cards;
        p2p.broadcast({ type: 'pass_commit', seat: s, commitment: com.commitment, roundId: state.roundId }, 'player');
      }
    }
    maybeRevealMyPass();
    tryCompleteCommittedPass();
  }

  function maybeRevealMyPass() {
    if (!p2pCommitState || !p2pCommitState.myCards) return;
    if (p2pCommitState.commits.every(Boolean)) {
      const seat = p2pMySeat;
      if (seat >= 0 && !p2pCommitState.reveals[seat]) {
        p2pCommitState.reveals[seat] = p2pCommitState.myCards.slice();
        if (!p2p.isHost) {
          // Guest reveals ONLY to host (host validates & forwards privately to recipient only)
          p2p.broadcast({ type: 'pass_reveal_private', seat, cards: p2pCommitState.myCards, salt: p2pCommitState.salts[seat], roundId: state.roundId });
        } else {
          tryCompleteCommittedPass();
        }
      }
    }
  }

  function tryCompleteCommittedPass() {
    if (!p2p || !p2p.isHost || !p2pCommitState || !state || state.phase !== 'passing') return;
    if (!p2pCommitState.reveals.every(r => Array.isArray(r) && r.length === 3)) return;
    const savedReveals = p2pCommitState.reveals.map(r => r.slice());
    const savedSalts = p2pCommitState.salts.slice();
    const dir = state.passDirection;
    for (let s = 0; s < 4; s++) {
      const ok = C.verifyPassCommitment(state.roundId, s, savedReveals[s], savedSalts[s], p2pCommitState.commits[s]);
      if (!ok) { toast(t('cryptoFailed')); return; }
    }
    for (let s = 0; s < 4; s++) {
      const res = C.submitPass(state, s, savedReveals[s]);
      if (res.ok) state = res.state;
    }
    p2pCommitState = null;
    // Privately deliver ONLY each remote human's incoming 3 cards (never broadcast others' passes!)
    for (let target = 1; target < 4; target++) {
      if (!p2pSeatPeers[target]) continue;
      const fromSeat = [0, 1, 2, 3].find(s => C.getPassTargetSeat(s, dir) === target);
      p2p.sendTo(p2pSeatPeers[target], {
        type: 'pass_received',
        roundId: state.roundId,
        fromSeat,
        cards: savedReveals[fromSeat],
        salt: savedSalts[fromSeat],
        leader: state.leader
      });
    }
    broadcastSpectatorSync();
    renderAll();
    scheduleAiIfNeeded();
  }

  function handleP2PMessage(msg, fromPeer) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'seat_assign' && !p2p.isHost) {
      clearTimers();
      lastCompletedTrick = null;
      selectedCards = [];
      evalCache = null;
      scoredCurrentRound = false;
      resultDismissed = false;
      undoStack = [];
      redoStack = [];
      p2pMySeat = msg.seat;
      viewSeat = msg.seat;
      const counts = Array.isArray(msg.handCounts) && msg.handCounts.length === 4 ? msg.handCounts : [13, 13, 13, 13];
      const placeholder = [[], [], [], []];
      for (let s = 0; s < 4; s++) {
        placeholder[s] = s === msg.seat ? C.sortBySuit(msg.hand.slice(), true) : new Array(Math.max(0, Number(counts[s]) || 0)).fill(-1);
      }
      const hiddenSeats = [0, 1, 2, 3].map(s => s !== msg.seat);
      const st = C.createRound({
        rules: msg.rules,
        mode: 'p2p',
        roundNum: msg.roundNum || 1,
        roundId: msg.roundId,
        passDirection: msg.passDirection,
        hands: placeholder,
        cryptoVerified: Boolean(msg.cryptoVerified),
        hiddenSeats,
        skipExpose: !msg.rules.gongZhuExpose
      });
      st.hands[msg.seat] = C.sortBySuit(msg.hand.slice(), true);
      if (msg.phase) st.phase = msg.phase;
      if (msg.leader != null) st.leader = msg.leader;
      if (msg.turn != null) st.turn = msg.turn;
      if (msg.trickNumber != null) st.trickNumber = msg.trickNumber;
      if (msg.heartsBroken != null) st.heartsBroken = Boolean(msg.heartsBroken);
      if (Array.isArray(msg.exposedBySeat)) st.exposedBySeat = msg.exposedBySeat.map(a => a.slice());
      if (Array.isArray(msg.exposeSubmitted)) st.exposeSubmitted = msg.exposeSubmitted.slice();
      if (Array.isArray(msg.currentTrick)) st.currentTrick = msg.currentTrick.map(p => ({ seat: p.seat, card: p.card }));
      if (Array.isArray(msg.takenBySeat)) st.takenBySeat = msg.takenBySeat.map(a => a.slice());
      if (Array.isArray(msg.playedBySeat)) st.playedBySeat = msg.playedBySeat.map(a => a.slice());
      if (Array.isArray(msg.voidSuits)) st.voidSuits = msg.voidSuits.map(a => a.slice());
      if (Array.isArray(msg.suitPlayedOnce)) st.suitPlayedOnce = msg.suitPlayedOnce.slice();
      state = st;
      prefs.rules = C.normalizeRules(st.rules);
      const commits = Array.isArray(msg.passCommits) && msg.passCommits.length === 4 ? msg.passCommits.slice() : [null, null, null, null];
      p2pCommitState = { roundId: state.roundId, commits, reveals: [null, null, null, null], salts: [null, null, null, null], myCards: null };
      savePrefs();
      renderAll();
      return;
    }
    if (msg.type === 'spectator_sync') {
      applySpectatorSnapshot(msg.state);
      return;
    }
    if (msg.type === 'phase_playing' && !p2p.isHost && state) {
      if (msg.roundId && msg.roundId !== state.roundId) return;
      state.phase = 'playing';
      state.leader = msg.leader;
      state.turn = msg.leader;
      renderAll();
      return;
    }
    if (msg.type === 'expose' && state) {
      if (msg.roundId && msg.roundId !== state.roundId) return;
      if (p2p.isHost && fromPeer && p2pSeatPeers[msg.seat] !== fromPeer) return;
      const res = C.submitExpose(state, msg.seat, msg.cards);
      if (res.ok) {
        state = res.state;
        if (p2p.isHost) {
          p2p.broadcast(msg, null, fromPeer);
          if (state.phase === 'playing') p2p.broadcast({ type: 'phase_playing', leader: state.leader, roundId: state.roundId });
          broadcastSpectatorSync();
        }
        renderAll();
        scheduleAiIfNeeded();
      }
      return;
    }
    if (msg.type === 'pass_commit' && p2pCommitState && state) {
      if (msg.roundId && msg.roundId !== state.roundId) return;
      if (p2p.isHost && fromPeer && p2pSeatPeers[msg.seat] !== fromPeer) return;
      p2pCommitState.commits[msg.seat] = msg.commitment;
      if (p2p.isHost) {
        p2p.broadcast({ type: 'pass_commit', seat: msg.seat, commitment: msg.commitment, roundId: state.roundId }, 'player', fromPeer);
        checkHostAiCommits();
      }
      maybeRevealMyPass();
      return;
    }
    if (msg.type === 'pass_reveal_private' && p2pCommitState && p2p.isHost && state) {
      if (msg.roundId && msg.roundId !== state.roundId) return;
      if (fromPeer && p2pSeatPeers[msg.seat] !== fromPeer) return;
      const ok = C.verifyPassCommitment(state.roundId, msg.seat, msg.cards, msg.salt, p2pCommitState.commits[msg.seat]);
      if (!ok) { toast(t('cryptoFailed')); return; }
      p2pCommitState.reveals[msg.seat] = msg.cards;
      p2pCommitState.salts[msg.seat] = msg.salt;
      tryCompleteCommittedPass();
      return;
    }
    if (msg.type === 'pass_received' && !p2p.isHost && state && state.phase === 'passing') {
      if (msg.roundId && msg.roundId !== state.roundId) return;
      if (p2pCommitState && p2pCommitState.commits[msg.fromSeat]) {
        const ok = C.verifyPassCommitment(state.roundId, msg.fromSeat, msg.cards, msg.salt, p2pCommitState.commits[msg.fromSeat]);
        if (!ok) { toast(t('cryptoFailed')); return; }
      }
      const sent = p2pCommitState && p2pCommitState.myCards ? p2pCommitState.myCards : [];
      const next = C.cloneState(state);
      next.passHistory[p2pMySeat] = sent.slice();
      next.hands[p2pMySeat] = C.sortBySuit(
        next.hands[p2pMySeat].filter(c => !sent.includes(c)).concat(msg.cards || []),
        true
      );
      next.pendingPass = [null, null, null, null];
      next.moveLog.push({ type: 'passComplete', direction: next.passDirection });
      next.phase = 'playing';
      next.leader = msg.leader;
      next.turn = msg.leader;
      state = next;
      p2pCommitState = null;
      renderAll();
      return;
    }
    if (msg.type === 'play' && state) {
      if (msg.roundId && msg.roundId !== state.roundId) return;
      if (p2p.isHost && fromPeer && p2pSeatPeers[msg.seat] !== fromPeer) return;
      const applied = applyPlayStep(msg.seat, msg.card, false, p2p.isHost);
      if (applied && p2p.isHost) {
        p2p.broadcast(msg, null, fromPeer);
        if (state.phase === 'ended' && p2pProofBundle) {
          p2p.broadcast({ type: 'proof_bundle', proof: p2pProofBundle, roundId: state.roundId });
        }
      }
      return;
    }
    if (msg.type === 'round_timeout' && !p2p.isHost && state) {
      if (msg.roundId && msg.roundId !== state.roundId) return;
      clearTimers();
      state.phase = 'ended';
      state.roundScore = msg.roundScore || C.scoreTakenCards(state.takenBySeat, state.rules, state.exposedBySeat);
      applyRoundScoreToBucket();
      toast(t('peerTimeout', { name: seatName(msg.seat) }));
      renderAll();
      return;
    }
    if (msg.type === 'undo_req' && p2pRole !== 'spectator') {
      if (msg.roundId && state && msg.roundId !== state.roundId) return;
      openUndoConsentDialog(seatName(msg.seat), ok => {
        p2p.broadcast({ type: 'undo_resp', ok, roundId: state?.roundId }, 'player');
        if (ok) performUndoNow();
      });
      return;
    }
    if (msg.type === 'undo_resp' && p2pRole !== 'spectator') {
      if (msg.roundId && state && msg.roundId !== state.roundId) return;
      if (msg.ok) { performUndoNow(); toast(t('undoAccepted')); }
      else toast(t('undoDenied'));
      return;
    }
    if (msg.type === 'proof_bundle' && msg.proof) {
      if (msg.roundId && state && msg.roundId !== state.roundId) return;
      const res = MP.verifyProofBundle(msg.proof);
      if (state) state.cryptoVerified = res.ok;
      toast(res.ok ? t('cryptoVerified') : t('cryptoFailed'));
      renderAll();
    }
  }

  function updateP2PInfo() {
    const info = document.getElementById('p2pRoomInfo');
    const lr = document.getElementById('p2pLeaveRow');
    if (!info || !p2p) return;
    info.hidden = false;
    const connected = 1 + p2pSeatPeers.filter(Boolean).length;
    info.textContent = t('roomWaiting', { code: p2pRoomCode, p: connected, s: p2p.spectatorIds.size });
    if (lr) lr.hidden = false;
  }

  // --- Share / QR Dialog ---
  function buildShareUrl() {
    const u = new URL(location.href);
    u.hash = '';
    const keep = new URLSearchParams();
    if (p2p && p2pRoomCode) keep.set('room', p2pRoomCode);
    else if (state && state.mode === 'puzzle' && state.puzzleId) keep.set('puzzle', state.puzzleId);
    else keep.set('rules', C.encodeRules(state ? state.rules : prefs.rules));
    u.search = keep.toString();
    return u.toString();
  }

  function buildRoundSummaryText() {
    if (!state || state.phase !== 'ended' || !state.roundScore) return '';
    const sc = state.roundScore;
    const ruleName = t(C.ruleSummaryKey(state.rules));
    const parts = [0, 1, 2, 3].map(s => {
      const d = C.nz(sc.deltas[s]);
      return seatName(s) + ' ' + (d > 0 ? '+' + d : d);
    });
    return t('appTitle') + ' (' + ruleName + ') · R' + state.roundNum + ': ' + parts.join(', ');
  }

  function openShareDialog() {
    const shareUrl = buildShareUrl();
    const summary = buildRoundSummaryText();
    document.getElementById('shareUrlInput').value = shareUrl;
    document.getElementById('shareDesc').textContent = summary
      ? summary
      : (p2p && p2pRoomCode
        ? t('roomLabel', { code: p2pRoomCode })
        : (state?.mode === 'puzzle' ? t('sharePuzzleDesc') : t('shareRuleDesc')));
    const qrBox = document.getElementById('shareQrBox');
    if (qrBox && typeof window.QrEncode === 'function') {
      try {
        qrBox.innerHTML = window.QrEncode(shareUrl, 'M').toSvg({ pixelSize: 184, margin: 2 });
      } catch {
        qrBox.textContent = shareUrl;
      }
    }
    const nativeBtn = document.getElementById('shareNativeBtn');
    if (nativeBtn) nativeBtn.hidden = typeof navigator.share !== 'function';
    document.getElementById('shareDialog').showModal();
  }

  // --- Record IO Dialog (#ioDialog) ---
  function openIoDialog() {
    document.getElementById('ioTextarea').value = C.exportRecord(state);
    document.getElementById('ioStatus').textContent = '';
    document.getElementById('ioDialog').showModal();
  }

  // --- Puzzles Dialog ---
  function openPuzzleDialog() {
    const list = document.getElementById('puzzleList');
    if (!list) return;
    list.innerHTML = C.PUZZLES.map(pz =>
      '<div class="puzzle-item"><h3>' + t(pz.titleKey) + '</h3><p>' + t(pz.descKey) + '</p>' +
      '<div class="puzzle-item-actions"><button type="button" class="mini-btn" data-load-pz="' + pz.id + '">' + t('loadPuzzle') + '</button></div></div>'
    ).join('');
    list.querySelectorAll('[data-load-pz]').forEach(btn => {
      btn.addEventListener('click', () => {
        loadPuzzle(btn.dataset.loadPz);
        document.getElementById('puzzleDialog').close();
      });
    });
    document.getElementById('puzzleDialog').showModal();
  }

  function loadPuzzle(puzzleId) {
    const st = C.loadPuzzleState(puzzleId);
    if (!st) return false;
    cleanupP2P();
    clearTimers();
    lastCompletedTrick = null;
    undoStack = [];
    redoStack = [];
    selectedCards = [];
    evalCache = null;
    scoredCurrentRound = false;
    resultDismissed = false;
    state = st;
    viewSeat = st.turn || 0;
    renderAll();
    return true;
  }

  // --- Wire Events ---
  function bindEvents() {
    document.getElementById('language').addEventListener('change', ev => {
      const v = ev.target.value;
      if (v === 'auto') applyLanguage(detectLanguage(navigator.languages, navigator.language), false);
      else applyLanguage(v, true);
    });
    document.getElementById('levelSelect').addEventListener('change', ev => {
      prefs.aiLevel = Number(ev.target.value) || 3;
      for (let s = 1; s < 4; s++) prefs.seats[s].aiLevel = prefs.aiLevel;
      savePrefs();
      renderAll();
    });
    document.getElementById('shareBtn').addEventListener('click', openShareDialog);
    document.getElementById('resultShareBtn').addEventListener('click', openShareDialog);
    document.getElementById('help').addEventListener('click', () => document.getElementById('helpDialog').showModal());

    document.querySelectorAll('[data-close]').forEach(btn => {
      btn.addEventListener('click', () => {
        const d = document.getElementById(btn.dataset.close);
        if (d && d.open) d.close();
      });
    });
    document.addEventListener('keydown', ev => {
      if (ev.key === '?' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName || '')) {
        const h = document.getElementById('helpDialog');
        if (h && !h.open) h.showModal();
      }
    });

    // Main hand action row
    document.getElementById('actionBtn').addEventListener('click', handlePrimaryAction);
    document.getElementById('skipExposeBtn').addEventListener('click', () => {
      selectedCards = [];
      submitHumanExpose([]);
    });
    document.getElementById('hintBtn').addEventListener('click', runHintSelection);
    document.getElementById('puzzleHintBtn').addEventListener('click', () => {
      const pz = C.PUZZLES.find(p => p.id === state?.puzzleId);
      if (pz) toast(t(pz.hintKey));
      runHintSelection();
    });
    document.getElementById('sortBtn').addEventListener('click', () => {
      sortMode = sortMode === 'suit' ? 'rank' : 'suit';
      renderHand();
      renderActionButtons();
    });
    document.getElementById('clearSelBtn').addEventListener('click', () => {
      selectedCards = [];
      renderHand();
      renderActionButtons();
    });

    // Toolbar & two-tap confirmation helpers
    let resetConfirmTimer = null;
    let newRoundConfirmTimer = null;
    const resetBtn = document.getElementById('resetScoreBtn');
    const newRoundBtn = document.getElementById('newRoundBtn');

    function clearResetConfirm() {
      if (resetConfirmTimer) { clearTimeout(resetConfirmTimer); resetConfirmTimer = null; }
      if (resetBtn) {
        resetBtn.classList.remove('confirming');
        resetBtn.textContent = t('resetScores');
      }
    }
    function clearNewRoundConfirm() {
      if (newRoundConfirmTimer) { clearTimeout(newRoundConfirmTimer); newRoundConfirmTimer = null; }
      if (newRoundBtn) {
        newRoundBtn.classList.remove('confirming');
        newRoundBtn.textContent = t('newRound');
      }
    }

    function handleStartNextRound(resetScores) {
      if (p2p && !p2p.isHost) {
        toast(t('hostOnlyAction'));
        return;
      }
      if (resetScores) {
        const b = activeScoreBucket();
        b.rounds = 0;
        b.totals = [0, 0, 0, 0];
        prefs.matchRound = 1;
        savePrefs();
      }
      if (p2p && p2p.isHost) {
        launchHostEncryptedRound({ nextRound: !resetScores, roundNum: resetScores ? 1 : undefined });
      } else {
        startNewRound({ nextRound: !resetScores, roundNum: resetScores ? 1 : undefined });
      }
    }

    function toggleEval() {
      if (!isAssistAllowed()) { toast(t('evalLocked')); return; }
      evalEnabled = !evalEnabled;
      renderAll();
    }
    document.getElementById('undoBtn').addEventListener('click', requestUndo);
    document.getElementById('redoBtn').addEventListener('click', performForward);
    document.getElementById('evalToggleBtn').addEventListener('click', toggleEval);
    document.getElementById('evalStatusTag').addEventListener('click', toggleEval);
    newRoundBtn.addEventListener('click', () => {
      if (p2p && !p2p.isHost) { toast(t('hostOnlyAction')); return; }
      const inProgress = state && state.phase !== 'ended' && state.moveLog.length > 0;
      if (inProgress && !newRoundConfirmTimer) {
        newRoundBtn.classList.add('confirming');
        newRoundBtn.textContent = t('confirmNew');
        toast(t('tapAgainNew'));
        newRoundConfirmTimer = setTimeout(clearNewRoundConfirm, 3000);
        return;
      }
      clearNewRoundConfirm();
      handleStartNextRound(false);
    });
    document.getElementById('resultNextBtn').addEventListener('click', () => handleStartNextRound(false));
    document.getElementById('resultNewMatchBtn').addEventListener('click', () => handleStartNextRound(true));
    document.getElementById('resultCloseBtn').addEventListener('click', () => {
      resultDismissed = true;
      document.getElementById('roundResult').hidden = true;
      renderActionButtons();
    });
    document.getElementById('resultReplayBtn').addEventListener('click', () => {
      resultDismissed = true;
      document.getElementById('roundResult').hidden = true;
      renderActionButtons();
      document.getElementById('sideTabRecord')?.click();
      document.getElementById('tabRecord')?.click();
    });
    resetBtn.addEventListener('click', () => {
      const b = activeScoreBucket();
      const hasData = b.rounds > 0 || b.totals.some(v => v !== 0);
      if (hasData && !resetConfirmTimer) {
        resetBtn.classList.add('confirming');
        resetBtn.textContent = t('confirmReset');
        toast(t('tapAgainReset'));
        resetConfirmTimer = setTimeout(clearResetConfirm, 3000);
        return;
      }
      clearResetConfirm();
      b.rounds = 0;
      b.totals = [0, 0, 0, 0];
      prefs.matchRound = 1;
      savePrefs();
      renderScoreboard();
      renderSeatsAndBadges();
      toast(t('scoresResetDone'));
    });

    // Quick variant switch & ruleTag shortcut on table felt
    document.getElementById('ruleTag').addEventListener('click', () => {
      syncModeDialogFromPrefs();
      document.getElementById('modeDialog').showModal();
    });
    document.getElementById('quickVariantBtn').addEventListener('click', () => {
      if (p2p && !p2p.isHost) { toast(t('hostOnlyAction')); return; }
      const targetPreset = state && state.rules.pigGoatScoring ? 'classic' : 'gongzhu';
      prefs.rules = C.normalizeRules(C.RULE_PRESETS[targetPreset]);
      savePrefs();
      if (p2p && p2p.isHost) launchHostEncryptedRound({ roundNum: 1 });
      else startNewRound({ rules: prefs.rules, roundNum: 1 });
    });

    // Desktop side tabs & Mobile 4 bottom tabs
    document.querySelectorAll('.side-tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.sideTarget;
        document.getElementById('paneSide').dataset.sideTab = target;
        document.querySelectorAll('.side-tab-btn').forEach(b => {
          const act = b.dataset.sideTarget === target;
          b.classList.toggle('active', act);
          b.setAttribute('aria-selected', act ? 'true' : 'false');
        });
      });
    });
    document.querySelectorAll('.mobile-tabs .tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.tabTarget;
        document.querySelector('.workspace').dataset.tab = target;
        document.querySelectorAll('.mobile-tabs .tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tabTarget === target));
      });
    });

    // Mode dialog
    document.getElementById('modeBtn').addEventListener('click', () => {
      syncModeDialogFromPrefs();
      document.getElementById('modeDialog').showModal();
    });
    document.querySelectorAll('#modeSegRow .seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const m = btn.dataset.mode;
        document.querySelectorAll('#modeSegRow .seg-btn').forEach(b => b.classList.toggle('active', b === btn));
        syncModeDialogVisibility(m);
      });
    });
    document.getElementById('rPigGoat').addEventListener('change', ev => {
      populateTargetScoreSelect(ev.target.checked, null);
    });
    document.querySelectorAll('#presetSegRow .seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const pKey = btn.dataset.preset;
        const p = C.RULE_PRESETS[pKey];
        if (!p) return;
        document.querySelectorAll('#presetSegRow .seg-btn').forEach(b => b.classList.toggle('active', b === btn));
        document.getElementById('rPassMode').value = p.passMode;
        document.getElementById('rFirstLead').value = p.firstLead;
        document.getElementById('rShootRule').value = p.shootRule;
        document.getElementById('rJackRule').value = p.jackRule;
        document.getElementById('rFirstNoPts').checked = p.firstTrickNoPoints;
        document.getElementById('rBreakHearts').checked = p.breakHearts;
        document.getElementById('rQueenBreaks').checked = p.queenBreaksHearts;
        document.getElementById('rPigGoat').checked = p.pigGoatScoring;
        document.getElementById('rTransformer').checked = p.transformer;
        document.getElementById('rExpose').checked = p.gongZhuExpose;
        populateTargetScoreSelect(p.pigGoatScoring, p.targetScore);
      });
    });
    document.getElementById('applyModeBtn').addEventListener('click', () => {
      const m = document.querySelector('#modeSegRow .seg-btn.active')?.dataset.mode || 'solo';
      prefs.mode = m;
      prefs.assistPolicy = document.getElementById('assistPolicySelect').value;
      document.querySelectorAll('[data-seat-kind]').forEach(sel => {
        const s = Number(sel.dataset.seatKind);
        prefs.seats[s].kind = sel.value;
      });
      document.querySelectorAll('[data-seat-lv]').forEach(sel => {
        const s = Number(sel.dataset.seatLv);
        prefs.seats[s].aiLevel = Number(sel.value) || 3;
      });
      prefs.rules = readRulesFromDialog();
      savePrefs();
      document.getElementById('modeDialog').close();
      if (m !== 'p2p') { cleanupP2P(); startNewRound({ rules: prefs.rules, roundNum: 1 }); }
      else renderAll();
    });

    // P2P buttons
    document.getElementById('createRoomBtn').addEventListener('click', () => startP2PSession({ isHost: true }));
    document.getElementById('joinRoomBtn').addEventListener('click', () => {
      const code = document.getElementById('joinRoomInput').value;
      if (!code || code.trim().length < 4) { toast(t('invalidRoom')); return; }
      startP2PSession({ isHost: false, roomCode: code, role: 'player' });
    });
    document.getElementById('spectateBtn').addEventListener('click', () => {
      const code = document.getElementById('joinRoomInput').value;
      if (!code || code.trim().length < 4) { toast(t('invalidRoom')); return; }
      startP2PSession({ isHost: false, roomCode: code, role: 'spectator' });
    });
    document.getElementById('leaveToAiBtn').addEventListener('click', () => {
      if (p2p) p2p.leaveVoluntarily();
      cleanupP2P();
      prefs.mode = 'solo';
      savePrefs();
      startNewRound({ roundNum: 1 });
    });
    document.getElementById('disconnectBtn').addEventListener('click', () => {
      cleanupP2P();
      prefs.mode = 'solo';
      savePrefs();
      startNewRound({ roundNum: 1 });
    });

    // Appearance in Help
    document.getElementById('helpFeltSelect').addEventListener('change', ev => {
      prefs.felt = ev.target.value; savePrefs(); applyAppearance();
    });
    const spSel = document.getElementById('helpAiSpeedSelect');
    if (spSel) {
      spSel.addEventListener('change', ev => {
        prefs.aiSpeed = ev.target.value;
        savePrefs();
      });
    }
    const feltArea = document.querySelector('.table-felt');
    if (feltArea) {
      feltArea.addEventListener('click', ev => {
        if (ev.target.closest('button, a, select, input, .player-hand, .round-result')) return;
        flushPendingPacing();
      });
    }
    document.getElementById('helpFourColor').addEventListener('change', ev => {
      prefs.fourColor = ev.target.checked; savePrefs(); renderAll();
    });
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      btn.addEventListener('click', () => { prefs.shellTheme = btn.dataset.swatch; savePrefs(); applyShellTheme(); });
    });
    const shellColorInp = document.getElementById('helpShellColor');
    if (shellColorInp) {
      shellColorInp.addEventListener('input', ev => {
        prefs.shellTheme = 'custom';
        prefs.shellCustomColor = ev.target.value;
        savePrefs();
        applyShellTheme();
      });
    }
    const resizer = document.getElementById('sideResizer');
    if (resizer) {
      let dragging = false;
      const moveAt = clientX => {
        const isRtl = document.documentElement.dir === 'rtl';
        applySideWidth(isRtl ? clientX - 8 : window.innerWidth - clientX - 8);
      };
      resizer.addEventListener('pointerdown', e => {
        if (window.innerWidth < 960) return;
        dragging = true;
        document.body.classList.add('resizing-side');
        try { resizer.setPointerCapture(e.pointerId); } catch { /* ignore */ }
        e.preventDefault();
      });
      resizer.addEventListener('pointermove', e => { if (dragging) moveAt(e.clientX); });
      const stopDrag = () => {
        if (!dragging) return;
        dragging = false;
        document.body.classList.remove('resizing-side');
        savePrefs();
      };
      resizer.addEventListener('pointerup', stopDrag);
      resizer.addEventListener('pointercancel', stopDrag);
      resizer.addEventListener('dblclick', () => { applySideWidth(336); savePrefs(); });
      resizer.addEventListener('keydown', e => {
        if (e.key === 'ArrowLeft') { applySideWidth(prefs.sideWidth + (document.documentElement.dir === 'rtl' ? -16 : 16)); savePrefs(); e.preventDefault(); }
        else if (e.key === 'ArrowRight') { applySideWidth(prefs.sideWidth + (document.documentElement.dir === 'rtl' ? 16 : -16)); savePrefs(); e.preventDefault(); }
      });
      window.addEventListener('resize', () => applySideWidth(prefs.sideWidth));
    }

    // Curtain reveal
    document.getElementById('curtainRevealBtn').addEventListener('click', () => {
      curtainPendingSeat = null;
      document.getElementById('passCurtain').hidden = true;
      renderAll();
    });

    // Undo consent modal
    document.getElementById('undoAcceptBtn').addEventListener('click', () => {
      document.getElementById('undoReqDialog').close();
      const cb = pendingUndoCallback; pendingUndoCallback = null;
      if (cb) cb(true);
    });
    document.getElementById('undoDeclineBtn').addEventListener('click', () => {
      document.getElementById('undoReqDialog').close();
      const cb = pendingUndoCallback; pendingUndoCallback = null;
      if (cb) cb(false);
    });

    // Record IO
    document.getElementById('ioBtn').addEventListener('click', openIoDialog);
    document.getElementById('ioCopyBtn').addEventListener('click', async () => {
      const txt = document.getElementById('ioTextarea').value;
      try { await navigator.clipboard.writeText(txt); toast(t('copied')); }
      catch { toast(t('copyFallback')); }
    });
    document.getElementById('ioDownloadBtn').addEventListener('click', () => {
      const blob = new Blob([document.getElementById('ioTextarea').value], { type: 'text/plain;charset=utf-8' });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.setAttribute('href', blobUrl);
      a.download = 'hearts-record.txt';
      a.click();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
    });
    document.getElementById('ioImportBtn').addEventListener('click', () => {
      const txt = document.getElementById('ioTextarea').value;
      const res = C.importRecord(txt);
      const stEl = document.getElementById('ioStatus');
      if (!res.ok) {
        stEl.textContent = res.error;
        return;
      }
      clearTimers();
      lastCompletedTrick = null;
      state = res.state;
      undoStack = [];
      redoStack = [];
      selectedCards = [];
      viewSeat = determineNextViewSeat();
      stEl.textContent = t('recordLoaded');
      renderAll();
      document.getElementById('ioDialog').close();
      toast(t('recordLoaded'));
    });

    // Puzzles
    document.getElementById('puzzleBtn').addEventListener('click', openPuzzleDialog);

    // Share actions
    document.getElementById('shareCopyLinkBtn').addEventListener('click', async () => {
      const shareUrl = document.getElementById('shareUrlInput').value;
      const summary = buildRoundSummaryText();
      const payload = summary ? (summary + '\n' + shareUrl) : shareUrl;
      try { await navigator.clipboard.writeText(payload); toast(t('copied')); }
      catch { toast(t('copyFallback')); }
    });
    document.getElementById('shareCopyRecordBtn').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(C.exportRecord(state)); toast(t('copied')); }
      catch { toast(t('copyFallback')); }
    });
    document.getElementById('shareNativeBtn').addEventListener('click', async () => {
      const shareUrl = document.getElementById('shareUrlInput').value;
      const summary = buildRoundSummaryText();
      try { await navigator.share({ title: t('appTitle'), text: summary || undefined, url: shareUrl }); } catch { /* cancelled */ }
    });

    // Fatal recovery (safe refresh without forbidden API names)
    document.getElementById('fatalResetBtn').addEventListener('click', () => {
      safeRemove(STORE_KEY);
      safeRemove(LANG_KEY);
      location.replace(location.href);
    });
    document.getElementById('fatalReloadBtn').addEventListener('click', () => {
      location.replace(location.href);
    });
  }

  // Expose minimal clean API for automated E2E verification
  window.HeartsApp = {
    getState: () => state ? {
      phase: state.phase,
      roundNum: state.roundNum,
      passDirection: state.passDirection,
      trickNumber: state.trickNumber,
      playedCount: state.playedBySeat.reduce((sum, a) => sum + a.length, 0),
      turn: state.turn,
      mySeat: p2p ? p2pMySeat : viewSeat,
      handCount: state.hands[viewSeat]?.length || 0,
      hand: (state.hiddenSeats && state.hiddenSeats[viewSeat]) ? [] : (state.hands[viewSeat] || []).slice(),
      legal: state.phase === 'playing' && state.turn === viewSeat ? C.getLegalPlays(state, viewSeat) : [],
      selected: selectedCards.slice(),
      rules: C.encodeRules(state.rules),
      preset: state.rules.preset,
      mode: state.mode,
      room: p2pRoomCode,
      cryptoVerified: state.cryptoVerified,
      heartsBroken: state.heartsBroken
    } : null,
    loadPuzzle,
    setRulesPreset: preset => {
      if (!C.RULE_PRESETS[preset]) return false;
      prefs.rules = C.normalizeRules(C.RULE_PRESETS[preset]);
      savePrefs();
      startNewRound({ rules: prefs.rules, roundNum: 1 });
      return true;
    },
    startLocalP2P: opts => startP2PSession(Object.assign({ mode: 'local' }, opts)),
    triggerUndo: performUndoNow,
    triggerForward: performForward
  };

  function boot() {
    bindEvents();
    const params = new URLSearchParams(location.search);
    if (params.get('rules')) {
      prefs.rules = C.decodeRules(params.get('rules'));
      savePrefs();
    }
    applyLanguage(resolveInitialLang(), null);
    if (params.get('puzzle') && loadPuzzle(params.get('puzzle'))) {
      // Loaded shared puzzle directly
    } else if (params.get('room')) {
      startNewRound({ roundNum: 1 });
      const roomCode = params.get('room');
      const role = params.get('spectate') === '1' ? 'spectator' : 'player';
      startP2PSession({ isHost: false, roomCode, role, mode: 'webrtc' });
    } else {
      startNewRound({ roundNum: prefs.matchRound || 1 });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();
