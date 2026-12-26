# 產品評審團審查意見：`hearts`

> 修繕進度：已於 v002 完成 Top 3 與關鍵 Bug 修繕
> 審閱日期：2026-12-26｜審閱模式：多觀點產品評審團（唯讀審閱，未修改任何程式碼）
> 綜合評分：**73 / 100**（🔴 <75 需重構或大修）｜美學 84 · 介面合理性 62 · 極簡 68 · 傳播 74 · 護城河 85
> 一句總評：單機與AI吃墩引擎是90分精品，但P2P客端假手牌驗證卡死與觀戰空殼是實戰必撞的硬傷，且台灣拱豬賣點被埋進25個控件的擁擠設定窗裡。

---

## 1. 一句總評與五維短評

> **總評**：單機對戰與 AI 吃墩引擎是 90 分水準的精品，但「線上 P2P 客端同步／觀戰者」藏著實戰必卡死的半成品漏洞，且「台灣拱豬」王牌賣點被埋進過於擁擠的設定彈窗裡。

| 評審維度 | 分數 | 一句短評 |
| --- | ---: | --- |
| 美學與視覺質感 | **84 / 100** | 無印極簡牌桌與純 SVG 幾何宮廷牌極為耐看，惟手機雙列頂欄與重複按鈕略損精緻度。 |
| 介面與流程合理性 | **62 / 100** | 單人選牌出牌與防偷窺遮罩流暢，但 P2P 客端手牌假陣列驗證會卡死、觀戰為空殼、重設無確認。 |
| KISS 與 80/20 極簡 | **68 / 100** | 首屏一秒開局克制，但「☰ 模式」硬塞 25+ 個控件（含 Solo 下無效的座位選單）與重複外觀設定。 |
| 傳播與分享動機 | **74 / 100** | 離線 QR 碼與規則／題庫短網址結構完整，但局末分享缺乏戰報摘要與同副牌挑戰機制。 |
| 差異化護城河 | **85 / 100** | 一站整合傷心小棧／Omnibus／台灣拱豬＋斷門 CRN AI＋SHA-256 傳牌承諾，同類免費網頁極罕見。 |

---

## 2. 七問直擊

### Q1. 賣點是什麼？誰在什麼情境下最受益？
- **核心賣點**：零廣告、免下載、離線可用的四合一吃墩撲克（歐美傷心小棧＋Omnibus＋**台灣拱豬**），內建 Lv.1–6 零作弊 AI、52 張記牌斷門矩陣與 10 題殘局。
- **最受益對象與情境**：台灣牌友（懷念拱豬「豬羊變壓器＋開局亮牌」卻找不到無課金廣告純淨版）、通勤想練吃墩與算牌技巧的單機玩家，以及聚會臨時起局的 2～4 人同機／跨機牌局。
- **現況問題（賣點藏太深）**：進入 `index.html` 首屏時，標題寫 `Hearts Classic`，左上角 `.table-meta-bar` 的 `#ruleTag` 只低調寫著 `Classic Hearts`（或英文介面下毫無拱豬線索），新玩家打開根本不知道「台灣拱豬（豬 -100／羊 +100／變壓器 ×2）」就在裡面，必須點進右欄 `#modeBtn` 才看得到 `#presetSegRow`。

### Q2. 功能有達到宣稱嗎？（功能核實）
- **單機、同機傳玩、AI、計分與題庫（已紮實落地）**：
  - `hearts-core.js` 對 Classic、Omnibus（`♦J = -10`）與台灣拱豬（`♠Q -100`、`♦J +100`、`♣10` 單吃 `+50`／併分 `×2`、紅心 `A~5` 共 `-200`、全紅反轉 `+200`、大滿貫、開局亮牌及首輪同花色防出限制）實作完整且嚴謹。
  - `hearts-ai.js` 的 `createVisibleState` 嚴格隔離暗牌，L4–L6 確有斷門約束 CRN 採樣與殘局 Minimax。
- **核實出的半成品、假控件與實戰漏洞（重大扣分項）**：
  1. **P2P 客端（非房主）實戰必卡死（`app.js` + `hearts-core.js`）**：`app.js` 收到 `seat_assign` 時，將自己以外三家的手牌填成 `new Array(13).fill(0)`（13 張 `♣A`）。但進入傳牌與出牌後，`tryCompleteCommittedPass()` 與 `applyPlayStep()` 會呼叫 `C.submitPass` 與 `C.playCard`，兩者都會嚴格檢查 `state.hands[seat].includes(card)` 與 `getLegalPlays(state, seat)`——客端看到任何對手傳牌或打出非 `♣A` 的牌時，直接噴出 `Pass card not in hand`／`Illegal play` 並拒收同步！（自動化 E2E `test-e2e-edge.mjs` 只驗到「收到 13 張手牌」就結束，沒實際打過一墩，因此漏掉這個致命缺陷。）
  2. **P2P 觀戰者模式形同虛設（`app.js` 第 1510 行）**：`if (msg.type === 'spectator_sync') { toast(t('modeSpectate')); return; }` 只有彈出提示，完全沒有把 `msg.state` 寫入本地 `state` 並重繪；同時 `p2p-net.js` 的 `filterForSpectator` 濾掉 `pass_reveal_private`，導致觀戰者就算拿到初始畫面也無法從傳牌階段推進到出牌階段。
  3. **P2P 下一局斷鏈（`app.js` 第 1679 行）**：`#newRoundBtn` 與 `#resultNextBtn` 只呼叫 `startNewRound({ nextRound: true })`，完全沒有處理 `p2p` 分支（既未由房主重跑 `launchHostEncryptedRound()`，也未廣播新局給客端，甚至 `if (!hands && !p2p ...)` 還會讓 `hands` 為 `null` 而退回未加密單機發牌）。
  4. **P2P `pass_reveal_private` 全房明文廣播**：在 `app.js` `maybeRevealMyPass()` 中用 `p2p.broadcast` 送出傳牌明文，使另外兩家非受牌方也能攔截到別人傳給別人的三張牌。
  5. **假控件／缺失控件**：
     - `#modeDialog` 裡的 `#seatConfigBox`（4 座位人機混搭）在預設 `mode === 'solo'` 下依然顯示且可切換，但 `seatIsHuman()` 在 `solo` 模式直接寫死只看 `seat === 0`，改了完全無效。
     - `hearts-core.js` 的 `normalizeRules` 與 `encodeRules` 支援目標分數 `targetScore`（50/100/150 或 500/1000/2000），但 `index.html` 的 `modeDialog` 根本沒有對應選單可調。
     - 結算畫面（`renderRoundResult`）在打滿目標分出現 `matchOverWinner` 時，主按鈕仍只有「下一局（`#resultNextBtn`）」，按下去繼續累加超過目標分，沒有「開新賽季／重設戰績」按鈕。

### Q3. 操作方式、任務流程與介面配置合理且最佳化了嗎？
- **做得好的地方**：手機上點牌先浮起預覽、再點同牌或按 `#actionBtn` 才出牌（防單手誤觸），合法性即時透過 `.illegal` 降飽和度提示，無教學遮罩直接可玩；4 輕分頁切換會保留選牌狀態。
- **繞遠路與介面衝突處**：
  1. **亮牌階段雙胞胎按鈕（`app.js` 第 1084 行）**：拱豬 `expose` 階段未選牌時，主按鈕 `#actionBtn` 文案變成「不亮牌（`skipExpose`）」，右側 `#skipExposeBtn` **也同時顯示「不亮牌（`skipExpose`）」**，兩顆相鄰按鈕長得幾乎一樣、功能完全重疊。
  2. **高風險操作無防誤觸／無 Undo**：`#newRoundBtn`（↺ 新局）與計分板旁 `#resetScoreBtn`（重設）點擊立即清盤或永久歸零累計戰績，**無確認也無法 Undo**，手機上極易誤觸。
  3. **手機底部動作列擠壓（`style.css` 第 852 行）**：`.hand-actions` 設為 `flex-wrap: nowrap` 且所有按鈕 `flex: 1 1 0`，在亮牌階段會同時塞入 5 顆按鈕（`No Expose / No Expose / Hint / By Suit / Clear`），390px 螢幕下每顆按鈕寬度被壓到約 68px，長字串語系極易擠爆或截斷。
  4. **鍵盤流缺席**：桌面版除了 `?` 開說明外，不支援方向鍵選牌、`Enter` 出牌、`Space` 提示或 `Z` 悔棋。

### Q4. KISS 了嗎？最簡了嗎？
- **主畫面 80/20 尚可，但設定彈窗嚴重超載**：
  - 主畫面只有牌桌＋出牌列＋右欄計分／記牌，80% 高頻動作都在首屏。
  - 但點擊「☰ 模式（`#modeDialog`）」瞬間爆出 **25 個以上表單控件**（3 模式鈕＋8 個座位人機與 AI 等級下拉＋輔助政策＋P2P 連線區＋3 流派預設＋10 個規則微調＋外觀設定），工程師選項全攤在第一層，一般玩家只想「把傷心小棧切換成台灣拱豬」卻得先捲過人機座位表。
  - **設定重複**：外觀設定（桌面布料 `#feltSelect`＋四色牌面 `#fourColorToggle`）同時塞在 `modeDialog` 和 `helpDialog` 兩邊。

### Q5. 有更好的做法嗎？（結構升級建議）
- **把「流派切換」升格為輕量直接切換，並將細節摺疊**：在牌桌頂部 `.table-meta-bar` 的 `#ruleTag` 做成可直接點擊切換或喚起精簡 3 選 1 流派（Classic／Omnibus／台灣拱豬），「☰ 模式」內把 10 個微調規則與 4 座位人機混搭收進 `<details>`「進階自訂規則」中（且 `solo` 模式隱藏 `#seatConfigBox`）。
- **修正 P2P 狀態模型**：對非房主客端與觀戰者，不應拿 `[0..0]` 假手牌去跑完整 `playCard` 本地手牌存在檢查；應把「他人隱藏牌狀態」改成允許驗證公開出牌／傳牌（或改用房間狀態同步＋房主驗證廣播，客端只對自己座位驗 `hands[mySeat]`，對手出牌改採公開已知規則＋牌數扣減），並在 `spectator_sync` 完整重建精簡牌桌狀態，由房主在每次階段切換／出牌後推送精簡公開快照給觀戰者。

---

## 3. 六大評審犀利點評

- 🎨 **美學與視覺總監**：純 SVG 牌面與四色布料配色非常有無印日用品的克制感，`♠Q` 紫、`♦J` 綠、`♣10` 琥珀的語意微徽章一秒看懂；但手機端 `.topbar` 兩行加上 4 顆底部 tab，吃掉了中央出牌區高度，且 `#actionBtn` 與 `#skipExposeBtn` 在亮牌時同時出現兩顆「不亮牌」非常礙眼。
- 🖐️ **互動／流程與介面合理性審查員**：雙擊出牌跟防偷窺遮罩很貼心，但 P2P 客端在對手出牌／傳牌時會被 `hearts-core` 的手牌存在檢查擋死、觀戰者根本只看到一條 toast，這是必須優先修掉的阻塞級缺陷；另外 `#resetScoreBtn` 沒有確認直接歸零不可逆，極度危險。
- ✂️ **80/20 減法極簡師**：`#modeDialog` 簡直是把整個後台設定表倒在用戶臉上！在 `Solo vs AI` 下還擺著 4 座位 8 個無效的 `<select>`，外觀設定又跟 `?` 說明彈窗雙胞胎，砍掉重複項、把 10 個規則開關摺進「進階規則」能立刻減重一半。
- 🚀 **病毒傳播與分享顧問**：QR 碼＋短網址規則參數做得很到位，但一般玩家打完一局精彩拱豬（例如單吃變壓器或豬羊變色），按結算「分享」卻只拿到一串冷冰冰的 `?rules=...` 或機器格式 `HEARTS-RECORD v1`，應該直接生成一句戰報摘要＋同副牌種子挑戰連結。
- 😈 **魔鬼代言人**：`AUDIT_REPORT.md` 寫著 E2E 雙視窗 P2P PASS，實際上看測試腳本只測到「發完 13 張牌」就收工，完全沒測「傳一張牌／出一張牌」和「下一局」；測試覆蓋假象比沒有測試更危險。
- 🎯 **領域／目標族群專家**：台灣拱豬做進免費離線 Web App 是絕殺亮點（連單吃 `♣10` +50 跟開局亮牌首輪禁出都做對了），但首屏完全看不出它支援拱豬；至少讓玩家在牌桌角落或開局 1 秒內發現「這裡可以打拱豬」。

> **⚡ 評審團觀點衝突處**：**減法極簡師**主張把 `#modeDialog` 砍到只剩模式＋三流派預設、其餘全收進 `?`；**領域專家**反對過度閹割，認為傷心小棧跟拱豬各地規則差異大（如 `♣10` 變壓器、首輪能否出分、目標 500/1000），建議**保留全選項但改用 `<details>` 預設摺疊**，既維持 80/20 乾淨度又不犧牲專業玩家彈性。

---

## 4. 🏆 Top 3 最該改的高槓桿升級建議

1. **修復 P2P 客端同步／觀戰者／下一局斷鏈（阻塞級必修）**
   - **位置**：`app.js`（`seat_assign`、`tryCompleteCommittedPass`、`applyPlayStep`、`spectator_sync`、`newRoundBtn`/`resultNextBtn`）與 `hearts-core.js`（`playCard`／`submitPass` 支援「隱藏對手牌庫模式」或由房主廣播公開牌桌狀態快照）。
   - **做法**：客端對非己方座位標記 `hiddenHands: true`（跳過 `hands[other].includes(card)` 檢查、改用張數扣減與公開斷門/跟花規則檢查）；`spectator_sync` 完整初始化並重繪 `state`；房主點擊「下一局」時若 `p2p` 啟用則呼叫 `launchHostEncryptedRound()` 並向全房廣播新局。
   - **爽度**：讓「多人零信任 P2P＋觀戰」從簡報規格變成真正能打完整場的殺手級功能。

2. **重構 `#modeDialog`（砍重複、隱無效、顯賣點）＋移除亮牌重複按鈕**
   - **位置**：`index.html`（`#modeDialog`、`#skipExposeBtn`、`#ruleTag`）與 `app.js`（`renderActionButtons`、`syncModeDialogFromPrefs`）。
   - **做法**：
     - `expose` 階段沒選牌時隱藏 `#skipExposeBtn`（或將 `#actionBtn` 改為 `disabled` 的「請選亮牌（0）」、僅保留單一 `#skipExposeBtn`「不亮牌」），消除兩顆「不亮牌」並存且手機列寬不爆炸。
     - `modeDialog` 僅在 `mode === 'local'` 顯示 `#seatConfigBox`，在 `mode === 'solo'` 隱藏；刪除 `modeDialog` 內重複的外觀設定（統一留在 `?`），將 10 個進階規則包進 `<details>`「自訂細部規則」，並補上 `targetScore`（50/100/150 或 500/1000/2000）選單。
     - 將牌桌左上 `#ruleTag` 改為可快速切換或提示 `Classic · Omnibus · 拱豬` 的精簡膠囊按鈕，讓台灣拱豬首屏可見。
   - **爽度**：設定彈窗視覺減壓 50%，首次進站就能秒切換傷心小棧與台灣拱豬。

3. **補上高風險按鈕確認（`#resetScoreBtn` / `#newRoundBtn`）＋賽季結束「開新賽事」引導**
   - **位置**：`app.js`（`bindEvents`、`renderRoundResult`）與 `index.html`（`#roundResult`）。
   - **做法**：`#resetScoreBtn` 與進行中的 `#newRoundBtn` 改為兩段式確認（「再點一次確認重設」或簡易 confirm）；當 `renderRoundResult` 偵測 `matchOver === true` 時，將主強調鈕切換為「開新賽事（歸零再開）」並將「繼續累計」退居次要按鈕；順手補充「局末戰報摘要＋同副牌種子」一鍵分享文案。
   - **爽度**：再也不怕手滑洗掉 8 局心血，打滿 100／1000 分有明確賽季閉環與炫耀分享動機。

---

## 5. 💎 最值得保留、千萬別改壞的原亮點

- **純 SVG 幾何牌面＋特殊牌角標（`poker-cards.js` / `.sp-pip`）**：放大版左上角點數、`PIG`/`GOAT`/`-10`/`×2` 微徽章與四色花色對比在手機 390px 雙排扇形下依然極度清晰，千萬別換成圖片或花俏插畫。
- **52 張記牌矩陣＋四家斷門標記（`#deckMatrix` / `#voidMatrix`）**：用低彩度色塊區分未出／手牌／已出，同時高亮豬羊變壓器與紅心，實用性與視覺平衡感極佳。
- **AI 嚴格零窺牌隔離（`createVisibleState`）與 10 題戰術殘局（`PUZZLES`）**：L1–L6 透過斷門約束 CRN 採樣與殘局精確搜尋分級校準，既有真實棋力又不偷看暗牌。
- **同機傳玩全螢幕防偷窺遮罩（`#passCurtain`）與「悔棋同意制」**：電腦隨時同意、真人須徵詢同意，完整還原實體牌桌禮儀與公平性。

---

## 6. 📋 給開發窗口的討論起手式（精準改版指令）

> 請針對 `hearts` 進行 v002 定向修繕，重點聚焦「讓 P2P 實戰與觀戰真正跑通」與「設定彈窗減法」：
> 1. **阻塞修復（必做）**：檢修 `app.js` 與 `hearts-core.js`——為 P2P 客端與觀戰者建立「隱藏對手暗牌（僅知張數與公開出牌）」的同步與驗證機制，解決目前 `seat_assign` 塞 `0` 假手牌導致對手傳牌／出牌在客端被判 `Illegal play` 卡死的問題；實作 `spectator_sync` 畫面重建與後續公開局面推送；讓 P2P 房主點擊 `#newRoundBtn` / `#resultNextBtn` 時改走 `launchHostEncryptedRound()` 並廣播新局；並擴充 `tools/test-e2e-edge.mjs` 實際在雙視窗 P2P 中完成至少一整輪傳牌＋出牌＋下一局。
> 2. **介面減法與賣點顯性化**：修復 `expose` 階段 `#actionBtn` 與 `#skipExposeBtn` 同時出現「不亮牌」的問題；`#modeDialog` 在 `solo` 模式隱藏 `#seatConfigBox`，移除與 `#helpDialog` 重複的外觀設定，把 10 個細部規則收進 `<details>` 摺疊並補回 `targetScore` 選單；將 `#ruleTag` 升級成能讓玩家在首屏一眼看見「傷心小棧／Omnibus／台灣拱豬」的輕切換入口。
> 3. **防誤觸與賽季閉環**：為 `#resetScoreBtn` 與進行中的 `#newRoundBtn` 加上防誤觸二段確認，並在 `renderRoundResult()` 達成 `matchOver` 時提供「開新賽事（重設總分）」主按鈕。
