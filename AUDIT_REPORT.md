# 拱豬／傷心小棧 (`hearts`) v001｜6 道品質驗收報告

- **驗收日期**：2026-12-25
- **交付版本**：`v001`
- **環境**：Windows 11 / Node.js v24.20.0 / Microsoft Edge Headless CDP

## 總覽

| 關卡 | 腳本 | 結果 | 關鍵數據 |
| --- | --- | --- | --- |
| 靜態與規範檢查 | `node --test tools/verify.mjs` | **PASS** | 16/16 通過（18 語系、中文優先序、重複 ID、禁字、離線單檔、歷史封存、GoatCounter 範圍、QR 呼叫、`preview.mjs` 放行清單、JS 語法） |
| Gate 1：差分測試 | `node tools/test-differential.mjs` | **PASS** | 2,000 隨機局（5 種規則配置）與獨立 Reference Model 100% 一致；全收／大滿貫／亮牌／單吃 ♣10／傳牌方向／10 題題庫守恆／`HEARTS-RECORD v1` roundtrip 全過 |
| Gate 2：不變量與視野隔離 | `node tools/test-properties.mjs` | **PASS** | 150 局 52 張唯一守恆、Undo/Redo 嚴格對稱、終局鎖定、零 `-0`、AI 置換不變性驗證零暗牌外洩 |
| Gate 3：L1–L6 分級校準 | `node tools/calibrate-levels.mjs` | **PASS** | Duplicate 四座位輪換嚴格單調遞增、0 非法跟花、L1–L6 P95 皆遠低於預算（最高 22.8ms） |
| Gate 4：定向突變測試 | `node tools/test-mutation.mjs` | **PASS** | **12/12 KILLED (100%)** |
| Gate 5：加密與 P2P 對抗 | `node tools/test-crypto-p2p.mjs` | **PASS** | 257-bit SRA 發牌驗牌通過、竄改拒絕、FIPS 180-4 SHA-256 傳牌 Commit-Reveal 驗證通過、觀戰零洩漏、重放防護通過 |
| Gate 6：實機瀏覽器 E2E | `node tools/test-e2e-edge.mjs` | **PASS** | 桌機 `1280×800` 0px 溢出雙欄；手機 `390×844` 0px 溢出、4 分頁保選牌；拱豬亮牌與記牌羊／變壓器高亮；QR `<svg>` 184×184；`#ioDialog` 還原；雙分頁 P2P SRA 通過；`offline.html` `file://` 可玩；0 Console Error |

## Gate 3：L1–L6 校準明細（歐美傷心小棧，失分越低越強，`adv > 0` 代表高階勝）

| 對決組合 | 高階平均失分 | 低階平均失分 | 優勢差值 (`adv`) | 非法出牌 | P95 思考時間 |
| --- | ---: | ---: | ---: | ---: | ---: |
| L2 vs L1 | 5.03 | 7.17 | **+2.14** | 0 | 0.0 ms |
| L3 vs L2 | 5.22 | 6.93 | **+1.71** | 0 | 0.0 ms |
| L4 vs L3 | 6.08 | 7.18 | **+1.10** | 0 | 2.6 ms |
| L5 vs L4 | 6.79 | 7.70 | **+0.92** | 0 | 9.8 ms |
| L6 vs L5 | 5.70 | 6.77 | **+1.06** | 0 | 22.8 ms |
| L6 vs L3 | 4.41 | 7.20 | **+2.78** | 0 | 24.4 ms |
| L6 vs L1 | 2.51 | 8.26 | **+5.75** | 0 | 17.4 ms |

## Gate 4：突變體擊殺清單

- `KILLED M01`: Reverse trick winner comparison (`<` instead of `>`)
- `KILLED M02`: Wrong Queen of Spades penalty (`12` instead of `13`)
- `KILLED M03`: Break Shoot the Moon threshold (`12` instead of `13`)
- `KILLED M04`: Break Omnibus ♦J bonus (`-9` instead of `-10`)
- `KILLED M05`: Break Gong Zhu Pig score (`-90` instead of `-100`)
- `KILLED M06`: Break Gong Zhu lone ♣10 bonus (`40` instead of `50`)
- `KILLED M07`: Disable ♣2 opening lead rule
- `KILLED M08`: Leak `hands` in `createVisibleState`
- `KILLED M09`: Break SHA-256 pass commit verification
- `KILLED M10`: Break Gong Zhu exposed multiplier (`3` instead of `4`)
- `KILLED M11`: Invert Gong Zhu full-hearts reversal (`-200` instead of `+200`)
- `KILLED M12`: Reverse left pass target direction (`seat+3` instead of `seat+1`)

## 憲法 10 項核對清單

1. [x] 靈活混搭補位（1～4 真人＋AI 補滿，Lv.1–Lv.6 可調）
2. [x] 悔棋鐵律（電腦隨時同意／真人同意制，統一「↶ 悔棋 │ ↷ 前進」，無「重做」）
3. [x] Mental Poker 257-bit SRA 可交換加密＋傳牌同步 SHA-256 Commit-Reveal＋局後驗牌
4. [x] 人類天花板吃墩 AI＋嚴禁偷窺暗牌＋通過 `calibrate-levels.mjs`
5. [x] 即時輔助評估（「◎ 評估」推薦出牌／傳牌 3 張／全收警戒／期望得分，禁用「讓子」）
6. [x] 變體規則選項化（Classic Hearts / Omnibus / Taiwan Gong Zhu 全鏈路短碼同步）
7. [x] 完整牌譜 `HEARTS-RECORD v1`（手動貼上還原）＋10 題經典殘局題庫
8. [x] 桌機 `1280×800` 單頁雙欄＋手機 `390×844` 滿版 4 輕分頁＋同機防偷窺全螢幕遮罩
9. [x] 純 SVG 現代極簡牌面（四色花色＋豬／羊／變壓器微徽章）＋記牌矩陣與斷門標記＋多局計分板
10. [x] 純休閒免費娛樂定性（零賭博、零外部 CDN）

## 未驗證／待實機項目

- 尚未執行 `gh repo create`（GitHub 建倉冷卻期），因此正式 GitHub Pages 線上版、`webApps` 公開目錄同步與手機實機掃碼待冷卻後補發布與實測。
- iPhone／Android 實機頂端安全區、Safari／Chrome 加入主畫面與真實跨裝置 WebRTC NAT 穿透待上線後補測。
