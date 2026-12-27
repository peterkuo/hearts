# 拱豬／傷心小棧 (`hearts`) 專案交接

## 目標與使用情境
- 撲克牌類家族第八款作品，涵蓋歐美傷心小棧（Classic Hearts，預設）、Omnibus Hearts（♦J = -10）與台灣拱豬（Gong Zhu：豬 ♠Q -100、羊 ♦J +100、梅花 10 變壓器 ×2、紅心 A～5 共 -200、開局亮牌加倍 ×2）。
- 支援單人對電腦、同機傳玩（全螢幕防偷窺遮罩）、線上 P2P（4 碼房號＋QR＋最多 8 人唯讀觀戰），以及離線單檔 `offline.html`（`Ctrl+S`／`⌘S`）。

## 使用者已確認的偏好、專案例外及原因
- 遵循 `POKER-GAME-SPEC.md` 全部 10 項憲法核對清單，無任何省略項。
- 依 GitHub 建倉冷卻策略：本階段僅完成本機 Git 初始提交（`main` 分支，工作區乾淨），**暫勿執行 `gh repo create`**。

## 檔案分工、資料保存、版本與快取機制
- 共用四件套：`poker-cards.js`、`mental-poker.js`、`p2p-net.js`（前綴 `taione-hrt-`，排除於 `offline.html`）、`qr.js`。
- 核心與 AI：`hearts-core.js`、`hearts-ai.js`、`app.js`、`locales.js`（18 語系）。
- 網站與離線：`index.html`、`style.css`、`version.js`（`v002`）、`sw.js`、`site.js`、`download.js`、`versions.js`、`offline.html`、`manifest.webmanifest`、`history/index.json`（`[]`）。
- 瀏覽器本地保存鍵：`hearts:v1:state`（偏好＋單／多人分離累計戰績）、`hearts:v1:lang`（手動語系偏好），全數包覆安全 `try/catch`。

## 單檔離線版產生與驗收、授權和素材來源
- 以 `node tools/prepare-preview.mjs` 產生 `offline.html`，已排除 `site.js`、`download.js`、`versions.js`、`p2p-net.js`，並保留 R042 `moreAppsLink` 單一白名單外連（僅點擊開啟）。
- 全部程式、SVG 牌面與 PNG 圖示（`tools/gen-icons.mjs`）皆為原創自製，採用 MIT License（`LICENSE`，© 2026 TaiOne）。

## 本次更新的通用偏好與範本同步狀態
- 已完整比對並符合 `C:\projects\AGENTS.md`、`webapp-kit/AGENTS.md`、`design.md`、`publishing.md`、`languages.md`、`legal.md`、`POKER-GAME-SPEC.md`、`KNOWLEDGE-POKER.md`。
- 避坑項目全數通過：無 `location.reload`（含註解）、無裸寫 `localStorage` 註解、無 `src=`/`href=` 變數名、`app.js` 無 `data-text="browserUpdates"`、`directory-names.json` 避開與 `hearts` 同名（`en: "Hearts Classic"`, `fr: "Dame de Pique"`, `tr: "Kupa Kızı"`）、零 `-0`、無 BOM UTF-8。

## 共用 webApps.html 與 GitHub 公開 webApps 目錄各自的登記及驗收狀態
- **尚未登記**（冷卻期未建倉發布），待總控窗口補建倉推送後再統一同步 Local `webApps.html` 與 GitHub 公開 `webApps`。

## 本機預覽、測試、建置及發布指令
```powershell
Set-Location C:\projects\webApp\hearts
node tools/prepare-preview.mjs
node tools/preview.mjs
node --test tools/verify.mjs
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/calibrate-levels.mjs
node tools/test-mutation.mjs
node tools/test-crypto-p2p.mjs
node tools/test-e2e-edge.mjs
```

## GitHub 儲存庫、分支、Pages 來源、正式網址（冷卻後一鍵補發布）
- 預計目的地：`https://github.com/peterkuo/hearts`（公開，`main` 根目錄啟用 Pages），正式網址：`https://peterkuo.github.io/hearts/`。
- **冷卻解除後一鍵補發布指令**：
```powershell
Set-Location C:\projects\webApp\hearts
gh repo create peterkuo/hearts --public --source=. --remote=origin --description "Hearts Classic & Taiwan Gong Zhu — 4-player trick-taking card game with Lv.1-6 AI, card tracker, and zero-trust Mental Poker P2P" --homepage "https://peterkuo.github.io/hearts/"
node tools/publish.mjs
gh api -X POST repos/peterkuo/hearts/pages -f "source[branch]=main" -f "source[path]=/"
Set-Location C:\projects\webApp\webapp-kit
node tools/catalog.mjs --add hearts "Hearts Classic"
node tools/catalog.mjs --refresh
```

## 如何查核線上版本與本機待發布內容
- 尚未建倉推送，本機 `main` 分支已完成 `v001` 初始提交並包含全部驗收證據與 `offline.html`。

## 統計、搜尋驗證及索引狀態
- `site.js` 已配置 GoatCounter 正式站條件（`https://taione.goatcounter.com/count?p=/hearts/&t=hearts`），本機／離線不送請求；待上線後實測。

## 已測項目與結果、實機待測項目
- **v002 定向修繕（2026-12-26，依 `docs/REVIEW.md` Top 3 與關鍵 Bug）**：
  1. **P2P 客端同步／觀戰者／下一局斷鏈與傳牌隱私修復**：`hearts-core.js` 新增 `hiddenSeats` 隱藏對手手牌模式（客端／觀戰者以張數與公開出牌規則同步，不再因假手牌 `0` 觸發 `Illegal play` 卡死）；`p2p-net.js` 支援 `excludePeer` 避免房主重複回傳發牌者並對觀戰者嚴格過濾 `pass_received`/`seat_assign`；`app.js` 實作 `pass_received` 點對點私密傳牌揭露（不向非受牌方明文廣播）、`spectator_sync` 完整牌桌重建與即時推送、以及 P2P 房主下一局重跑 SRA 並同步全房。
  2. **介面減法與台灣拱豬顯性化**：`expose` 階段未選牌時隱藏 `#skipExposeBtn` 消除雙胞胎「不亮牌」按鈕；`#modeDialog` 在 `solo` 隱藏無效的 `#seatConfigBox` 與 `#assistPolicyRow`、移除重複外觀設定（統一留在 `?`）、將細部規則收進 `<details>` 並補回目標分數 `#rTargetScore` 選單；牌桌頂欄 `#ruleTag` 升級可點擊按鈕並新增 `#quickVariantBtn` 一鍵切換傷心小棧／台灣拱豬。
  3. **防誤觸確認與賽季閉環**：`#resetScoreBtn` 與進行中 `#newRoundBtn` 改為 3 秒二段確認；結算 `matchOver` 時主按鈕切為「開新賽事（歸零再開）」並將繼續累計退居次要鈕；局末分享加入戰報摘要文案；補齊 18 語系 11 個新鍵值並重建 `v002` `offline.html`。
  4. **自動化驗證全過**：`verify.mjs` 16/16 PASS、`test-crypto-p2p.mjs` PASS、`test-properties.mjs` PASS、`test-e2e-edge.mjs` PASS（含三視窗 Host+Guest+Spectator 完整 SRA 發牌→傳牌→出完第 1 墩→第 2 局同步、0px overflow、0 console/runtime errors）、`stability-lint` 0 error / 0 warn、`stability-smoke` 5/5 gates PASS。
- **七點式穩定性 QA 審查＋1,000 局無頭壓測（2026-12-26）**：
  - 最小局部 Diff 修復 `hearts-core.js`（整數／非 `NaN` 座位驗證、`submitExpose` 防重複提交、`cardsToExpose` 型別驗證、`lastWinnerSeat` 範圍鉗制、`loadPuzzleState` 補 `hiddenSeats` 序列化對稱、`applyAction` 終局前冪等 `reqId`／單調 `seq`／`controllerEpoch` 與 `sanitizeStateForPlayer`）、`hearts-ai.js`（`exactSearchValue` 空合法牌防呆）、`p2p-net.js`（`filterForSpectator` 不依賴全域載入順序的機密黑名單與 `undo_req`/`undo_resp` 隔離、`ws.onopen` 已關閉防心跳洩漏）、`app.js`（`pass_commit` 防重複提交、`tryCompleteCommittedPass` 先全驗再套用、主動離席清未揭露 commit 防死鎖、斷線重連 `reconnectToken` 座位回收與逾時結算通知、P2P 訊息 `roundId` 過濾、末張 `play` 先轉發再送 `proof_bundle`、`aiEpoch` 取消過期 AI 計時器、`cleanupP2P` 集中清理與 `leaveToAiBtn` 離房重建牌局）。
  - 新增 `tools/state-test.mjs`（介接 `webapp-kit/tools/shared-invariants.mjs`）：`PASS: [hearts] 1000 games, 0 errors`（涵蓋 10% 重複 `reqId` 冪等、10% 舊 `seq` 丟棄、5% 斷線重連 `controllerEpoch` 切換、每 5 步序列化往返與資訊隔離、52 張牌與整數計分守恆、每 100 局記憶體穩定、終局後冪等／亂序／過期 epoch、10 題殘局對稱性與觀戰封包過濾）。
  - 驗證全過：`node tools/offline.mjs` 重建成功、`node --test tools/verify.mjs` 16/16 PASS、`stability-lint` 0 error / 0 warn、`test-differential.mjs` 2000 局 PASS、`test-properties.mjs` 150 局 PASS、`test-crypto-p2p.mjs` PASS、`test-mutation.mjs` 12/12 KILLED、`test-e2e-edge.mjs` PASS（含三視窗 P2P/觀戰、0px overflow、0 errors）。
  - `[KNOWN_BUGS_CANDIDATE]` [跨模組過濾依賴載入順序] `filterForSpectator` 僅寫 `if (root.MentalPoker && !root.MentalPoker.sanitizeForSpectator(msg))` 會在獨立引用或載入順序變動時靜默跳過機密過濾 -> 過濾函式必內建不依賴外部全域物件的機密訊息型別黑名單（或直接 require/import），並由無頭壓測單獨匯入驗證。
- **v004 Wave 2 撲克家族對齊（2026-12-27）**：
  1. **`R163` 綠絨桌校準護眼主題**：於「？」外觀偏好新增 6 組校準色票＋自訂 `<input type="color">`（自動亮度對比 ≥ 7:1），持久化至 `hearts:v1:state`、18 語系完整；深色模式全面 token 化（52 張記牌矩陣、`key-pig`/`key-goat`/`key-trans`/`key-heart`、斷門標籤、得牌花色與狀態膠囊皆自動適配，牌桌撲克牌面維持獨立高對比白卡面）。
  2. **`P2P 連線` 入口收斂至 `☰ 模式`「連線大廳」**：單機首屏維持純淨無連線按鈕，`#p2pLobbyBox` 補上「連線大廳」標題並保留完整 SRA + Commit-Reveal 流程。
  3. **桌機可拖拉側欄 ＋ 語言下拉移入「？」（R100）**：`>= 960px` 新增 `#sideResizer`（`col-resize`、雙擊還原、記憶、夾限 `300px`～`min(50vw, 640px)`）與 `#paneSide` `container-type: inline-size` 縮放記牌器／計分板；`#language` 移入 `#helpDialog`，補上 R105 `@media screen { [hidden] }`、R115 `.room-input`、R154 `#appToast` 預設隱藏＋頂部安全區、R161 `t()` 空字串 fallback。
  4. **驗收全過**：`offline.mjs` 重建、`verify.mjs`（16/16）、`stability-lint`（0 error / 0 warn）、`stability-smoke`（8/8）、`differential` / `properties` / `crypto-p2p` / `state-test`（1000 games）、`test-e2e-edge.mjs`（errors=0）。
- **UI/Layout 規範對齊（2026-12-27，對齊 `POKER-GAME-SPEC.md` 5 項新規範）**：
  1. **桌機 >= 960px 左側 100% 全滿屏大牌桌**：`style.css` 以 CSS Grid＋`.workspace { display: contents }` 將 `.topbar` 收進右側欄（`308px–344px`）最上方（零重複 DOM id，不影響手機頂列）；左側牌桌從頂到底 100% 滿屏並以 `clamp()` 自適應放大手牌與中央四家出牌區（`1280×800` 下 0px 溢出且手牌可達 92px 寬）。
  2. **四家方位一致標示**：`locales.js` 補齊 18 語系 `south`/`west`/`north`/`east`/`you`/`seatYou`/`viewResult`；`app.js` `seatName()` 統一在單人／同機／P2P／觀戰下標示方位（如「南家（你）」/`South (You)` 對齊西／北／東），涵蓋牌桌座位、計分板、斷門追蹤、得牌表、對局紀錄、結算明細與分享戰報，並放大 `.seat-name` 寬度防截字。
  3. **Pointer-Events 隔離與座標 Hit-Test**：非互動的 `.trick-compass`、`.tc-slot`、`.pcard-svg`、`.seat-backs`、狀態徽章皆設 `pointer-events: none`；E2E 以 `document.elementFromPoint` 驗證手牌按鈕可精準命中。
  4. **消滅偽按鈕＋結算彈窗 × 關閉鍵**：評估面板右上角 `#evalStatusTag` 由 `<span>` 改實作為真正可點擊切換的 `<button>`（同步 `aria-pressed`、文字與 `#evalToggleBtn`，受限時正確 `disabled`）；`#roundResult` 新增低調 `#resultCloseBtn`（`×`）關閉鍵，關閉後 `#actionBtn` 切為可用「查看結算」且不因 `renderAll()` 彈回。
  5. **重建 `offline.html` 並擴充 `tools/test-e2e-edge.mjs`**：全數通過 `verify.mjs`、`stability-lint.mjs`、`test-e2e-edge.mjs`（0 error / 0 warn）。
- 詳見 [AUDIT_REPORT.md](../AUDIT_REPORT.md)：首版 6 道品質驗收與 v002 升級驗收皆 PASS。
- 待實機項目：線上 Pages 部署核對、`webApps` 目錄同步、iPhone／Android 實機安裝與跨網路 WebRTC 對戰測試。

## 已知限制與下一步
- 公開清單一行介紹建議草稿（供總控窗口確認）：
  - 繁中：「經典 4 人吃墩撲克，內建傷心小棧／Omnibus／台灣拱豬三流派、Lv.1–6 電腦、記牌斷門追蹤與零信任加密連線。」
  - 英文：「Classic 4-player Hearts, Omnibus, and Taiwan Gong Zhu with Lv.1–6 AI, void tracker, puzzles, and encrypted P2P.」
- **下一步**：冷卻後由總控窗口執行上方一鍵補發布指令，並將本作品經驗評估沉澱至 `KNOWLEDGE-POKER.md`。
