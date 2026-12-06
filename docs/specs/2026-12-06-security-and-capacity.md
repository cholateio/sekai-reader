# 宣傳前的資安與容量檢查

2026-12-06，owner 準備上線宣傳，問「資安問題呢？目前防護都有做嗎」，並要求長期營運不會突然爆掉（API 額度不用擔心）。以下是檢查結果與 owner 的選擇（owner 回覆「全部都做」）。

## 檢查結果（實測）

- 網站是純靜態檔，沒有後端、資料庫、帳號。能更新網站的只有 repo 協作者（只有 owner，無 deploy key、無 webhook）與產線（Cloudflare API token 只存在 Actions secrets）。
- 程式不使用 `innerHTML`、`eval` 一類寫法；`h()` 以文字節點插入內容，劇本台詞與 AI 分鏡文字都不會被當成程式執行。
- 線上頁面只連本站與 Google Fonts（無頭 Chromium 開四種頁面量到的網域）；之後 owner 開了 Cloudflare Web Analytics（見決定表）。
- 產線：workflow 預設唯讀、金鑰逐步驟給、`uses:` 全部釘 SHA、rclone 比對 SHA256、Worker 沒有對外網址。gitleaks 掃 729 個提交無洩漏；GitHub 祕密掃描與推送攔截已開。
- 依賴：網站打包的套件 0 個漏洞；開發工具 `ws` 1 個 high，以 `npm audit fix` 修掉（jsdom 的子依賴）。
- 容量（官方免費額度對照）：Pages 約 4,500 個檔案（上限 20,000）、R2 530 MB（10 GB）、R2 讀取約 70 萬次／月（1,000 萬次）；舊部署保留 30 天，最近 100 個與正式版一定保留（不計入額度）。數字與查法在 `docs/DEVELOPMENT.md` 的「安全與容量」。

## 決定

| 項目 | 決定 | 理由強度／可逆性 |
|------|------|------------------|
| 安全標頭 | 建置時產生 Cloudflare Pages `_headers`（`scripts/security_headers.ts`，以 HTML 解析器 jsdom 找出內嵌程式碼，不用正規表示式）：CSP `default-src 'self'`，script 只允許本站與 `index.html` 內嵌程式碼的 SHA-256（深色模式的開頁腳本、字型樣式表的 `onload`），style 加 Google Fonts，font 只允許 fonts.gstatic.com，`frame-ancestors 'none'`、`object-src 'none'`、`form-action 'none'`；另加 `X-Frame-Options: DENY`、`Permissions-Policy`（關相機、麥克風、定位等）、`Cross-Origin-Opener-Policy: same-origin` | owner 選擇。價值是保險與防盜框，不是補破洞：網站沒有帳號或可竊取的資料。雜湊由建置算出，改內嵌腳本不會失效。可逆：拿掉 Vite 的 `headersFile` 外掛即可 |
| 部署 | `scripts/security_headers.ts` 與 `scripts/check_publishable.ts` 列入產線的 `SITE_PATHS`，只改 CSP 也會觸發重新部署；測試檢查 `vite.config.ts` 直接 import 的本地檔都在清單裡 | codex 審查指出（2026-12-06） |
| 驗證方式 | 本機以相同標頭服務 `dist/`，Chromium、Firefox 131、WebKit（iPhone Safari 的核心）各開目錄、主線、活動頁、閱讀頁：三者 CSP 違規 0，`h()` 以 `style.cssText` 設的動態樣式照常生效（CSSOM 不受 `style-src` 限制；對照組 `setAttribute('style')` 三者都被擋，證明偵測有效），Chromium 與 WebKit 的閱讀頁各畫出 30 個 Spine 畫布（無頭 Firefox 在此環境沒有 WebGL，有無標頭都退回靜態小人）；字型樣式表的 `onload`（`'unsafe-hashes'`）在 Chromium 與 WebKit 都執行；三者從其他網域以 iframe 嵌入都被擋下 | 實測（2026-12-06） |
| AI 文字長度 | 分鏡驗證加上限：`sfx` ≤ 8 字、`cast` ≤ 12 人且每個 ≤ 16 字（現有分鏡最大 7／10／14）。這兩欄是模型寫、公開顯示的文字 | 有依據（prompt 已要求 sfx ≤ 6）；超過時照舊重送一次再改用規則分鏡 |
| GitHub 設定 | 開 Dependabot 漏洞通知、私下回報漏洞；main 加 ruleset 禁止強制覆寫與刪除（產線的一般 push 不受影響）；Actions 強制釘 SHA | owner 選擇；都可在 repo Settings 關回 |
| 流量統計 | owner 問「如何知道網站有多少人光顧」，在 Pages 專案的「指標」啟用 Cloudflare Web Analytics（免費；Cloudflare 在部署時自動插入統計程式）。CSP 的 `script-src` 加 `https://static.cloudflareinsights.com`，`connect-src` 加 `https://cloudflareinsights.com`：官方 FAQ 說自動插入時資料送回本站 `/cdn-cgi/rum`，但在 pages.dev 實測是送到 `https://cloudflareinsights.com/cdn-cgi/rum`，第一次部署時被 CSP 擋下才補上。README 的隱私段同步改寫 | owner 選擇（2026-12-06）。可逆：Pages 專案關閉 Web Analytics，並從 `security_headers.ts` 拿掉這兩個網域 |
| 404 頁 | 維持不加（見收尾整理的決定）：不存在的路徑由 Pages 回首頁 | owner 選擇（2026-12-06） |

## 不做

- 不加長快取標頭（`/assets/*` immutable）：owner 選了只加安全標頭。
- 不做 SRI：Google Fonts 的 CSS 會依瀏覽器變動，無法固定雜湊。
