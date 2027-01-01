// Gate 6: Real Headless Chrome CDP Dual-Viewport & Dual-Tab P2P E2E Verification
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, join } from 'node:path';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAllowedPreviewFile } from './preview.mjs';

const CHROME_PATHS = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
];
const BROWSER = CHROME_PATHS.find(p => existsSync(p));
if (!BROWSER) throw new Error('No Chromium/Chrome binary found for E2E.');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml'
};

function startStaticServer(rootDir) {
  const server = createServer(async (req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    const file = p === '/' ? 'index.html' : p.slice(1);
    if (isAllowedPreviewFile(file)) {
      try {
        const data = await readFile(join(rootDir, file));
        res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(data);
        return;
      } catch { /* fallthrough */ }
    }
    res.writeHead(404).end();
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r({ server, url: `http://127.0.0.1:${server.address().port}/` })));
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { res, rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('Eval error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result?.value;
  }
  close() { try { this.ws.close(); } catch { /* ignore */ } }
}

const wait = ms => new Promise(r => setTimeout(r, ms));
const rootDir = resolve('.');
const { server, url } = await startStaticServer(rootDir);
const userData = mkdtempSync(join(tmpdir(), 'hrt-edge-'));
const debugPort = 9300 + Math.floor(Math.random() * 400);
const proc = spawn(BROWSER, [
  '--headless=new', '--disable-gpu', '--no-sandbox',
  `--remote-debugging-port=${debugPort}`,
  `--user-data-dir=${userData}`,
  'about:blank'
], { stdio: 'ignore' });

async function getJSON(u) {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(u); if (r.ok) return r.json(); } catch { /* retry */ }
    await wait(150);
  }
  throw new Error('CDP endpoint timeout: ' + u);
}

async function openTab(targetUrl) {
  const res = await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(targetUrl)}`, { method: 'PUT' });
  const info = await res.json();
  const c = new CDPClient(info.webSocketDebuggerUrl);
  await c.ready;
  await c.send('Runtime.enable');
  await c.send('Page.enable');
  await c.send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => {});
  await c.send('Page.setDownloadBehavior', { behavior: 'deny' }).catch(() => {});
  return { client: c, id: info.id };
}

try {
  await getJSON(`http://127.0.0.1:${debugPort}/json/version`);
  const errors = [];
  function watchErrors(client, label) {
    client.ws.addEventListener('message', ev => {
      const m = JSON.parse(ev.data);
      if (m.method === 'Runtime.exceptionThrown') errors.push(`[${label}] exception: ${m.params?.exceptionDetails?.text}`);
      if (m.method === 'Runtime.consoleAPICalled' && m.params?.type === 'error') errors.push(`[${label}] console.error: ${JSON.stringify(m.params.args)}`);
    });
  }

  // ---- 1. Desktop 1280x800 single-page dual-pane ----
  const desk = await openTab(url + '?lang=zh-TW');
  watchErrors(desk.client, 'desktop');
  await desk.client.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await wait(800);

  const dInfo = await desk.client.eval(`(() => {
    const tableRect = document.querySelector('.pane-table').getBoundingClientRect();
    const topRect = document.querySelector('.topbar').getBoundingClientRect();
    const sideRect = document.querySelector('.pane-side').getBoundingClientRect();
    const cards = [...document.querySelectorAll('#playerHand .card-btn')];
    const cardBtn = cards[0];
    const nextBtn = cards[1];
    const lastBtn = cards[cards.length - 1];
    const cardRect = cardBtn ? cardBtn.getBoundingClientRect() : null;
    const lastRect = lastBtn ? lastBtn.getBoundingClientRect() : null;
    const hitLeft = cardRect ? document.elementFromPoint(cardRect.left + 10, cardRect.top + cardRect.height * 0.5) : null;
    const hitOverlap = cardRect ? document.elementFromPoint(cardRect.right - 8, cardRect.top + cardRect.height * 0.5) : null;
    const hitLast = lastRect ? document.elementFromPoint(lastRect.left + lastRect.width * 0.5, lastRect.top + lastRect.height * 0.5) : null;
    const emptySlot = document.querySelector('.tc-slot.empty');
    const svgEl = document.querySelector('#playerHand svg.pcard-svg');
    return {
      lang: document.documentElement.lang,
      version: document.getElementById('version')?.textContent,
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      hasSide: getComputedStyle(document.querySelector('.pane-side')).display !== 'none',
      mobileTabsHidden: getComputedStyle(document.querySelector('.mobile-tabs')).display === 'none',
      handSvgCount: document.querySelectorAll('#playerHand svg.pcard-svg').length,
      undoText: document.getElementById('undoBtn')?.textContent,
      fwdText: document.getElementById('redoBtn')?.textContent,
      moreAppsHref: document.getElementById('moreAppsLink')?.getAttribute('href'),
      tableTop: Math.round(tableRect.top),
      tableBottom: Math.round(tableRect.bottom),
      tableHeight: Math.round(tableRect.height),
      tableRight: Math.round(tableRect.right),
      topTop: Math.round(topRect.top),
      topLeft: Math.round(topRect.left),
      sideLeft: Math.round(sideRect.left),
      sideWidth: Math.round(sideRect.width),
      innerHeight: window.innerHeight,
      cardWidth: cardRect ? Math.round(cardRect.width) : 0,
      cardHitOk: Boolean(
        hitLeft && hitLeft.closest('.card-btn') === cardBtn &&
        hitOverlap && hitOverlap.closest('.card-btn') === nextBtn &&
        hitLast && hitLast.closest('.card-btn') === lastBtn
      ),
      emptySlotPe: emptySlot ? getComputedStyle(emptySlot).pointerEvents : 'none',
      svgPe: svgEl ? getComputedStyle(svgEl).pointerEvents : 'none',
      seat0Name: document.getElementById('seat0Name')?.textContent,
      sbNames: [...document.querySelectorAll('#scoreboardGrid .sb-name')].map(el => el.textContent),
      voidNames: [...document.querySelectorAll('#voidMatrix .void-name')].map(el => el.textContent),
      takenNames: [...document.querySelectorAll('#playerTakenList .played-seat-head strong')].map(el => el.textContent),
      evalTagName: document.getElementById('evalStatusTag')?.tagName,
      state: window.HeartsApp?.getState()
    };
  })()`);
  assert.equal(dInfo.lang, 'zh-TW');
  assert.match(dInfo.version, /^v\d{3,} by TaiOne$/);
  assert.equal(dInfo.overflow, false, 'Desktop horizontal overflow!');
  assert.equal(dInfo.hasSide, true);
  assert.equal(dInfo.mobileTabsHidden, true);
  assert.equal(dInfo.handSvgCount, 13);
  assert.match(dInfo.undoText, /悔棋/);
  assert.match(dInfo.fwdText, /前進/);
  assert.doesNotMatch(dInfo.fwdText, /重做/);
  assert.equal(dInfo.moreAppsHref, 'https://peterkuo.github.io/webApps/');
  // Gate: Desktop >= 960px full-height left table, topbar tucked into right sidebar
  assert.ok(dInfo.tableTop <= dInfo.topTop + 2, `Left table must align to top of right topbar (tableTop=${dInfo.tableTop}, topTop=${dInfo.topTop})`);
  assert.ok(dInfo.tableHeight >= dInfo.innerHeight - 36, `Left table must span full height (tableHeight=${dInfo.tableHeight}, vh=${dInfo.innerHeight})`);
  assert.ok(dInfo.topLeft >= dInfo.tableRight, `Topbar must live in right column (topLeft=${dInfo.topLeft}, tableRight=${dInfo.tableRight})`);
  assert.ok(dInfo.sideWidth >= 306 && dInfo.sideWidth <= 350, `Right column width expected ~308-344px, got ${dInfo.sideWidth}`);
  assert.ok(dInfo.cardWidth >= 82, `Desktop hand cards should scale up on full-height table (got ${dInfo.cardWidth}px)`);
  // Gate: Pointer-events isolation & hit-testing
  assert.equal(dInfo.emptySlotPe, 'none', 'Empty trick slots must have pointer-events: none');
  assert.equal(dInfo.svgPe, 'none', 'Card SVG must have pointer-events: none');
  assert.equal(dInfo.cardHitOk, true, 'elementFromPoint on hand card must hit .card-btn');
  // Gate: Consistent compass seat labeling across table, scoreboard, void matrix, taken list
  assert.equal(dInfo.seat0Name, '南家（你）', 'Seat 0 must show South (You) compass label');
  assert.deepEqual(dInfo.sbNames, ['南家（你）', '西家', '北家', '東家']);
  assert.deepEqual(dInfo.voidNames, ['南家（你）', '西家', '北家', '東家']);
  assert.deepEqual(dInfo.takenNames, ['南家（你）', '西家', '北家', '東家']);
  // Gate: Eval status pill must be a real toggle <button>
  assert.equal(dInfo.evalTagName, 'BUTTON', '#evalStatusTag must be a <button>, not a fake <span>');

  // Check Tracker 52-card matrix + void matrix + taken list
  await desk.client.eval(`document.getElementById('sideTabTracker').click()`);
  await wait(120);
  const trk = await desk.client.eval(`({
    cells: document.querySelectorAll('#deckMatrix .dm-cell').length,
    voidSeats: document.querySelectorAll('#voidMatrix .void-cell').length,
    takenSeats: document.querySelectorAll('#playerTakenList .played-seat-card').length,
    pigHighlight: document.querySelectorAll('#deckMatrix .key-pig').length,
    heartHighlight: document.querySelectorAll('#deckMatrix .key-heart').length
  })`);
  assert.equal(trk.cells, 52);
  assert.equal(trk.voidSeats, 4);
  assert.equal(trk.takenSeats, 4);
  assert.equal(trk.pigHighlight, 1);
  assert.equal(trk.heartHighlight, 13);

  // Verify R163 shell swatches + dark-mode tracker separation + #language in Help + Online Lobby in Mode menu + resizer
  await desk.client.eval(`document.getElementById('help').click()`);
  await wait(120);
  const darkCheck = await desk.client.eval(`(() => {
    document.querySelector('#helpShellSwatches [data-swatch="pineDark"]').click();
    const cs = getComputedStyle(document.documentElement);
    const cellBg = getComputedStyle(document.querySelector('#deckMatrix .dm-cell.unseen')).backgroundColor;
    const cardBg = document.querySelector('#playerHand svg.pcard-svg rect')?.getAttribute('fill');
    return {
      shell: document.documentElement.dataset.shell,
      tone: document.documentElement.dataset.themeTone,
      bg: cs.getPropertyValue('--bg').trim(),
      suitRed: cs.getPropertyValue('--suit-red').trim(),
      cellBg,
      cardBg,
      langInHelp: !!document.querySelector('#helpDialog #language'),
      resizerOk: getComputedStyle(document.getElementById('sideResizer')).display !== 'none'
    };
  })()`);
  assert.equal(darkCheck.shell, 'pineDark');
  assert.equal(darkCheck.tone, 'dark');
  assert.equal(darkCheck.bg, '#17211d');
  assert.equal(darkCheck.suitRed, '#ff8c82');
  assert.notEqual(darkCheck.cellBg, 'rgb(255, 255, 255)', 'Dark mode tracker unseen cell must not stay white');
  assert.equal(darkCheck.cardBg, '#fbfaf6', 'Playing card face must stay high-contrast light');
  assert.equal(darkCheck.langInHelp, true, '#language must be inside #helpDialog');
  assert.equal(darkCheck.resizerOk, true, 'Desktop sidebar resizer must be visible');
  await desk.client.eval(`document.querySelector('#helpShellSwatches [data-swatch="warm"]').click(); document.getElementById('helpDialog').close();`);
  const lobbyCheck = await desk.client.eval(`(() => {
    const homeP2P = [...document.querySelectorAll('.topbar button, .side-toolbar button')].some(b => /p2p|連線/i.test(b.textContent || ''));
    document.getElementById('modeBtn').click();
    const title = document.querySelector('#p2pLobbyBox .p2p-lobby-title')?.textContent || '';
    document.querySelector('#modeSegRow [data-mode="p2p"]').click();
    const vis = !document.getElementById('p2pLobbyBox').hidden;
    document.getElementById('modeDialog').close();
    return { homeP2P, title, vis };
  })()`);
  assert.equal(lobbyCheck.homeP2P, false);
  assert.ok(lobbyCheck.title.includes('連線大廳'));
  assert.equal(lobbyCheck.vis, true);

  // Switch preset to Taiwan Gong Zhu & verify goat + transformer highlights + no duplicate skipExpose button!
  await desk.client.eval(`window.HeartsApp.setRulesPreset('gongzhu')`);
  await wait(250);
  const gz = await desk.client.eval(`({
    preset: window.HeartsApp.getState().preset,
    phase: window.HeartsApp.getState().phase,
    goatHighlight: document.querySelectorAll('#deckMatrix .key-goat').length,
    transHighlight: document.querySelectorAll('#deckMatrix .key-trans').length,
    skipHiddenWhenEmpty: document.getElementById('skipExposeBtn')?.hidden === true,
    quickBtnVisible: document.getElementById('quickVariantBtn')?.hidden === false
  })`);
  assert.equal(gz.preset, 'gongzhu');
  assert.equal(gz.phase, 'expose');
  assert.equal(gz.goatHighlight, 1);
  assert.equal(gz.transHighlight, 1);
  assert.equal(gz.skipHiddenWhenEmpty, true, 'skipExposeBtn must be hidden when 0 cards selected');
  assert.equal(gz.quickBtnVisible, true, 'quickVariantBtn must be visible on felt');

  // Verify slimmed #modeDialog (seatConfigBox hidden in solo, targetScore present, duplicate feltSelect removed)
  await desk.client.eval(`document.getElementById('modeBtn').click()`);
  await wait(120);
  const modeCheck = await desk.client.eval(`({
    seatHiddenInSolo: document.getElementById('seatConfigBox')?.hidden === true,
    hasTargetScore: !!document.getElementById('rTargetScore'),
    noDupFelt: !document.getElementById('feltSelect'),
    hasDetails: !!document.getElementById('customRulesDetails')
  })`);
  assert.equal(modeCheck.seatHiddenInSolo, true, 'seatConfigBox must be hidden in solo mode');
  assert.equal(modeCheck.hasTargetScore, true, 'rTargetScore must exist');
  assert.equal(modeCheck.noDupFelt, true, 'duplicate feltSelect must be removed from modeDialog');
  assert.equal(modeCheck.hasDetails, true, 'customRulesDetails must exist');
  await desk.client.eval(`document.getElementById('modeDialog').close()`);

  // Open Eval panel ("◎ 評估") & verify #evalStatusTag pill toggles eval on/off
  await desk.client.eval(`document.getElementById('sideTabEval').click(); document.getElementById('evalStatusTag').click()`);
  await wait(200);
  const evalOn = await desk.client.eval(`({
    pillPressed: document.getElementById('evalStatusTag')?.getAttribute('aria-pressed'),
    btnPressed: document.getElementById('evalToggleBtn')?.getAttribute('aria-pressed'),
    pillText: document.getElementById('evalStatusTag')?.textContent,
    bodyLen: document.getElementById('evalBody')?.textContent.length || 0
  })`);
  assert.equal(evalOn.pillPressed, 'true', '#evalStatusTag click must enable eval');
  assert.equal(evalOn.btnPressed, 'true', '#evalToggleBtn must sync with #evalStatusTag');
  assert.equal(evalOn.pillText, '開啟');
  assert.ok(evalOn.bodyLen > 5);
  await desk.client.eval(`document.getElementById('evalStatusTag').click()`);
  await wait(120);
  assert.equal(await desk.client.eval(`document.getElementById('evalStatusTag')?.getAttribute('aria-pressed')`), 'false', '#evalStatusTag second click must disable eval');
  assert.equal(await desk.client.eval(`document.getElementById('evalToggleBtn')?.getAttribute('aria-pressed')`), 'false');

  // Share dialog QR <svg> check
  await desk.client.eval(`document.getElementById('shareBtn').click()`);
  await wait(250);
  const qrCheck = await desk.client.eval(`(() => {
    const svg = document.querySelector('#shareQrBox svg');
    if (!svg) return { ok: false };
    const r = svg.getBoundingClientRect();
    return { ok: r.width >= 100 && r.height >= 100 && !!svg.querySelector('path'), w: r.width, h: r.height };
  })()`);
  assert.equal(qrCheck.ok, true, 'QR <svg> must render visibly');
  await desk.client.eval(`document.getElementById('shareDialog').close()`);

  // Load puzzle p8-gongzhu-pig, play ♦K, verify undo/forward & #ioDialog HEARTS-RECORD v1
  await desk.client.eval(`window.HeartsApp.loadPuzzle('p8-gongzhu-pig')`);
  await wait(200);
  await desk.client.eval(`document.querySelector('#playerHand .card-btn[data-card="25"]').click()`); // DK
  await wait(100);
  await desk.client.eval(`document.getElementById('actionBtn').click()`);
  await wait(150);
  await desk.client.eval(`document.getElementById('ioBtn').click()`);
  await wait(150);
  const recTxt = await desk.client.eval(`document.getElementById('ioTextarea').value`);
  assert.match(recTxt, /^HEARTS-RECORD v1/);
  await desk.client.eval(`document.getElementById('ioImportBtn').click()`);
  await wait(180);
  assert.equal(await desk.client.eval(`window.HeartsApp.getState().phase`), 'playing');

  // Finish 3-card puzzle p10-endgame-exact -> verify roundResult × close button + View Results reopen
  await desk.client.eval(`window.HeartsApp.loadPuzzle('p10-endgame-exact')`);
  await wait(200);
  for (let step = 0; step < 25; step++) {
    const st = await desk.client.eval(`window.HeartsApp.getState()`);
    if (st.phase === 'ended') break;
    if (st.turn === 0 && st.legal.length > 0) {
      await desk.client.eval(`(() => { const st = window.HeartsApp.getState(); const btn = document.querySelector('#playerHand .card-btn[data-card="' + st.legal[0] + '"]'); if (btn) { btn.click(); document.getElementById('actionBtn').click(); } })()`);
    } else {
      await desk.client.eval(`document.querySelector('.table-felt')?.click()`);
    }
    await wait(250);
  }
  await wait(300);
  const resInfo = await desk.client.eval(`(() => ({
    phase: window.HeartsApp.getState().phase,
    overlayVisible: document.getElementById('roundResult')?.hidden === false,
    closeVisible: !!document.getElementById('resultCloseBtn'),
    resultNames: [...document.querySelectorAll('#resultScores .rs-row span:first-child')].map(el => el.textContent)
  }))()`);
  assert.equal(resInfo.phase, 'ended', 'p10-endgame-exact must reach ended phase');
  assert.equal(resInfo.overlayVisible, true, 'roundResult overlay must be shown');
  assert.equal(resInfo.closeVisible, true, 'resultCloseBtn × must exist');
  assert.equal(resInfo.resultNames[0], '南家（你）', 'Result breakdown must show compass label 南家（你）');
  await desk.client.eval(`document.getElementById('resultCloseBtn').click()`);
  await wait(120);
  const afterClose = await desk.client.eval(`(() => ({
    overlayHidden: document.getElementById('roundResult')?.hidden === true,
    actText: document.getElementById('actionBtn')?.textContent,
    actDisabled: document.getElementById('actionBtn')?.disabled
  }))()`);
  assert.equal(afterClose.overlayHidden, true, 'Clicking × must dismiss roundResult overlay');
  assert.equal(afterClose.actDisabled, false, 'Action button must switch to enabled View Results');
  assert.equal(afterClose.actText, '查看結算');
  await desk.client.eval(`document.getElementById('actionBtn').click()`);
  await wait(120);
  assert.equal(await desk.client.eval(`document.getElementById('roundResult')?.hidden`), false, 'Clicking View Results must reopen roundResult');
  await desk.client.eval(`document.getElementById('resultCloseBtn').click(); document.getElementById('evalStatusTag').click();`);
  await wait(120);
  assert.equal(await desk.client.eval(`document.getElementById('roundResult')?.hidden`), true, 'Dismissed roundResult must stay hidden on re-render');

  // ---- 2. Mobile 390x844 + 4 lightweight tabs preserve selected cards + 0px overflow ----
  const mob = await openTab(url + '?lang=zh-TW');
  watchErrors(mob.client, 'mobile');
  await mob.client.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await wait(650);
  await mob.client.eval(`window.HeartsApp.loadPuzzle('p6-void-setup')`); // pass 3 cards
  await wait(200);

  const mOverflow0 = await mob.client.eval(`document.documentElement.scrollWidth - window.innerWidth`);
  assert.ok(mOverflow0 <= 0, `Mobile table overflow: ${mOverflow0}px`);

  await mob.client.eval(`const bs = document.querySelectorAll('#playerHand .card-btn'); bs[0].click(); bs[1].click();`);
  await wait(100);
  const selBefore = await mob.client.eval(`window.HeartsApp.getState().selected`);
  assert.equal(selBefore.length, 2);

  for (const tabId of ['tabTracker', 'tabRecord', 'tabEval', 'tabTable']) {
    await mob.client.eval(`document.getElementById('${tabId}').click()`);
    await wait(120);
    const ov = await mob.client.eval(`document.documentElement.scrollWidth - window.innerWidth`);
    assert.ok(ov <= 0, `Mobile ${tabId} overflow: ${ov}px`);
  }
  const selAfter = await mob.client.eval(`window.HeartsApp.getState().selected`);
  assert.deepEqual(selAfter, selBefore, 'Switching 4 mobile tabs must preserve selected cards!');

  // ---- 3. Tri-window same-browser P2P (Host + Guest + Spectator: SRA deal -> Pass -> Play Trick -> Next Round) ----
  const host = await openTab(url + '?lang=en&rules=CR2110A0000100');
  const guest = await openTab(url + '?lang=en&rules=CR2110A0000100');
  const spec = await openTab(url + '?lang=en&rules=CR2110A0000100');
  watchErrors(host.client, 'p2p-host');
  watchErrors(guest.client, 'p2p-guest');
  watchErrors(spec.client, 'p2p-spec');
  await wait(450);
  await host.client.eval(`window.HeartsApp.startLocalP2P({ isHost: true, roomCode: 'HT77', role: 'player' })`);
  await wait(600);
  await guest.client.eval(`window.HeartsApp.startLocalP2P({ isHost: false, roomCode: 'HT77', role: 'player' })`);
  await wait(500);
  await spec.client.eval(`window.HeartsApp.startLocalP2P({ isHost: false, roomCode: 'HT77', role: 'spectator' })`);
  await wait(500);
  const hs = await host.client.eval(`window.HeartsApp.getState()`);
  const gs = await guest.client.eval(`window.HeartsApp.getState()`);
  const ss = await spec.client.eval(`window.HeartsApp.getState()`);
  assert.equal(hs.room, 'HT77');
  assert.equal(gs.room, 'HT77');
  assert.equal(ss.room, 'HT77');
  assert.equal(hs.cryptoVerified, true, 'Host SRA proof must verify');
  assert.equal(gs.handCount, 13, 'Guest must receive 13 private cards');
  assert.equal(ss.phase, hs.phase, 'Spectator must sync initial phase');

  // Complete SHA-256 Commit-Reveal pass on both Host and Guest
  if (hs.phase === 'passing') {
    await host.client.eval(`(() => { const b = document.querySelectorAll('#playerHand .card-btn'); b[0].click(); b[1].click(); b[2].click(); document.getElementById('actionBtn').click(); })()`);
    await guest.client.eval(`(() => { const b = document.querySelectorAll('#playerHand .card-btn'); b[0].click(); b[1].click(); b[2].click(); document.getElementById('actionBtn').click(); })()`);
    await wait(700);
  }
  const hsPlay = await host.client.eval(`window.HeartsApp.getState()`);
  const gsPlay = await guest.client.eval(`window.HeartsApp.getState()`);
  const ssPlay = await spec.client.eval(`window.HeartsApp.getState()`);
  assert.equal(hsPlay.phase, 'playing', 'Host must enter playing phase after pass');
  assert.equal(gsPlay.phase, 'playing', 'Guest must enter playing phase after pass');
  assert.equal(ssPlay.phase, 'playing', 'Spectator must sync playing phase after pass');

  // Drive at least 1 complete trick (4 cards) across Host, Guest, and AI seats!
  for (let step = 0; step < 16; step++) {
    const curH = await host.client.eval(`window.HeartsApp.getState()`);
    if (curH.trickNumber >= 1) break;
    if (curH.turn === curH.mySeat && curH.legal.length > 0) {
      await host.client.eval(`(() => { const st = window.HeartsApp.getState(); const btn = document.querySelector('#playerHand .card-btn[data-card="' + st.legal[0] + '"]'); btn.click(); document.getElementById('actionBtn').click(); })()`);
    } else {
      const curG = await guest.client.eval(`window.HeartsApp.getState()`);
      if (curG.turn === curG.mySeat && curG.legal.length > 0) {
        await guest.client.eval(`(() => { const st = window.HeartsApp.getState(); const btn = document.querySelector('#playerHand .card-btn[data-card="' + st.legal[0] + '"]'); btn.click(); document.getElementById('actionBtn').click(); })()`);
      }
    }
    await wait(380);
  }
  await wait(800);
  const hsT1 = await host.client.eval(`window.HeartsApp.getState()`);
  const gsT1 = await guest.client.eval(`window.HeartsApp.getState()`);
  const ssT1 = await spec.client.eval(`window.HeartsApp.getState()`);
  assert.ok(hsT1.trickNumber >= 1, 'Host must complete trick 1');
  assert.equal(gsT1.trickNumber, hsT1.trickNumber, 'Guest trickNumber must match Host');
  assert.equal(ssT1.trickNumber, hsT1.trickNumber, 'Spectator trickNumber must match Host');
  assert.equal(gsT1.playedCount, hsT1.playedCount, 'Guest playedCount must match Host');
  assert.equal(ssT1.playedCount, hsT1.playedCount, 'Spectator playedCount must match Host');

  // Host starts next round (two-tap confirm since moves were played) -> Guest & Spectator sync Round 2!
  await host.client.eval(`document.getElementById('newRoundBtn').click(); document.getElementById('newRoundBtn').click();`);
  await wait(700);
  const hsR2 = await host.client.eval(`window.HeartsApp.getState()`);
  const gsR2 = await guest.client.eval(`window.HeartsApp.getState()`);
  const ssR2 = await spec.client.eval(`window.HeartsApp.getState()`);
  assert.equal(hsR2.roundNum, 2, 'Host must advance to round 2');
  assert.equal(gsR2.roundNum, 2, 'Guest must sync round 2');
  assert.equal(ssR2.roundNum, 2, 'Spectator must sync round 2');
  assert.equal(gsR2.handCount, 13, 'Guest must receive 13 new cards in round 2');

  // ---- 4. Standalone offline.html (file://) smoke ----
  const off = await openTab('file:///' + join(rootDir, 'offline.html').replaceAll('\\', '/'));
  watchErrors(off.client, 'offline');
  await wait(450);
  assert.equal(await off.client.eval(`document.querySelectorAll('#playerHand svg.pcard-svg').length`), 13);

  assert.equal(errors.length, 0, 'Browser errors:\n' + errors.join('\n'));
  console.log(`PASS e2e-edge: desktop(1280x800)=0px(cardW=${dInfo.cardWidth}px,top=${dInfo.tableTop},h=${dInfo.tableHeight}), mobile(390x844)=${mOverflow0}px, seats=OK, eval-toggle=OK, result-close=OK, hit-test=OK, 4-tabs-keep-sel=OK, gongzhu-expose=OK, qr-svg=${qrCheck.w}x${qrCheck.h}, io=OK, p2p-sra-pass-play-spec-r2=OK, offline-file=OK, errors=0`);
  desk.client.close(); mob.client.close(); host.client.close(); guest.client.close(); spec.client.close(); off.client.close();
} catch (err) {
  console.error('FAIL e2e-edge:', err);
  process.exitCode = 1;
} finally {
  try { proc.kill('SIGKILL'); } catch { /* ignore */ }
  server.close();
  await wait(250);
  try { rmSync(userData, { recursive: true, force: true }); } catch { /* ignore */ }
  process.exit(process.exitCode || 0);
}
