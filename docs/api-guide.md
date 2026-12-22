# API Guide

公開データを取得する主な HTTP API と、MCP で使えるツールの仕様。サイト内の画面専用 API は一部のみ掲載する。

### 事業検索・集計の対象と年度

行政事業レビューシートに掲載された事業を対象とする。基礎年金給付（事業2826）も含む。掲載事業の合計は国の予算総額とは異なる。金額と記載状態はサイトの取得時点に基づく。公開元が同じ年版のZIPを更新することがあるので、再集計時は `/api/stats?by=fiscal_year` の `meta.sources` にある取得日時と SHA-256 を確認する。[集計範囲と年版の対応](rs-data-scope.md)

画面の初期表示と同じ2025年度実績を取得するには、事業検索・府省別集計・分野別集計で `year=2026` を指定する。MCP では `"year": "2026"` を渡す。既存の利用者との互換性のため、これらの検索・集計で年度を省略した場合は2024年版（2023年度実績）を返す。年度別推移の `by=fiscal_year` は予算年度ごとに参照する年版を選ぶ。

事業検索の `/api/search/projects` に `format=ids` を付けると、照合用に全件の事業IDを `pids` として返す。表示順、ページサイズ、オフセットの指定は適用しない。評価一覧では `scope=details&only=details&format=ids` により、事業名に一致せず目的・概要・現状の課題のどれかに一致した事業を通常の結果に加える。初期設定では説明文を検索しない。

---

## 事業・支出先からお金の流れを調べる

| 調べること | 取得例 |
|---|---|
| 事業名と事業ID | `GET /api/search/projects?q=花粉&year=2026` |
| 事業概要 | `GET /api/project-details/20868?year=2026` |
| 事業の支出先と再委託 | `GET /api/subcontracts/20868?year=2026` |
| 支出先の検索と詳細 | `GET /api/search/recipients?q=協議会&year=2025` で得た `key` を URL エンコードし、`GET /api/recipients/{key}?year=2025` に渡す |
| 契約概要や役割の検索 | `GET /api/search/spending?q=調査研究&year=2025` |
| 条件に合う事業ID | [POST /api/sankey/matches](#post-apisankeymatches) |

条件に合う件数・金額・上位の事業は MCP の `run_sankey_query` で取得できる。財務省の予算全体図には次の API を使う。

## GET /api/budget-request-links/{pid}

`/api/budget-request-links/5516` では、次の3つの金額を区別する。単位は円。MCP の `get_budget_request` も同じ年度と金額を返す。

| フィールド | 年度と範囲 | 5516の値（2026年12月22日版） |
|---|---|---:|
| `projectRequest.amountYen` | 2026年版 RS 2-1 の2026年度行、2027年度の事業全体の翌年度要求額（合計） | 297,977,000 |
| `items[].rsNextRequestYen` | 照合元 RS 2-2 の `rsNextRequestFY` 年度分。この事業の「地方創生支援委託費」の記載分 | 295,194,000 |
| `items[].requestYen` | 明細表の `requestedFY` 年度分。複数事業が共有し得る同じ目全体の通常要求額 | 261,865,000 |

`projectRequest` の `requestedFY` が要求年度、`sheetYear` が参照した年版、`fiscalYear` が前年度の行。出典は `sourceUrl`、`sourceSha256`、`retrievedAt`。記載状態 `status` は `reported`（0円を含む金額あり）、`blank`（要求欄が空欄）、`no-row`（前年度行なし）、`unverified`（事業IDや出典を確認できない）。後ろの3つは `amountYen: null`。要求の有無を空欄から判断しない。

最上位の `sheetYear` は科目照合に使った2-2の年版で、`rsNextRequestFY = sheetYear + 1`。旧対応表では明細の `requestedFY` と異なることがある。`rsBudgetYen` と `rsNextRequestYen` は科目の記載分。未記載は `null`。目名だけで照合した `matchedBy=moku-unique` は候補として扱い、原資料の `url` と `page` で確認する。

`coverage` は科目の照合状況。対応あり `linked`、候補なし `no-match`、府省の明細未取得 `not-crawled`、照合に使える当初予算の目なし `no-line-items`、対応表なし `unavailable` のいずれでも、事業額は2-1から独立して返す。目全体の金額を事業額に加算・代用しない。

`items[].rows` は数値を読めた通常要求の行数。同じ目で要求額を読めない行数は `missingRequestRows`、前年度額を読めない行数は `missingPreviousRows`。各年の金額は記載分を集計する。どちらかの行数が正なら前年比の算出を避ける。

## GET /api/budget-requests

2027年度の概算要求を探す。`q` でキーワード、`ministry` で府省を指定する。`records` は省略時に掲載順。`sort=request` では検索結果全体を要求額の大きい順に並べ、同額は掲載順を保ち、金額未定の事項要求は末尾に置く。並べ替えてから `page`（1始まり）と `limit`（既定50、最大100）を適用する。`/api/budget-requests?fy=2027&q=教育&sort=request&limit=10` は MCP の `search_budget_requests` と同じ要求額順の上位10件を返す。

空欄の見出しと直下行は `headings` に分けて掲載順で返す。`pagination.matchingRecords` は金額行と事項要求の件数。見出しの件数は `matchingHeadings` で確認する。小計・総計や資料間の重複を含むため合算しない。原資料のURLとページは `provenance` にある。

## GET /api/sankey/mof-overview

財務省の当初予算に基づき、予算全体図または会計間の繰入のサンキー図を返す。

| パラメータ | 省略時 | 説明 |
|-----------|--------|------|
| `year` | 収録済みの最新年度 | 西暦の会計年度。選択可能な年度は `metadata.availableYears` に新しい順で入る |
| `view` | 予算全体図 | `transfer` を指定すると特別会計の財源内訳を返す |

たとえば `/api/sankey/mof-overview?year=2023&view=transfer` で2023年度の繰入を取得できる。
年度別の [予算全体データ](data-pipeline-guide.md#2-7-mof-budget-overview財務省予算全体ビュー) をサーバープロセス内でキャッシュする。

---

## GET /api/quality-scores

事業別品質スコアを返す。年度の指定方法に注意する。

| パラメータ | 型 | デフォルト | 説明 |
|-----------|-----|----------|------|
| `sheetYear` | string | 省略 | 実績を収録したシート年版（2024、2025、2026）。2025年度実績は `sheetYear=2026`。指定時は `year` より優先する |
| `year` | string | `"2024"` | 2024、2025はシート年版。r2026、r2027は要求年度。従来の `year=2026` も2026年度要求を指す |
| `pids` | string | 省略 | 事業IDをカンマ区切りで最大300件指定すると軽量版を返す |

全件取得は `items` と `summary`、複数事業の軽量版は `items` と `metadata` を返す。`/api/quality-scores/{pid}` は `score` に軽量版を返し、`full=1` で全項目を取得できる。

- 個別と `pids` 指定時は `policy=1` を付けると同じ年版の評価一覧の総合点 `overallScore` と5軸、推奨判断 `recommendation` も返す。例は `/api/quality-scores?sheetYear=2026&pids=11,20105&policy=1`。`totalScore` は報告書の品質指標。全事業の評価一覧には `/api/policy-summary?sheetYear=2026` の `items[pid].o` を使う。
- 実績では `budgetAmountStatus` と `execAmountStatus` がそれぞれ予算現額・執行額の記載状況を表す。`reported` は金額の記載あり、`blank` は合計欄が空欄、`no-row` は対象年度の行なし、`unverified` は未確認。金額下限や上限の判定には `reported` の値だけを使う。
- 要求年度の `requestAmountStatus` は事業別APIと共通の `reported`、`blank`、`no-row`、`unverified`。要求額が未記載なら `requestAmountMissing` は `true`。例として `?year=r2027&pids=11,773` の `budgetAmount` は両事業とも0だが、未記載は11だけで、773は明記された0円。要求年度の `execAmount` は `null`。
- `spendTotal` は再委託を含む支出先合計、`spendNetTotal` は担当組織から直接受け取った支出先の合計。両者を足すと重複する。それぞれ `spendTotalStatus`、`spendNetTotalStatus` が `reported` の場合だけ金額を集計する。合計額の記載がなければ `blank`、直接支出の経路を確認できなければ `no-route`、照合状況が不明なら `unverified` となる。要求年度の支出先は参照元の実績を使う。
- `spendingCheck` があれば、執行額と直接支出額の比較を保留する。`no-direct-route` は直接の経路を確認できない場合、`no-direct-amount` は直接支出額が未記載の場合、`matches-next-level` は直接支出額との乖離が大きく、その直下の合計が執行額に一致した場合。直下の金額による補完は行わない。
- `?sheetYear=2026&pids=11,20105,20361,21269` で、予算が空欄でも執行額のある事例と、上記の3種類の確認対象を取得できる。採点用に0を補った値と原票の0円は記載状況で区別する。圧縮データを直接読む場合は、同じ年版の `project-quality-scores-{年版}.json.gz` と `rs{年版}-quality-amount-status.json.gz` を組み合わせる。
- 全項目では、評価時と年度比較で金額が異なるときに `amountRevision` を含む。`fiscalYear` が実績年度。`original` と `comparison` にはそれぞれシート年版 `sheetYear`、予算現額 `budget`、執行額 `execution` が入る。金額は円単位で、未記載は `null`。執行率を求めるときは同じ版の値を使う。
- 費用対内容の所見と原票の金額に食い違いがある場合、全項目では `amountFindingWithheld` が `true` になり、`policyFindings.proportionality` には表示を保留した旨が入る。素点は変わらない。要求年度では採点元の実績に対して所見を確認する。

---

## GET /api/project-map

バブル図に使う事業別の座標や金額、評価を返す。`year` はシート年版。例えば `?year=2026` の `points` は2025年度実績に対応し、`budget` は予算現額、`exec` は執行額。金額を確認できない項目は `null`、明記された0円は `0`。座標が未生成の年版ではHTTP 404と `MAP_NOT_GENERATED` を返す。

---

## GET /api/vendors

契約または国からの直接交付がある事業者を法人番号等でまとめて返す。指定なしの一覧は契約額か補助金・交付金の直接交付額のどちらかが1,000万円以上。両者は合算しない。 `?kind=npo` は法人番号・名称と対象の全年度を照合できたNPO法人を下限なしで返す。

- `totalVendors` は下限適用前の事業者数、`minContract` と `minGrant` は各列の下限額（円）。 `rows` の合計配列 `t` は [VENDOR_YEAR_FIELDS](../app/lib/vendors.ts) の順で、従来の末尾に直接交付額・直接交付の明細数・契約先府省数を追加した。 `grantMinistry` は直接交付額の最も大きい府省。
- `?key=7021005012294` で事業者の詳細を確認できる。 `total` と `years[]` の `directGrantAmount` は国から直接の補助金等・運営費交付金。 `directGrantCount` が0なら該当明細なし。 `nonContractAmount` や `amount` は経由分やその他も含み、直接交付額も計上済み。 `ministries` は主な契約元、`grantMinistries` は主な直接交付元。
- `?q=南海放送&funding=grantOnly` は金額の下限を適用せず、名前・法人番号と支出の種類に一致する先頭50件を返す。 `funding` は検索時に `all`、`contract`、`grant`、`grantOnly`、`both` から指定する。[集計範囲と照合方法](./npo-spending.md)も参照。
- `?list=1` は事業者一覧の[明細からの再集計](../app/lib/vendor-results.ts)。`fiscalYear` は実績の年度または `all`。画面では省略時に最新実績を選んでAPIに渡す。API単体では年度省略時の従来の全期間集計を維持する（旧NPO年度別リンクを除く）。`kind` は `company`・`public`・`npo`・`other`・`unknown`。支出経路は `route=direct|onward|unknown`、明細区分は `payment=contract|grant|other|unspecified`。条件を省くと全経路・全区分を対象にする。旧 `kind=npo&route=...` で全年度を選ぶ場合は `fiscalYear=all` を明示する。
- `list=1` では `q` が事業者名・法人番号、`project` が事業名・事業ID、`ministry` は明細に記載された府省。金額の下限は `search=all` または法人種別・経路・明細区分・府省・事業指定で外す。`funding` は契約・直接交付の有無で事業者を絞る。`payment` 指定時と経由・経路未確認では無効。`signal`、`sort`、`order` を併用できる。[各条件と有効な並び順](../app/lib/vendor-filter.ts)を参照。
- 旧年度別リンクの `q` は事業者名と事業名の両方を検索する。文字列は `keyword` に、短い数字は `project` に引き継ぐ。`kind=npo` と経路を指定する場合、事業者名・法人番号だけを検索するには `field=vendor` を加える。
- `list=1` の `summary` は絞り込み後の全件、`rows` は `page` ごとに最大100件。`vendor` で選択した事業者のページと、`selected.payments` に `paymentPage` ごとに最大30件の明細を返す。ページ番号は1から始まる。経由と経路未確認では件数と個々の明細を示し、`summary.direct` は `null`。事業者別の合計額や競争性の指標はこの2経路の比較には使えない。NPO法人の指定では原票と名簿を明細単位で照合し、`list=1` のない旧集計では得られなかった経由のみの法人も返す。

---

## GET /api/vendors/npo

行政事業レビューと法人番号等で照合できたNPO法人の支出データをまとめて返す。`organizations` は法人番号をキーとした法人情報（`activeFiscalYears` は法人の状態を確認できた実績年度）、`years` は実績年度 `fiscalYear` ごとの明細と除外件数。法人別の直接支出額を求めるときは、同じ年度の `items` から `number` が対象の法人番号で `route` が `direct` の行だけを選び、`details[].amount` を円単位で足す。経由分 `onward`、経路未確認 `unknown`、照合対象外 `excluded` は加算しない。[照合条件とデータの生成手順](./npo-spending.md)も参照。

---

## GET /api/execution-history

`year` に実績を収録するシート年版を指定する。たとえば `?year=2026` は2025年度実績を基準とし、前の2025年版に載った2024年度実績を参照する。要求年度は指定できない。

- `priorYear` は参照した前のシート年版。対象がない場合は `null`。
- `priorExecutionRates` と `priorUnusedRatios` は、事業IDごとの当時の執行率・繰越控除後の不用率。算出できない事業は辞書に含めない。
- `priorAmountRevisions` は、事業IDごとの前年度の版別金額。値は前の年版の `/api/quality-scores` の `amountRevision` と同じ形式。参照先に後から金額差が生じても、当時の率を上書きしない。

---

## GET /api/project-budget-history/{projectId}

`projectName` は事業名、`sheetYear` はシート年版、`sourceUrl` は出典。`points` に対象年度（`fiscalYear`）ごとの金額を収録し、`fields` に定義を返す。金額は1円単位（`unit` は `"JPY"`）。空欄、未収録、未確定は `null`、明示された0円は `0`。

| 項目 | 意味 |
|---|---|
| `initialBudget` | 当初予算 |
| `supplementaryBudget` | その年度の補正予算による増減額 |
| `carryoverFromPrevious` | 前年度からの繰越し。元の成立年度や当初・補正の別は特定できない |
| `reserveFund` | 予備費等 |
| `totalBudget` | 上記4項目を含む歳出予算現額。原票の合計欄を使用 |
| `executedAmount` | 執行額。未確定の年度は `null` |
| `carryoverToNext` | 翌年度への繰越し。予算現額に加算しない。2026年版には列がなく、`hasCarryoverToNextColumn` が `false` で全年度 `null` |
| `nextYearRequest` | `fiscalYear` の翌年度の要求額 |

例として `/api/project-budget-history/20868` の2026年版で2024年度を見ると、当初欄は空欄、補正は5,634,710,000円、前年度からの繰越しは5,996,829,580円、予備費等は0円。予算現額は11,631,539,580円。

最新年版に推移がなく旧版にある場合は、`points` を空のままにして `previousEdition` に記録が残る最も新しい版の出典・事業ID・事業名・推移をまとめて返す。年版をまたいで欠けた年度を補わない。画面では同じ事業IDの連続する2年度で当初予算または執行額がそろうときだけ、この版を使う。たとえば `/api/project-budget-history/18` は2025年版の中で2023・2024年度を比較できる。`/api/project-budget-history/42` には2024年版の2021〜2024年度の記録が付く。参照元の版や欠落理由は `notes`、AI 向け案内の URL と版は `docs`・`docsVersion` で確認できる。

---

## GET /api/quality-scores/recipients

事業の支出先明細（品質詳細ダイアログ用）を返す。

**クエリパラメータ**:

| パラメータ | 型 | デフォルト | 説明 |
|-----------|-----|----------|------|
| `pid` | string | **必須** | 予算事業ID |
| `year` | string | `"2024"` | 対象年度 |

**データソース**: `public/data/project-quality-recipients-{year}.json`

**レスポンス**: `RecipientRow[]`（支出先行ごとの品質情報）

フィールド名は短縮形（JSONサイズ削減）:

| フィールド | 意味 |
|-----------|------|
| `n` | 支出先名 |
| `b` | 支出先ブロック番号 |
| `s` | 判定ステータス（`valid`/`gov`/`supp`/`invalid`/`unknown`） |
| `c` | 法人番号記入あり |
| `o` | 不透明キーワードにマッチ |
| `a2` | 個別支出額（null=空欄） |
| `r` | ルートブロック（直接支出）か |
| `chain` | ブロック委託チェーン（例: `"組織→A→B"`） |
| `d` | 支出先行の深さ（直接支出が 0）。`get_subcontract_chain` の `maxDepth` は階層数で、直接支出のみが 1 |
| `role` | 事業を行う上での役割 |
| `cc` | 契約概要 |

---

## GET /api/project-details/[projectId]

事業詳細情報（事業概要・実施方法等）を返す。

**パスパラメータ**: `projectId`（予算事業ID）

**クエリパラメータ**:

| パラメータ | 型 | デフォルト | 説明 |
|-----------|-----|----------|------|
| `year` | string | `"2024"` | シート年度（`"2024"` / `"2025"` / `"2026"`） |

**データソース**: `public/data/rs{year}-project-details.json`

---

## GET /api/subcontracts/[projectId]

再委託構造データを返す。

**パスパラメータ**: `projectId`（予算事業ID）

**クエリパラメータ**:

| パラメータ | 型 | デフォルト | 説明 |
|-----------|-----|----------|------|
| `year` | string | `"2024"` | シート年度（`"2024"` / `"2025"` / `"2026"`） |

**データソース**: `public/data/subcontracts-{year}.json`

**レスポンス** は `SubcontractGraph`（ブロックノード・エッジ・支出先情報）と金額の記載状態、出典、関連リンク。

`budget`・`execution` は図との互換性のため、未記載でも数値の 0 を返す。予算は `budgetAmountStatus`、執行は `execAmountStatus` が `reported` のときだけ記載額として扱う。`blank` は空欄、`no-row` は該当行なし、`unverified` は未確認。たとえば `/api/subcontracts/11?year=2026` は予算が空欄で、執行額の記載がある。

---

## GET /api/stats

全体を見る問い（府省別・分野別・年度別）向けの集計。数十行・数KBで返す（`/ai` から案内）。

- パラメータ: `by`（必須。`ministry` / `category` / `fiscal_year`）、`year`（シート年度 `2024` / `2025` / `2026`。省略時 `2024`）、`q`（任意。`/api/search/projects` と同じ一致で事業を絞る）、`scope`（`name` / `details`）
- `by=ministry` / `category`: `rows[] = { key, label, budgetAmount, execAmount, projectCount }`（予算額の大きい順）と合計 `total`。出典は `project-quality-scores-{year}.json`（1事業1行）。`category` は同ファイルの `policyCategory`（`/api/policy-summary` と同じ32分類、未分類は `uncategorized`）。金額は記載分だけを合計し、列全体が未記載なら行や合計にも `null` を返す。`projectCount` は未記載も含む。
- `by=fiscal_year` は年度の古い順に `key`、`label`、`fiscalYear`、上記の予算推移と同じ7つの金額（`initialBudget`、`supplementaryBudget`、`carryoverFromPrevious`、`reserveFund`、`totalBudget`、`executedAmount`、`carryoverToNext`）、`projectCount` を返す。各列の記載額を事業単位で合計し、全件未記載の列は `null`。翌年度要求額は集計しない。
- 年度別では終了事業を含めるため、`year` の指定にかかわらず、予算年度の翌年版で検索し、同じ版の金額だけを集計する。2021〜2023年度は2024年版、2024年度は2025年版、2025〜2026年度は2026年版を使う。最古の収録版から既に消えていた事業は拾えない。2026年度の執行額は未確定。年度間で予算現額を足すと繰越額が重複しうる。
- 年度別の各行は `sheetYear`（参照した年版）を含む。`meta.sources` に年版別の出典URL、取得日時、元ZIPのSHA-256、翌年度繰越列の有無、検索該当数がある。公表後に原資料が更新される場合がある。`meta.year` と `meta.hasCarryoverToNextColumn` は最新年版の情報で、各行の出典には `sheetYear` を使う。
- `meta.matchedProjects` はいずれかの年版で検索に一致した事業ID数、`meta.projectsWithHistory` は採用年度に金額の記載がある事業ID数。いずれも同じIDを1回だけ数える。年度ごとの件数は各行の `projectCount` を使う。該当事業のない年度は行を返さない。改称や掲載範囲の違い、後年の金額訂正により、最新年版の個別事業の推移を合計した値とは異なる場合がある。
- 例として `/api/stats?by=fiscal_year&q=花粉` では、2024年度で終了した「花粉発生源対策推進事業」（3352）の2021年度1億700万円、2022年度1億900万円も含む。
- 実装: `app/api/stats/route.ts` → `app/lib/api/stats-loader.ts`（読み込み・q 絞り込み）→ `app/lib/stats.ts`（Pure 集計）。q の一致は `app/lib/search/project-search.ts` の `matchProjects` を共用
- MCP の `get_stats` も同じ集計

## MCP サーバー: POST /api/mcp

外部の AI（Claude Code・claude.ai・その他の MCP クライアント）が、このサイトのデータをツールとして引くための入口。
Streamable HTTP（ステートレス・セッション無し）。認証なし（公開データのみ）。LLM は呼ばないので従量課金は発生しない。

「自分で分析する」の「ChatGPTで試す」は `/ai` の案内を使って公開 API を読む依頼文を渡す。MCP の登録は行わない。`robots.txt` の `OAI-SearchBot` は [ChatGPT 検索用](https://developers.openai.com/api/docs/bots)で、MCP の接続可否は制御しない。

- `app/lib/ai/mcp-tools.ts` で RS の年版を選べるツールに `year` を加え、MCP 専用の `get_stats` と `get_project_budget_history` を登録する。
- 実行時は集計と予算推移が REST と共通のローダを呼ぶ。ほかのツールは `app/lib/ai/chat-core.ts` の `executeToolCall` で引数を検証し、`app/lib/ai/tool-executor-server.ts` がデータを読む。
- ルート: `app/api/mcp/route.ts`（`mcp-handler` + `@modelcontextprotocol/server`）

### ツール一覧

| ツール | 主な引数 | 返すもの |
|---|---|---|
| `search_projects` | `q`、`scope`（`name` / `details`） | 事業名（または概要）に一致する事業の上位 10 件と総件数 |
| `search_recipients` | `q` | 支出先名に一致する支出先。法人番号の有無にかかわらず、返された `key` を同じ年版の `get_recipient_detail` に渡す |
| `search_spending` | `q`（2 文字以上） | 支出の役割・契約概要の全文検索 |
| `get_project_detail` | `pid` | 事業の概要・予算・執行・支出合計・総合点。支出先別の明細には `get_project_recipients` を使う |
| `get_project_budget_history` | `pid`（数字の文字列） | 事業名、年度別の予算内訳・執行・翌年度要求、出典と項目定義。最新年版を使い、`year` は指定しない |
| `get_project_indicators` | `pid`、任意の `offset` | レビューシート3-1の成果目標、指標名、単位、出典、年度別の目標・実績・達成率、定性的な実績。アウトカム、アウトプット、アクティビティの順 |
| `get_quality_scores` | `pids`（最大 10 件） | AI 評価（試行）の内訳。`remainingPids` が返ったら同じ年版の `pids` に渡して続きを取得する |
| `get_recipient_detail` | `key` | 支出先の受注事業一覧 |
| `get_subcontract_chain` | `pid` | 再委託の連鎖（ブロック構造） |
| `get_highlights` | `metric`（`spendingChange` `otherRatio` `concentration` `lowScoreHighBudget` `execBudgetGap` `subcontractDepth`） | 指標ごとの注目事業 |
| `compare_years` | `query`、`baseYear`、`compareYear` | 条件に合う事業の年度間比較 |
| `run_sankey_query` | `query`（SankeyQuery） | 条件に合う事業・支出先の件数・金額・上位 10 件 |
| `get_project_recipients` | `pid` | 支出先一覧（上位 20 件。金額・法人番号・契約方式・応札者数・落札率・役割・再委託の階層） |
| `search_funds` | `q` または `pid` | 基金の検索（残高・国庫返納・終了予定・点検シグナル。上位 10 件） |
| `get_fund` | `key` | 基金 1 件の詳細（年度別の残高・収支・保有割合、造成の経緯、必要性・点検の記載、関連事業） |
| `get_vendor` | `q` または `key` | 事業者の検索（上位 10 件）／ 1 件の詳細（年度別の受注額、1 者応札の件数、主な府省、1 者応札が続く事業） |
| `get_budget_request` | `pid` | 2027年度の事業額と記載状態は `projectRequest`。関連する目全体の通常要求額は `items` |
| `search_budget_requests` | `q`、`ministry` | 金額行は要求額順に上位 10 件。空欄の見出し（`headings`）と直下行はそれぞれ先頭 3 件まで別に返す。小計を含むため合算しない |
| `search_tax_expenditures` | `q`、`year` | 法人税の租税特別措置の検索（上位 10 件。適用件数・適用額（千円）・AI 評価・関連 RS 事業） |
| `search_rs_policies` | `q`、`ministry` | 府省の政策・施策とその事業数、予算・執行、総合点の加重平均。複数施策で事業が重なるため施策間の金額は合算しない |
| `get_rs_policy` | `policyId` | 同じ年版の `search_rs_policies` で取得した政策・施策等の集計と上位20事業 |
| `get_stats` | `by`（`ministry` / `category` / `fiscal_year`）、`q`、`scope` | 府省別・分野別・年度別の集計（`/api/stats` と同じ） |
| `estimate_tax_burden` | `income`、`household`、`age`、`share`、`includeConsumption` | 家計の所得税・住民税・保険料・給付・純負担率の試算（2025 年度制度のモデル計算） |

RS の検索・集計では `year` にシート年度を文字列で渡す（`"2024"` / `"2025"` / `"2026"`。省略時 `"2024"`）。シート年度 N には N-1 年度の執行・支出先が載る。事業 ID も文字列で渡す。`get_project_budget_history`、`get_fund`、`search_funds`、`get_vendor`、`get_budget_request`、`search_budget_requests`、`estimate_tax_burden` に `year` は渡さない。`compare_years` は `baseYear` と `compareYear` を指定し、`query` の中にも `year` を入れない。

`search_tax_expenditures` は `year` に適用年度を使う（`"2022"` / `"2023"` / `"2024"`。省略時 `"2024"`）。`amountThousandYen` は千円単位。RS の金額は 1 円単位。
サーバーの `instructions` には金額や年度の読み方、支出先の「その他」と「その他の支出先」の違い、AI 評価は試行であること、出典の明記を記載している。

### 評価の点数を確認する

`get_quality_scores` と `get_project_detail` は評価一覧と同じ総合点 `overallScore`、成果設計 `designClarityScore`、検証可能性 `evidenceScore`、執行透明性 `executionTransparency`、費用対内容 `proportionalityScore`、代替困難性 `necessityScore` を返す。`totalScore` は報告書の品質指標。`scoredFindingWithheld` があれば、点数に含まれる所見の一部を保留している。`recommendation` はサイト独自の試行による参考情報で、公式の評価とは区別する。

### 予算と支出先の条件

`run_sankey_query` の入力例。2025年度実績の予算現額が0円と明記された事業を検索する。

```json
{"year":"2026","query":{"filter":{"budget":{"min":0,"max":0}}}}
```

- `year` は外側か `query.year` のどちらかに指定する。異なる年版を同時に指定するとエラーになる。
- `budget` は事業の予算現額で、金額条件を付けると未記載を除く。支出先の指定がなければ、支出先明細のない事業も数える。`summary.projects.budgetTotal` は記載分の合計で、該当事業がすべて未記載なら `null`。未記載の件数は `budgetMissingCount`、該当事業がないときの合計は 0。
- `spending` は支出先の全事業にわたる受領額。`spending.min` が 0 でも、対象の支出先につながる事業に限定される。図は資金の流れを描ける範囲に限られる。
- `projectName` と `recipientName` は通常、全角・半角、英字の大小、空白を区別せず部分一致で探す。`regex: true` では元の表記に正規表現を適用する。`recipientName` は直接の支出先だけを調べ、`includeSubcontract: true` で再委託先にも広げる。後者の支出額にはその事業の他の支出先も含まれる。
- 2026年版で `NTTデータ` を検索すると、直接の支出先に一致する事業は140件、再委託先を含めると220件。事業数を数えており、同名の一法人に支払われた総額を示すものではない。

### 成果指標を取得する

`get_project_indicators` に `{"pid":"1503","year":"2025"}` を渡すと、2025年版に記載された指標を取得できる。応答の `sheetYear` はシート年度で、各指標の `target`（目標値）、`actual`（実績値）、`rate`（達成率、%）のキーはそれぞれの対象年度。値は文字列で返す。年度の記載がない場合と `"0"` は区別する。定性的な実績は `qualitativeResult` に入る。

`total` は全指標数。`nextOffset` が数値なら同じ `pid`・`year` に `offset` としてその値を指定して続きを取得する。`null` で終了。該当データがない場合は `DATA_NOT_AVAILABLE` を返す。事業IDやシート年度の違いも考えられるため、これだけで成果がないとは判断できない。

指標の取得結果は、JSONにしたときに4,000文字以内となるよう指標単位で分けて返す。1件でも収まらない場合は文章を短縮し、その指標に `truncated: true` を付ける。年度別の値は短縮しない。文章を短縮しても収まらない場合は `INDICATOR_TOO_LARGE` を返す。`nextOffset` が数値なら次の指標から取得できる。

### 接続

[Web 版 ChatGPT の接続手順](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)に従い、プラグインに `https://rs-vis.team-mir.ai/mcp` を認証なしで登録する。`/mcp` は `/api/mcp` と同じ接続先。ブラウザで直接開くと GET は 405 になる。接続確認には POST で `tools/list` を使う。

新しいチャットで「@」から登録したプラグインを選び、「search_projects で事業名に花粉を含む事業を探して」と試す。ツールが表示されないときは、利用権限と登録済みのツール一覧を確認する。ワークスペースに公開済みの設定は、管理者がツール一覧を更新する必要がある場合がある。

Claude では[カスタムコネクタの追加](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)から同じ接続先を登録する。ZIPの登録手順は[スキルの使い方](https://support.claude.com/en/articles/12512180-use-skills-in-claude)を参照。

```bash
# Claude Code
claude mcp add --transport http rs-vis https://rs-vis.team-mir.ai/api/mcp
# ローカル開発
claude mcp add --transport http rs-vis-local http://localhost:3000/api/mcp
```

### 動作確認（curl）

日本語を含む本文はシェルの文字コードで化けることがあるので、UTF-8 のファイルから送る。

```bash
cat > body.json <<'JSON'
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"search_projects","arguments":{"q":"子育て","year":"2025"}}}
JSON
curl -s -X POST http://localhost:3000/api/mcp \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  --data-binary @body.json
# tools/list は {"jsonrpc":"2.0","id":2,"method":"tools/list"}
```

応答は `event: message` / `data: {...}` の SSE 形式（1 メッセージで終わる）。ツールの結果は `result.content[0].text` に JSON 文字列で入る。引数の検証エラーは `isError: true`。

---

## POST /api/sankey/matches

SankeyQuery の条件に合う事業 ID（pid）の一覧だけを返す。AI ナビの結果を評価一覧・委託構造・バブル図に当てるとき、一覧の行に無い条件（支出先名・支出額・再委託・会計区分）をサーバー側でサンキー図のグラフに対して評価するために使う。条件判定には AI ツールと同じ `buildFilterExcludedIds` を使う。LLM は呼ばない。

- body: `{ "query": SankeyQuery }`（`year` 省略時は既定年度）
- 200: `{ year, count, projectIds: string[] }` ／ 400: 条件が不正

```bash
curl -s -X POST http://localhost:3000/api/sankey/matches -H 'Content-Type: application/json' \
  -d '{"query":{"year":"2025","filter":{"recipientName":{"query":"NTTデータ","includeSubcontract":true}}}}'
```
