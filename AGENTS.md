# pulse-read 專案規則

此為獨立的 GitHub Pages Web App（機台脈搏與破字修復鏡 / PulseRead）。先讀共用庫 `../webapp-kit/AGENTS.md` 及其共用章節，再依序閱讀本專案 `README.md`、`docs/HANDOFF.md`、`docs/KNOWLEDGE.md`（必先讀完第一層與第二層，絕不擅改真人原話與憲法）、`docs/RIGHTS.md` 與 Git 工作區。使用繁體中文（台灣）。

## 交付重點

- **專案名稱與路徑**：資料夾、GitHub 儲存庫、Pages 路徑皆為 `pulse-read`（`https://peterkuo.github.io/pulse-read/`）。
- **版號與標記**：採用小寫 `v` 加至少三位十進位整數（首版 `v001 · Beta`）。`version.js` 維持嚴格 `const RELEASE = 'v001';`，`Beta` 僅呈現在介面與公開清單標籤。
- **隱私與離線**：100% 本機純前端光學運算，零上傳、無外部 API、無 CDN、不錄影不寫入相簿。支援 `Ctrl+S` / `⌘S` 與「？」下載單檔 `offline.html`（固定版本、不含統計）。
- **雙模式規格**：
  - **修破字（0.2 秒）**：120×60px ROI、1D 投影互相關平移對齊（ZNCC）＋8～12 幀 Temporal Max（亮字 LED）／Min（暗字 LCD），不做易猜錯之 OCR。
  - **抓閃燈（4 秒）**：`requestVideoFrameCallback`（fallback `rAF`）＋32×32px 雙環背景參考環扣環境光頻閃，輸出亮滅方波、頻率、佔空比與連閃碼。
- **R042 / R053 / R037**：頂列版號與 `by TaiOne` 為純文字不可點；「？」底部含另開分頁之公開清單連結（`offline.html` 保留）；診斷卡分享按鈕置於主頁結果區（R053 成果分享型），工具連結分享置於「？」內；SW 支援 `from=webApps` 與瀏覽器／主畫面雙快取隔離。

## 常用指令

```sh
node tools/prepare-preview.mjs
node --test tools/verify.mjs
node tools/preview.mjs
node tools/publish.mjs
```
