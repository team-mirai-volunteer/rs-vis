---
allowed-tools: Bash(npm run generate-sankey-svg:*), Bash(npm run generate-sankey-svg-2025:*), Bash(npm run generate-subcontracts:*), Bash(npm run generate-subcontracts-2025:*), Bash(npm run generate-mof-data:*), Bash(npm run generate-project-details:*), Bash(npm run score-quality:*), Bash(npm run score-quality-2025:*), Bash(npm run generate-sankey-svg-2026:*), Bash(npm run generate-subcontracts-2026:*), Bash(npm run score-quality-2026:*), Bash(npm run compress-data:*), Bash(ls:*), Bash(git:*)
description: RS SystemのCSVデータを更新してJSON生成・圧縮・Gitに反映する
---

## タスク

RS System（rssystem.go.jp）のデータを更新する手順を実行する。

### 前提確認

1. **ZIPファイルの確認**: `data/download/RS_{YEAR}/` に最新のCSV ZIPファイルが配置されているか確認する。
   - 必要なファイル（RSシステムの公開15ファイルのうち、パイプラインが使うもの）:
     - 基本情報: `1-1_..._組織情報.zip`、`1-2_..._事業概要等.zip`、`1-5_..._関連事業.zip`
     - 予算・執行: `2-1_..._サマリ.zip`、`2-2_..._予算種別・歳出予算項目.zip`
     - **効果発現経路: `3-1_..._目標・実績.zip`**（成果指標・目標値・実績値・達成率。AI評価の検証可能性軸で必須）
     - **点検・評価: `4-1_..._点検・評価.zip`**（外部有識者・レビュー推進チームの所見）
     - 支出先: `5-1_..._支出情報.zip`、`5-2_..._支出ブロックのつながり.zip`、`5-3_..._費目・使途.zip`
   - URL形式: `https://rssystem.go.jp/files/{YEAR}/rs/{ファイル名}.zip`（ダウンロードページはSPAのため直接URLで取得する）
   - 3-1・4-1・1-5 は長らく取得対象から漏れており、成果指標を読まないまま評価していた。必ず含めること。
   - ファイルがない場合は `https://rssystem.go.jp/download-csv/{YEAR}` からダウンロードするようユーザーに案内して終了する

### 実行手順

公開4ページが消費する JSON を再生成する。

2. **/sankey-svg 用**
   ```bash
   npm run generate-sankey-svg         # 2024年度
   npm run generate-sankey-svg-2025    # 2025年版シート
   npm run generate-sankey-svg-2026    # 2026年版シート
   ```

3. **/subcontracts 用**
   ```bash
   npm run generate-subcontracts       # 2024年度
   npm run generate-subcontracts-2025  # 2025年版シート
   npm run generate-subcontracts-2026  # 2026年版シート
   ```

4. **/mof-budget-overview 用**
   ```bash
   npm run generate-mof-data
   ```

5. **/api/project-details 用**
   ```bash
   npm run generate-project-details
   ```

   成果目標・実績（/api/project-indicators 用。`rs{YEAR}-project-indicators.json` を同時出力）
   ```bash
   python3 scripts/generate-project-outcomes.py --year 2026
   ```

6. **/quality 用**
   ```bash
   npm run score-quality               # 2024年度
   npm run score-quality-2025          # 2025年版シート
   npm run score-quality-2026          # 2026年版シート（AI採点は score-quality-ai-2026、要 OpenRouter キー）
   ```

   **新しい版のシートを足すとき**は、上の生成に加えて次も更新する（2026年版の取り込み 2026-12-09 で必要だったもの）:
   - `app/lib/rs-fiscal-year.ts` の `LATEST_SHEET_YEAR`・`RS_SHEET_YEARS`・`REQUEST_FISCAL_YEARS`、`types/rs-year.ts` の `SUPPORTED_YEARS`、`app/lib/api/quality-year.ts`
   - `generate-project-budget-history --year {版}`（要求額は前年度の行の翌年度要求額から引く）、`generate-mof-rs-kou-moku-linkage`・`generate-unified-budget-graph` の `--sheet`、`generate-budget-request-links --sheet`
   - `scripts/decompress-data.sh` と `compress-data` の対象、`contract-methods`・`others-counts`・`generate-vendors`
   - CSV の列構成の変化は `scripts/extract-rs-csv.py` の展開時に吸収する（2026年版: セル内改行、2-1 の合計列が会計ごとに重複、5-1 のブロック・支出先・契約が1行に統合）

7. **ファイルサイズ確認**: 生成された JSON の極端な小ささ（数百KB以下等）がないかユーザーに報告する。

8. **圧縮**: `npm run compress-data` で `.json` から `.gz` を再生成する（`scripts/compress-data.mjs`）。生 JSON が .gz より古いもの・Git 管理の未変更の生 JSON では上書きせず警告だけ出す。警告の内容を確かめ、意図した上書きなら `--force`。`--dry-run` で事前確認できる。

9. **差分確認**: `git diff --stat public/data/*.gz` で変更があるか確認する。変更がない場合はユーザーに報告して終了する。

10. **コミット確認**: ユーザーに「コミット・プッシュしますか？」と確認を取る。

11. **コミット・プッシュ**（ユーザーが OK した場合のみ）:
    ```bash
    git add public/data/*.gz
    git commit -m "chore: RS System データを更新"
    git push origin dev   # main への push は本番デプロイになるので dev に積む
    ```

## 注意事項

- `public/data/*.json`（展開後の本体）は `.gitignore` 対象、`.json.gz` のみコミットする
- コミット前に必ずユーザー確認を取ること
- Vercel へのデプロイは `git push` で自動トリガー
