# Hearts Classic (`hearts`) 專案規範

- 使用繁體中文（台灣）撰寫開發與交接文件；網頁預設原文與公開 README 使用英文。
- 屬 `webapp-kit` 撲克牌類家族第八款作品，遵守：
  - `C:\projects\AGENTS.md`
  - `C:\projects\webApp\webapp-kit\AGENTS.md`
  - `C:\projects\webApp\webapp-kit\docs\POKER-GAME-SPEC.md`
  - `C:\projects\webApp\webapp-kit\docs\KNOWLEDGE-POKER.md`
- 獨立 Git 儲存庫，預設分支 `main`；目前處於 GitHub 建倉冷卻期，**暫勿執行 `gh repo create`**，待總控窗口冷卻後統一補發布並同步 `webApps`。
- 嚴守靜態檢查避坑：連註解也禁出現 `location.reload`（改 `location.replace(location.href)`）、註解禁裸寫 `localStorage`、變數避開 `src`/`href`、`app.js` 避開 `data-text="browserUpdates"`、`directory-names.json` 的 `en`/`fr`/`tr` 不與 `hearts` 同名、零和分數避開 `-0`、`offline.html` 排除 `p2p-net.js`。
- 測試與預覽指令：
  - `node tools/prepare-preview.mjs`
  - `node tools/preview.mjs`
  - `node --test tools/verify.mjs`
  - `node tools/test-differential.mjs`
  - `node tools/test-properties.mjs`
  - `node tools/calibrate-levels.mjs`
  - `node tools/test-mutation.mjs`
  - `node tools/test-crypto-p2p.mjs`
  - `node tools/test-e2e-edge.mjs`
