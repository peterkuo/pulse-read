# pulse-read 專案交接

## 目標與使用情境
- 專案名稱／資料夾／GitHub 儲存庫／Pages 路徑：`pulse-read`（`https://peterkuo.github.io/pulse-read/`）
- 在地顯示名稱：繁中「機台脈搏與破字修復鏡」、英文 `PulseRead`
- 核心賣點：純前端光學儀器（零上傳、零 OCR 猜測、不錄影不進相簿），單頁雙模式——0.2 秒多幀疊加修補 PWM 閃爍拍不到的七段螢幕破字；4 秒鎖定機台故障燈畫出亮滅方波時序，輸出 30–80KB PNG 診斷卡分享 LINE。

## 使用者已確認的偏好、專案例外及原因
- 2026-12-25 批次授權：依相機類 Web App 30 人腦暴定案，一次完成規格設計、實作、低 Token 自動化驗收、打包 `offline.html`、本機 Git 提交、建立並推送 GitHub 公開儲存庫、啟用 GitHub Pages、登記本機與公開 `webApps` 清單（`v001 · Beta`）並完成收尾。
- 介面版號標記：`v001 · Beta`（`version.js` 維持嚴格 `const RELEASE = 'v001';`）。
- R053 分享配置：本 App 屬成果診斷卡分享型，診斷卡分享／下載／複製摘要置於主頁結果區；工具網址分享置於「？」內。
- 18 語系（Beta 階段）：`en`、`zh-TW`、`zh-CN` 完整翻譯，其餘 15 語系已含通用範本翻譯與在地標題，進階技術說明暫以英文乾淨 fallback。

## 檔案分工、資料保存、版本與快取機制
- 核心檔案：`index.html`、`style.css`、`dsp.js`（純確定性光學 DSP）、`simulator.js`（互動模擬器 Demo）、`app.js`、`locales.js`、`version.js`、`sw.js`、`site.js`、`download.js`、`versions.js`、`manifest.webmanifest`、`offline.html`。
- 資料保存：僅 `localStorage` 保存 `pulse-read.language` 與 `pulse-read.prefs`（`schemaVersion: 1`，含 `try/catch`）；影像、波形、備註與 PNG 全留記憶體，不落地伺服器、不寫入相簿。
- 快取隔離：`sw.js` 區分 `browser`（含 `from=webApps`）與 `manual`（主畫面安裝版）雙快取。

## 單檔離線版產生與驗收、授權和素材來源
- `node tools/offline.mjs` 產生 `offline.html`（內聯 CSS/JS/LICENSE，移除統計與 SW）。
- 底部保留 R042 `https://peterkuo.github.io/webApps/` 使用者主動點擊另開分頁連結；`tools/verify.mjs` 僅放行此單一連結，其餘 `href/src` 與網路請求全禁。
- MIT License（2026 TaiOne），圖示由 `tools/icons.mjs` 原創生成，詳見 `docs/RIGHTS.md`。

## 本次更新的通用偏好與範本同步狀態
- 已依 2026-12-25 最新版 `webapp-kit` 規範（`AGENTS.md`、`design.md`、`languages.md`、`legal.md`、`publishing.md`）完整建置。

## 共用 webApps.html 與 GitHub 公開 webApps 目錄各自的登記及驗收狀態
- **本機 Local 清單**：已執行 `node tools/catalog.mjs --add pulse-read "機台脈搏與破字修復鏡"` 寫入 `webapp-kit/catalog.local`；執行 `--refresh` 時本機 `4417` 服務未啟動（`fetch failed`），啟動 `catalog.mjs` 後即會顯示。
- **GitHub 公開目錄 `webApps`**：已於 **`v146`**（清單提交 `1672c22`、發布提交 `cd30f5663808b78ef87a8cedc288457f8fbca4a8`）收錄為第 82 款工具（`app81` / `measures` 分類 / `data-version-file data-beta` / 18 語系名稱與簡介 / 雙語介紹頁 `about/pulse-read/`、`about/zh-tw/pulse-read/` 與 SVG 卡片），`webApps` 36/36 驗證全數通過。
- **`sitemap-sync`**：因本機對外連線 `github.io:443` 逾時回傳 `pending / preflight-failed`（同批次 `parcel-board` 等專案一致），待網路恢復可於 `webApps` 重跑 `node tools/publish.mjs` 補完。

## 本機預覽、測試、建置及發布指令
```sh
node tools/prepare-preview.mjs
node --test tools/verify.mjs
node tools/preview.mjs
node tools/publish.mjs
```

## GitHub 儲存庫、分支、Pages 來源、正式網址
- 儲存庫：`https://github.com/peterkuo/pulse-read`（public, branch `main`, Pages root `/`）
- 正式網址：`https://peterkuo.github.io/pulse-read/`

## 如何查核線上版本與本機待發布內容
- `git rev-parse HEAD` 與 `git ls-remote origin refs/heads/main`
- `https://peterkuo.github.io/pulse-read/version.js`

## 統計、搜尋驗證及索引狀態
- GoatCounter 固定端點：`https://taione.goatcounter.com/count?p=/pulse-read/&t=pulse-read`（僅正式站連線啟用，`offline.html` 與本機預覽排除）。
- Google Search Console：未設定（獨立保留待確認）。

## 已測項目與結果、實機待測項目
- **靜態與 DSP 單元測試**（`node --test tools/verify.mjs`）：16/16 PASS（含 18 語系、離線單檔、無重複 ID、零孤兒控件、`preview.mjs` 放行、SW 雙快取含 `from=webApps`、GoatCounter 隱私隔離、1D 投影 ZNCC＋Temporal Max、雙環背景減法抓 3 連閃碼、均勻閃光抑制、恆亮／恆滅分類）。
- **無頭 Edge 端到端驗收**（桌面 `1280×800`、手機 `390×844`、Arabic RTL、`file://offline.html`）：0 `console.error`、0 `pageerror`、0 HTTP ≥ 400、0 水平溢位；修破字卡 `49 KB · PNG`（10 幀 / `±3px` 對齊 / `+232%` 補回，視覺確認 `-18.4` 清晰完整）、3 通道閃燈卡 `65 KB · PNG`（CH1 連閃 3 下 `1.95 Hz`、CH2 規律閃爍 `2.50 Hz`、CH3 恆亮 `100%`）。
- **正式站部署查證**：`peterkuo/pulse-read` `main` 提交 `5c35197a5519355fb15c47a213b9dd4b0eaa6f16`；GitHub Pages Build API 回報 `status: "built"`（`2026-12-25T07:03:03Z`）、Deployment `8838581028` 回報 `state: "success"`（`2026-12-25T07:03:07Z`）、`https_enforced: true`。註：本機對 `peterkuo.github.io:443` 連線逾時（`curl` exit 28 / Node `UND_ERR_CONNECT_TIMEOUT`），待外部網路或實機直接開啟正式網址複核。
- **GitHub Actions CI**：因目前 `gh` OAuth token 未含 `workflow` scope，首版未推送 `.github/workflows/verify.yml`；待授權 `gh auth refresh -s workflow` 後可補上。
- **待實機驗證**：iPhone Safari / Android Chrome 實拍冰櫃七段 LED、控制箱故障燈、`requestVideoFrameCallback` 實際取樣率、加入主畫面手動更新與 `Ctrl+S` / `⌘S` 實機另存。

## 已知限制與下一步
- iOS Safari WebRTC 無可靠手電筒與手動曝光鎖，僅以雙環背景減法抗環境頻閃。
- > 8 Hz 高速閃燈接近一般 30fps 鏡頭 Nyquist 極限，介面與圖卡會自動加註提醒。
- 轉正（移除 Beta）前可補齊剩餘 15 語系完整技術翻譯。
