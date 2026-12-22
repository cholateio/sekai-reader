# 繁中劇本與橫幅改以 Moesekai 鏡像為主

2026-12-05，owner 同意（「同意，改成 pjsk.moe 為主、sekai.best 備援」）。

## 為什麼

- 網站停在 180 期。產線從 11/4 起每天重查，storage.sekai.best 的 `sekai-tc-assets` 始終如此：181–183 的劇本位置放的是日文，184 以後的劇本一律 404。目錄（GitHub 上的繁中 master DB）照常更新，落後的只有素材鏡像。
- 2023 年也發生過同樣的情形（sekai-viewer issue #446：繁中素材顯示日文或缺檔），當時是回報後約 10 天修好。
- Moesekai 的繁中鏡像 `storage.pjsk.moe/sekai-tw-assets/` 有在更新。查證時抽了 178 第 1、2 話，和本站已上架、取自 sekai.best 的文本逐句比對：72／72、126／126 完全相同，可以確定是同一份官方台服文本。181、187 的第 1 話也都在，而且是繁中，沒有任何假名。project-sekai-center.com 的劇情閱讀器也是先讀這個鏡像。

## 決定

| 項目 | 決定 | 理由強度／可逆性 |
|------|------|------------------|
| 劇本來源 | 先要 `storage.pjsk.moe/sekai-tw-assets/event_story/{bundle}/scenario/{sid}.json`，失敗（404、連線錯誤、日文、格式不符）才向 `storage.sekai.best/sekai-tc-assets/…/{sid}.asset` 要一次 | 有依據（實測比對）／可逆：改 `scenario_urls` 的順序即可 |
| 橫幅來源 | 同上順序：`storage.pjsk.moe/sekai-tw-assets/home/banner/{bundle}/{bundle}.webp`，再 sekai.best | 有依據（181 的橫幅實測取得）／可逆 |
| 背景、角色圖、小人 | 照舊只向 sekai.best 的 `sekai-jp-assets` 要（背景與角色圖 2026-12-23 起改由 Moesekai，見下節） | 日服素材沒有停止更新，不必動 |
| `m_Name` | Moesekai 的 `.json` 沒有 `m_Name`；抓到後由網址裡的話數編號補上，原本就有的不覆蓋 | 有依據：`parse.ts` 以 `m_Name` 為話數身分，`ScenarioId` 有時是錯的 |
| 兩邊都沒有可用的劇本 | 結果取最輕的一個：`jp` 優先於 `missing`，`missing` 優先於 `invalid`；兩邊都是連線錯誤才回報錯誤 | 隨意可改：`jp` 和 `missing` 會自動重查，錯誤會累計失敗次數 |
| 橫幅判定 `missing` | 兩邊都回 404 才記 `missing`（之後不再要）；只要有一邊是錯誤就不記狀態，下一輪再試 | 有依據：`missing` 是永久紀錄，不能因單邊故障寫下 |
| 混用 | 每一話只取自一個鏡像；同一期的各話可能來自不同鏡像（文本相同，已比對） | 隨意可改 |
| 請求額度 | 備援請求照樣計入 40 個額度、照樣間隔 5 秒；橫幅通道的上限從 4 個請求放寬為 8 個（每期最多兩個） | owner 同意 |

## 不做

- 不對 Moesekai 做任何列舉或掃描；名單照舊只取自已提交的目錄與產線狀態。
- 閱讀器執行時不連 Moesekai，頁面不得含 `pjsk.moe` 網址（測試與 `check:layout` 都會檢查）。

## 2026-12-23 補記：背景與角色圖改向 Moesekai 要

owner 同意（「照上面 1～4 步做」）。

- 為什麼：2026-12-19 起 sekai.best 的 Cloudflare 封鎖非瀏覽器請求，日服、台服素材桶都回 403「Sorry, you have been blocked」（sekai-archive 的 LESSONS 有紀錄）。189 在 12-21 結束後，第 2 話的新背景 `bg_s000518` 連三輪 403，整期停在 `assets: error`。
- 決定：背景改向 `storage.pjsk.moe/sekai-jp-assets/scenario/background/{bg}/{bg}.webp` 要，角色圖改向 `storage.pjsk.moe/sekai-jp-assets/bonds_honor/character/chr_sd_XX_01/chr_sd_XX_01.webp` 要（路徑取自 Moesekai 原始碼 `web/src/lib/assets.ts`，角色圖比 sekai.best 多一層同名資料夾）。都只有這一個來源；背景 404 照舊記 `.missing`。理由強度：有依據（實際 403 紀錄）／可逆：改 `background_url`、`sd_url`。
- 小人不動：118 組已全數抓完或記為缺，Moesekai 原始碼裡查不到 `area_sd` 的路徑。劇本與橫幅的 sekai.best 備援也不動（只在主要來源失敗時才要）。
- 標註：Moesekai 要求使用其 CDN 的作品標註來源。頁尾加上「部分劇本與素材取自 Moesekai。」；只寫名稱，因為頁面不得含 `pjsk.moe` 字樣。
