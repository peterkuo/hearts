# Hearts Classic (Hearts & Gong Zhu)

Play online: https://peterkuo.github.io/hearts/

A zero-dependency, offline-ready 4-player trick-taking card game featuring **Classic Hearts**, **Omnibus Hearts (♦J = -10)**, and **Taiwan Gong Zhu (豬 -100 / 羊 +100 / 變壓器 ×2 / 紅心 -200 / 亮牌加倍)** in one minimalist web app.

## Features

- **Flexible seats (1–4 humans + AI fill)**: Solo vs AI, Pass & Play (with full-screen anti-peek curtain), and zero-CDN Online P2P (4-char room code, QR code, up to 8 read-only spectators).
- **Rule variants synced end-to-end**: Classic Hearts (default: rotate passing L → R → Across → None, ♣2 lead, break hearts, first-trick safe, Shoot the Moon +26/-26), Omnibus Hearts (♦J = -10), and Taiwan Gong Zhu (Pig ♠Q -100, Goat ♦J +100, Transformer ♣10 ×2 or +50 alone, Hearts -200 with full-hearts +200 / grand slam reversal, optional Opening Expose ×2). Encoded into rule short-codes, share URLs, puzzles, and `HEARTS-RECORD v1`.
- **Zero-trust Mental Poker (SRA) + Pass Commit-Reveal**: 257-bit safe-prime commutative encryption deals 13 private cards per player; the passing phase adds synchronous FIPS 180-4 SHA-256 Commit-Reveal to prevent peeking before locking passes. Post-round proof verification included. AI seats in online rooms run transparently on the host device.
- **Strictly isolated AI (Lv.1–Lv.6) & Real-Time Evaluation (`◎ Eval`)**: AI never peeks at hidden cards—only uses own hand, played tricks, and deduced void suits. Combines smart passing, Shoot-the-Moon defense/offense, void-constrained CRN determinization, and exact endgame search.
- **4-tab mobile layout & Card Tracker**: Desktop single-page dual-pane (`1280×800`); mobile full-viewport table (`390×844`) with 4 lightweight bottom tabs (**Table / Tracker / Record / Eval**). Tracker highlights ♠Q, ♥, ♦J, ♣10, inferred void suits, and captured point cards per player.
- **10 Tactical Puzzles & `HEARTS-RECORD v1`**: Save, copy, download `.txt`, or paste a record to restore. Undo is always accepted vs AI, and uses accept/decline consent between humans.
- **Pure SVG cards & 4 felt themes**: Crisp large corner indices, 4-color suit option (colorblind-friendly), Pine / Linen / Navy / Dark themes, 18 languages, and standalone offline HTML (`Ctrl+S` / `⌘S`).
- **Free casual play only**: Virtual points only—no real money, deposits, or gambling.

## Add to Home Screen & Offline Use

- **iPhone / iPad (Safari)**: Tap **Share → Add to Home Screen → Add**.
- **Android (Chrome)**: Open the **⋮** menu and choose **Install** or **Add to Home screen**.
- **Offline HTML**: Use **? → Download offline HTML** (or `Ctrl+S` / `⌘S`) to save a single self-contained file. Online P2P requires the web version.

## Privacy & Analytics

- Local preferences and separate solo/multiplayer scoreboards stay in browser storage only.
- On the live GitHub Pages site only, anonymous page-view counts go to GoatCounter (`taione.goatcounter.com`) with no URL query strings, room codes, or card data. Offline files and local previews send no analytics.

## Author & License

Written under the pen name **TaiOne**, which sounds like Taiwan. Released under the [MIT License](LICENSE).

## Development & Verification

```sh
node tools/gen-icons.mjs
node tools/prepare-preview.mjs
node --test tools/verify.mjs
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/calibrate-levels.mjs
node tools/test-mutation.mjs
node tools/test-crypto-p2p.mjs
node tools/test-e2e-edge.mjs
```
