# 開發與維護

隔幾個月回來接手時看這份。網站和產線平常會自己運作，這裡只寫重新上手、例行維護和容易忘的事；設計理由在 `docs/specs/`。

## 重新上手

```bash
npm install
# assets/ 不進 git。本機沒有素材時，手動抓一話（只跑一次）：
python3 scripts/fetch_episode.py event_173_01
npm run build:episode event_173_01   # -> assets/public/（話數、背景縮圖、小人、manifest.json）
npm run dev                          # -> http://localhost:5173
```

本機不需要任何環境變數。

## 產線平常在做什麼

Cloudflare Worker `sekai-reader-cron`（`worker/`）每小時 :23 呼叫 GitHub 的 workflow_dispatch，啟動 `.github/workflows/pipeline.yml`。大部分時候這一輪沒有工作，更新完活動目錄就結束。有工作時依序：

1. 從 R2 私有 bucket 同步素材下來。
2. fetch 階段：最多抓一期活動或一段主線（優先序：強制 > 新活動 > 續抓 > 日文／未上架複查 > 補舊活動；沒有活動要抓時才輪到主線章節；`JAPANESE=on` 時日文劇本排在同一個佇列，順序是台服新活動 > 日服新活動 > 續抓 > 複查 > 補舊活動的日文 > 主線），再抓活動與主線段落橫幅（合計每小時最多 4 張；進行中的活動不等素材，每天試一次；`JAPANESE=on` 時剩下的名額抓日服橫幅）、Spine 小人（`CHIBIS=on` 時每小時最多 4 套），把抓到的小人發布進網站，必要時重建已發布的話數 JSON。
3. 同步回 R2。
4. direct 階段：向 Anthropic 收回已完成的分鏡批次、送出新的。
5. 把狀態、目錄、分鏡提交回 main；網站有變動時 `npm run build` 後 `wrangler pages deploy`。

程式碼推上 main 後，下一輪產線會發現網站原始碼的指紋變了，自動部署，最多等一小時。

## 例行維護

| 情況 | 怎麼做 |
|------|--------|
| GitHub 寄信說 fine-grained token「sekai-reader cron」快過期 | 建新 token（只給這個 repo 的 Actions 讀寫），在自己的終端機跑 `bash scripts/pipeline/setup-cron.sh`（要互動輸入，不能透過 Claude 的 `!` 跑） |
| 想馬上跑一輪，或活動卡在 `error`（例如連線失敗三次） | `gh workflow run pipeline.yml -f event=<活動編號>`：優先處理這期，`assets` 不是 `done` 就會重抓；舊活動也會一併授權產生分鏡 |
| 補舊活動的 AI 分鏡 | `gh workflow run pipeline.yml -f direct=<n>`：授權最新 n 期素材已齊的舊活動 |
| 手動觸發顯示 cancelled | GitHub 同一 concurrency group 只留一個等待中的 run，再觸發一次 |
| 小人通道停了（`chibiHalted`） | 連續三輪整體失敗會停；確認原因後在 `data/pipeline-state.json` 刪掉 `chibiHalted` 與 `chibiFails` 再提交 |
| 每小時的觸發沒有發生 | 失敗只看得到 Worker 的 log：Cloudflare 後台 Ctrl+K 搜 `sekai-reader-cron`，打開記錄分頁 |
| 費用 | Anthropic Console 的月上限是硬上限；`DIRECT_DAILY_USD` 是每日預留上限（預設 20）。碰到月上限時產線照常抓取與部署，只暫停送出分鏡，run 頁面會有警告（不寄失敗信）；上限重置或調高後，下一輪自動接著送 |
| 分鏡模型停用（API 回報找不到模型） | 改 `scripts/pipeline/director.ts` 的 `MODEL`，先用 `-f event=<n>` 跑一期確認分鏡品質 |
| 每小時收到失敗通知（工具版本過期、資料來源消失） | 要修就更新 workflow 裡釘選的版本；不想修就 `gh workflow disable pipeline.yml` 進入退休模式：網站繼續提供已上架的活動，不再上新、不再花費，`gh workflow enable` 可恢復 |

## 收到下架要求時

官方二創規範禁止在二次創作中使用遊戲的官方圖片資料，即使非營利也一樣；本站的背景、橫幅和小人都屬於這類，只是目前沒有人要求下架。收到權利人的要求時（先確認對方身分），照順序做：

1. **先停產線**：`gh workflow disable pipeline.yml`。不先停的話，下一輪產線會把網站重新部署回來；停掉後 Worker 的觸發會失敗，只留在 Worker 的 log 裡。
2. **撤網站**：刪除 Cloudflare Pages 專案 `sekai-reader`（後台 Ctrl+K 搜 `sekai-reader`，在設定頁刪除）。只換掉正式版不夠，每次部署都有自己的 `<hash>.sekai-reader.pages.dev` 網址，仍然讀得到。
   - 部署超過約 100 個時，後台無法刪除專案，要先刪部署：先跑 `npx wrangler login`，再用 Cloudflare 官方 known issues 頁面附的 delete-all-deployments 腳本，或逐個執行 `npx wrangler pages deployment delete <id> --project-name sekai-reader --force`，最後 `npx wrangler pages project delete sekai-reader`。
3. **停排程**：後台 Ctrl+K 搜 `sekai-reader-cron`，刪除 Worker。
4. **素材**：R2 bucket 是私有的，可以留著；要徹底清掉就刪除 bucket `sekai-reader-assets`。
5. **repo**：裡面沒有任何遊戲素材（分鏡只有行號），可以保留；在 README 開頭註明網站已停止提供。

## 指令

| 指令 | 用途 |
|------|------|
| `npm run dev` | 本機開發（Vite 的 public 目錄是 `assets/public/`）。manifest 列了小人時會播動態小人；只在開發伺服器上，網址 `#` 前加 `?upper=0.75&headroom=0.03` 可調小人取景 |
| `npm run build` | 型別檢查加正式建置到 `dist/`。每次建置先跑發布關卡 `scripts/check_publishable.ts`：`assets/public` 有預期外的路徑、或有還沒結束的活動話數，建置就失敗 |
| `npm test` | Vitest（jsdom）加 Python unittest。需要真實素材的測試（`tests/real/`）在沒有素材時自動略過 |
| `npm run check:layout` | 建置後用無頭 Chromium 以 390×844 檢查版面（寬度、格子數、破圖、不得出現 `sekai.best` 或 `pjsk.moe`），截圖在 `scratch/` |
| `npm run build:episode <sid>` | `.asset` → 話數 JSON、背景轉 WebP、重寫 manifest。日文版：`npx tsx scripts/build_episode.ts <sid> --lang jp`，讀 `assets/raw/jp/`、寫 `assets/public/episodes/jp/` |
| `npx tsx scripts/publish_chibis.ts` | 把 `assets/raw/chibi/` 的小人複製到 `assets/public/chibi/` 並重寫 manifest；不發任何請求 |
| `npm run pipeline -- <plan\|fetch\|direct\|mark-deployed>` | 本機跑產線的單一階段。`fetch` 在佇列（活動、主線、橫幅、小人）有到期的工作時會連素材鏡像站，`--event N` 只是讓該期優先、仍要符合抓取條件；`direct` 要 `ANTHROPIC_API_KEY` 且會花錢；`plan` 與 `mark-deployed` 不連外，只動本機的狀態檔 |
| `python3 scripts/fetch_episode.py --event <id>` | 抓一期活動的素材（最多 40 個請求、間隔 5 秒）。平常由產線執行，只有素材遺失時才手動跑 |

## 產線的環境變數

用 `bash scripts/pipeline/setup.sh` 一次設定（開記事本範本，再以 `gh secret set -f` 上傳）。

| 名稱 | 種類 | 用在 |
|------|------|------|
| `ANTHROPIC_API_KEY` | secret | 只有 direct 階段 |
| `CLOUDFLARE_API_TOKEN` | secret | 只有部署步驟（Cloudflare Pages 編輯） |
| `CLOUDFLARE_ACCOUNT_ID` | secret | 部署步驟與 R2 端點 |
| `R2_ACCESS_KEY_ID`、`R2_SECRET_ACCESS_KEY` | secret | 只有兩個 rclone 步驟（bucket 讀寫） |
| `R2_BUCKET` | variable | bucket 名稱，預設 `sekai-reader-assets` |
| `CHIBIS` | variable | `on` 才跑小人通道 |
| `BACKFILL` | variable | `on` 才補抓舊活動；2026-11-17 起為 `off`（舊活動都抓完了） |
| `JAPANESE` | variable | `on` 才更新日服目錄、抓日文劇本；沒設或其他值時產線行為和只有繁中時相同 |
| `DIRECT_DAILY_USD` | variable | 分鏡每日花費上限（美元），預設 `20` |

## 容易忘的事

- 只有已在台服結束的活動（目錄裡的 `closed`）才會被抓取和發布；官方二創規範禁止公開進行中活動的完整劇情。抓取腳本、排程和建置關卡三處都會擋。日文劇本用同樣三道關卡，但只看日服目錄（`data/jp-event-index.json`）的 `closed`，兩邊的結束時間互不解鎖（`docs/specs/2026-12-26-japanese-version-design.md`）。
- 主線劇情（目錄裡的 `mains`，id 是 9000＋章節 id）不受這條限制，官方規範允許公開主線；產線只在沒有已結束的新活動要抓時才抓主線，一次一個章節（`docs/specs/2026-12-06-unit-story-design.md`）。手動補抓：`gh workflow run pipeline.yml -f event=9005`。
- 不要手動上傳既有的 `dist/`，也不要開 Cloudflare Pages 的 Git 整合；部署只由產線在建置後立刻執行。`dist/` 含遊戲素材，絕不提交。
- 對素材鏡像站（storage.pjsk.moe、storage.sekai.best）的請求只能走 `scripts/fetch_episode.py`，一輪一期活動或一段主線，不要寫迴圈掃描（規則全文在 `AGENTS.md` 的 Constraints）。
- 劇本和活動橫幅先向 storage.pjsk.moe（Moesekai）要，失敗才向 storage.sekai.best 要；背景、角色圖、日文劇本和日服橫幅只向 storage.pjsk.moe 要；小人只向 storage.sekai.best 要。2026-12 起 sekai.best 的繁中素材停在 180 期，若哪天 pjsk.moe 也停了，症狀一樣是新活動一直卡在 `jp` 或 `missing`（見 `docs/specs/2026-12-05-tw-mirror-design.md`）。
- 分鏡只存行號，不能寫進任何台詞文字；驗證不過的分鏡會靜默改用規則分鏡（看主控台警告）。
- Spine 執行環境要求開發者持有 Spine Editor 授權（owner 於 2026-12 購買 Essential）。`src/art/spine/player.ts` 開頭的授權聲明是 `/*!` 註解，壓縮後仍會留在播放程式的 chunk 裡，不要刪。
- 話數的身分以 `.asset` 的 `m_Name` 為準，檔內的 `ScenarioId` 可能是錯的（event_173_01 寫成 event_172_01）。
- 產線用 `GITHUB_TOKEN` 推的提交不會觸發其他 workflow，所以不會連鎖啟動 kit-guard 或另一輪產線。
- Cloudflare Pages 免費方案：每站 20,000 個檔案、單檔 25 MiB。
- 安全標頭（CSP 等）不是手寫檔：`npm run build` 依最終的 `index.html` 算出內嵌程式碼的雜湊，寫成 `dist/_headers`（`scripts/security_headers.ts`）。網頁若要連新的外部網站（字型、圖片、API），先在那裡加白名單，否則瀏覽器會擋下，主控台出現 `Content-Security-Policy` 錯誤。
- main 有 ruleset 禁止強制覆寫（force push）與刪除；GitHub 端強制所有 `uses:` 釘 commit SHA，新增 action 時沒釘 SHA 會讓 workflow 直接失敗。

## 安全與容量

| 項目 | 現況（2026-12-06 實測） | 上限（免費方案） | 怎麼查 |
|------|------|------|------|
| Pages 檔案數 | 約 4,500 個，每期活動約 +25 | 20,000 | 線上 `manifest.json` 的各清單數量，加上 `storyboards/` |
| R2 容量 | 5,693 個物件、530 MB | 10 GB | `npx wrangler r2 bucket info sekai-reader-assets` |
| R2 讀取（Class B） | 有工作的輪次平均每天約 4 次，每次整包下載，約 70 萬次／月 | 1,000 萬次／月 | 同上；超過時每百萬次 US$0.36 |
| Pages 舊部署 | 只在網站有變動時部署 | 舊部署保留 30 天，最近 100 個與正式版一定保留；不影響額度，但超過約 100 個時要先刪部署才能刪專案（見上方撤站步驟） | `npx wrangler pages deployment list --project-name sekai-reader` |
| Worker | 每小時 1 次 | 每天 10 萬次請求 | — |
| GitHub Actions | 公開 repo | 不計分鐘 | — |

安全設定：Dependabot 漏洞通知、私下回報漏洞、祕密掃描與推送攔截都開著；workflow 預設唯讀權限，金鑰只交給需要的步驟。發現依賴有漏洞時 GitHub 會寄信。

## 文件地圖

| 檔案 | 內容 |
|------|------|
| `README.md` | 這是什麼、怎麼用、怎麼運作 |
| `AGENTS.md` | 目標、技術、檔案配置、限制與慣例（給人和 AI 代理） |
| `docs/specs/` | 各功能的需求規格與決策理由（權威來源） |
| `prompts/storyboard_director.md` | AI 分鏡導演的 prompt |
| `docs/DEVELOPMENT.md` | 這份文件 |
