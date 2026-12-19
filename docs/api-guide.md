# API Guide

全 API エンドポイントの仕様。

### 事業検索・集計の対象と年度

行政事業レビューシートに掲載された事業を対象とする。基礎年金給付（事業2826）も含む。掲載事業の合計は国の予算総額とは異なる。

画面の初期表示と同じ2025年度実績を取得するには、事業検索・府省別集計・分野別集計で `year=2026` を指定する。MCP では `"year": "2026"` を渡す。既存の利用者との互換性のため、これらの検索・集計で年度を省略した場合は2024年版（2023年度実績）を返す。年度別推移の `by=fiscal_year` は常に最新年版を使う。

事業検索の `/api/search/projects` に `format=ids` を付けると、照合用に全件の事業IDを `pids` として返す。表示順、ページサイズ、オフセットの指定は適用しない。評価一覧では `scope=details&only=details&format=ids` により、事業名に一致せず目的・概要・現状の課題のどれかに一致した事業を通常の結果に加える。初期設定では説明文を検索しない。

---

## GET /api/sankey

動的に Sankey データを生成して返す。

### クエリパラメータ

| パラメータ | 型 | デフォルト | 説明 |
|-----------|-----|----------|------|
| `offset` | number | 0 | 府省庁ページネーション（グローバルビューのみ） |
| `limit` | number | 3 | 表示する府省庁数（TopN） |
| `projectLimit` | number | 3 | 府省庁ごとの事業数（TopN） |
| `spendingLimit` | number | 3 | 事業ごとの支出先数（TopN） |
| `ministryName` | string | — | 府省庁ビュー：絞り込む府省庁名 |
| `projectName` | string | — | 事業ビュー：絞り込む事業名 |
| `recipientName` | string | — | 支出先ビュー：絞り込む支出先名 |

### ビュータイプの判定ロジック

```
recipientName あり → presetType: 'spending'
projectName あり   → presetType: 'project'
ministryName あり  → presetType: 'ministry'
それ以外           → presetType: 'global'
```

### レスポンス（RS2024PresetData）

```typescript
{
  metadata: {
    generatedAt: string          // ISO8601
    fiscalYear: 2024
    presetType: 'global' | 'ministry' | 'project' | 'spending'
    filterSettings: {
      topMinistries: number
      topProjects: number
      topSpendings: number
      sortBy: string
    }
    summary: {
      totalMinistries: number    // 全府省庁数
      totalProjects: number      // 全事業数
      totalSpendings: number     // 全支出先数
      selectedMinistries: number // 選択された府省庁数
      selectedProjects: number   // 選択された事業数
      selectedSpendings: number  // 選択された支出先数
      totalBudget: number        // 全体予算（1円単位）
      selectedBudget: number     // 選択範囲の予算（1円単位）
      coverageRate: number       // カバレッジ率（%）
    }
  },
  sankey: {
    nodes: SankeyNode[]
    links: SankeyLink[]
  }
}
```

### サーバー側処理（sankey-generator.ts）

1. `rs2024-structured.json` を読み込み（メモリキャッシュ）
2. ビュータイプとフィルタに基づいてデータを選択
3. Sankey ノードとリンクを構築
4. カバレッジ統計を含むメタデータを生成
5. JSON で返却

### URLとビューの対応

| URL | ビュータイプ |
|-----|-------------|
| `/api/sankey` | global（全府省庁 Top3） |
| `/api/sankey?offset=3` | global（次の府省庁ページ） |
| `/api/sankey?ministryName=厚生労働省&limit=5` | ministry |
| `/api/sankey?ministryName=厚生労働省&projectName=事業名` | project |
| `/api/sankey?recipientName=支出先名` | spending |

---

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

- 実績では `budgetAmountStatus` と `execAmountStatus` がそれぞれ予算現額・執行額の記載状況を表す。`reported` は金額の記載あり、`blank` は合計欄が空欄、`no-row` は対象年度の行なし、`unverified` は未確認。金額下限や上限の判定には `reported` の値だけを使う。
- 要求額が未記載なら `requestAmountMissing` は `true`。例として `?year=r2027&pids=11,773` の `budgetAmount` は両事業とも0だが、未記載は11だけで、773は明記された0円。要求年度の `execAmount` は `null`。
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

最新版に事業の掲載がなく、直前の版にある場合は、`points` を空のままにして `previousEdition` に直前の版の出典・事業ID・事業名・推移をまとめて返す。画面では同じ事業IDの連続する2年度で当初予算または執行額がそろうときだけ、この版を使う。たとえば `/api/project-budget-history/18` は2025年版の中で2023・2024年度を比較できる。 参照元の版や欠落理由は `notes`、AI 向け案内の URL と版は `docs`・`docsVersion` で確認できる。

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
| `d` | 委託深度 |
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

**レスポンス**: `SubcontractGraph`（ブロックノード・エッジ・支出先情報）

---

## GET /api/entities

支出先エンティティ一覧（法人番号・NTA照合情報付き）を返す。

**クエリパラメータ**: なし

**データソース**: `rs2024-structured.json`、`entity-normalization.json`、`houjin-lookup.json`

**レスポンス**: `EntitiesResponse`（`EntityListItem[]` + サマリー）

---

## GET /api/entities-v2

エンティティ一覧（`entity-labels-csv.json` の L1/L2 ラベル付き）を返す。

**クエリパラメータ**: なし

**データソース**: `rs2024-structured.json`、`entity-normalization.json`、`houjin-lookup.json`、`entity-labels-csv.json`

**レスポンス**: `EntitiesV2Response`（`EntityListItemV2[]` + L1/L2別サマリー）

---

## GET /api/entity-labels-csv

支出先エンティティのラベル一覧（CSV出力用）を返す。

**クエリパラメータ**: なし

**データソース**: `entity-labels-csv.json`

**レスポンス**: `EntityLabelsCsvResponse`（`EntityLabelItem[]` + ラベル別サマリー）

---

## GET /api/map/globe, /api/map/circuit, /api/map/treemap

地図・回路図・ツリーマップ用のデータを返す（`/map` ページ用）。

**クエリパラメータ**: なし（各エンドポイントにより異なる）

**データソース**: `rs2024-structured.json`（インメモリ加工）

---

## GET /api/stats

全体を見る問い（府省別・分野別・年度別）向けの集計。数十行・数KBで返す（`/ai` から案内）。

- パラメータ: `by`（必須。`ministry` / `category` / `fiscal_year`）、`year`（シート年度 `2024` / `2025` / `2026`。省略時 `2024`）、`q`（任意。`/api/search/projects` と同じ一致で事業を絞る）、`scope`（`name` / `details`）
- `by=ministry` / `category`: `rows[] = { key, label, budgetAmount, execAmount, projectCount }`（予算額の大きい順）と合計 `total`。出典は `project-quality-scores-{year}.json`（1事業1行）。`category` は同ファイルの `policyCategory`（`/api/policy-summary` と同じ32分類、未分類は `uncategorized`）。金額は記載分だけを合計し、列全体が未記載なら行や合計にも `null` を返す。`projectCount` は未記載も含む。
- `by=fiscal_year` は年度の古い順に `key`、`label`、`fiscalYear`、上記の予算推移と同じ7つの金額（`initialBudget`、`supplementaryBudget`、`carryoverFromPrevious`、`reserveFund`、`totalBudget`、`executedAmount`、`carryoverToNext`）、`projectCount` を返す。各列の記載額を事業単位で合計し、全件未記載の列は `null`。翌年度要求額は集計しない。
- 推移は `year` にかかわらず最新年版を使う。`meta.matchedProjects` は検索該当数、`meta.projectsWithHistory` はそのうち推移のある事業数。旧版からの補完はしない。年度間の予算現額の合算では繰越額が重複しうる。
- 実装: `app/api/stats/route.ts` → `app/lib/api/stats-loader.ts`（読み込み・q 絞り込み）→ `app/lib/stats.ts`（Pure 集計）。q の一致は `app/lib/search/project-search.ts` の `matchProjects` を共用
- MCP の `get_stats` も同じ集計

## MCP サーバー: POST /api/mcp

外部の AI（Claude Code・claude.ai・その他の MCP クライアント）が、このサイトのデータをツールとして引くための入口。
Streamable HTTP（ステートレス・セッション無し）。認証なし（公開データのみ）。LLM は呼ばないので従量課金は発生しない。

- `app/lib/ai/mcp-tools.ts` でチャットのデータ取得ツールに `year` を加え、MCP 専用の `get_stats` と `get_project_budget_history` を登録する。
- 実行時は集計と予算推移が REST と共通のローダを呼ぶ。ほかのツールは `app/lib/ai/chat-core.ts` の `executeToolCall` で引数を検証し、`app/lib/ai/tool-executor-server.ts` がデータを読む。
- ルート: `app/api/mcp/route.ts`（`mcp-handler` + `@modelcontextprotocol/server`）

### ツール一覧

| ツール | 主な引数 | 返すもの |
|---|---|---|
| `search_projects` | `q`、`scope`（`name` / `details`） | 事業名（または概要）に一致する事業の上位 10 件と総件数 |
| `search_recipients` | `q` | 支出先名に一致する支出先 |
| `search_spending` | `q`（2 文字以上） | 支出の役割・契約概要の全文検索 |
| `get_project_detail` | `pid` | 事業の概要・予算・執行・AI 評価・上位の支出先 |
| `get_project_budget_history` | `pid`（数字の文字列） | 事業名、年度別の予算内訳・執行・翌年度要求、出典と項目定義。最新年版を使い、`year` は指定しない |
| `get_project_indicators` | `pid`、任意の `offset` | レビューシート3-1の成果目標、指標名、単位、出典、年度別の目標・実績・達成率、定性的な実績。アウトカム、アウトプット、アクティビティの順 |
| `get_quality_scores` | `pids`（最大 10 件） | AI 評価（試行）の内訳 |
| `get_recipient_detail` | `key` | 支出先の受注事業一覧 |
| `get_subcontract_chain` | `pid` | 再委託の連鎖（ブロック構造） |
| `get_highlights` | `metric`（`spendingChange` `otherRatio` `concentration` `lowScoreHighBudget` `execBudgetGap` `subcontractDepth`） | 指標ごとの注目事業 |
| `compare_years` | `query`、`baseYear`、`compareYear` | 条件に合う事業の年度間比較 |
| `run_sankey_query` | `query`（SankeyQuery） | 条件に合う事業・支出先の件数・金額・上位 10 件 |
| `get_project_recipients` | `pid` | 支出先一覧（上位 20 件。金額・法人番号・契約方式・応札者数・落札率・役割・再委託の階層） |
| `search_funds` | `q` または `pid` | 基金の検索（残高・国庫返納・終了予定・点検シグナル。上位 10 件） |
| `get_fund` | `key` | 基金 1 件の詳細（年度別の残高・収支・保有割合、造成の経緯、必要性・点検の記載、関連事業） |
| `get_vendor` | `q` または `key` | 事業者の検索（上位 10 件）／ 1 件の詳細（年度別の受注額、1 者応札の件数、主な府省、1 者応札が続く事業） |
| `get_budget_request` | `pid` | 来年度（2027 年度）概算要求。レビューシートの要求額と財務省明細表の 目 ごとの額の突き合わせ |
| `search_budget_requests` | `q`、`ministry` | 概算要求明細の検索（上位 10 件。要求額・要望額・前年度額・関連 RS 事業） |
| `search_tax_expenditures` | `q`、`year` | 法人税の租税特別措置の検索（上位 10 件。適用件数・適用額（千円）・AI 評価・関連 RS 事業） |
| `get_stats` | `by`（`ministry` / `category` / `fiscal_year`）、`q`、`scope` | 府省別・分野別・年度別の集計（`/api/stats` と同じ） |
| `estimate_tax_burden` | `income`、`household`、`age`、`share`、`includeConsumption` | 家計の所得税・住民税・保険料・給付・純負担率の試算（2025 年度制度のモデル計算。`year` は無関係） |

すべてのツールに `year`（RS シート年度 `"2024"` / `"2025"` / `"2026"`。省略時 `"2024"`）がある。シート年度 N には N-1 年度の執行・支出先が載る。
サーバーの `instructions` でデータの約束事（金額は 1 円単位、「その他」と「その他の支出先」の違い、AI 評価は試行、出典の明記）を渡している。

### 成果指標を取得する

`get_project_indicators` に `{"pid":"1503","year":"2025"}` を渡すと、2025年版に記載された指標を取得できる。応答の `sheetYear` はシート年度で、各指標の `target`（目標値）、`actual`（実績値）、`rate`（達成率、%）のキーはそれぞれの対象年度。値は文字列で返す。年度の記載がない場合と `"0"` は区別する。定性的な実績は `qualitativeResult` に入る。

`total` は全指標数。`nextOffset` が数値なら同じ `pid`・`year` に `offset` としてその値を指定して続きを取得する。`null` で終了。該当データがない場合は `DATA_NOT_AVAILABLE` を返す。事業IDやシート年度の違いも考えられるため、これだけで成果がないとは判断できない。

指標の取得結果は、JSONにしたときに4,000文字以内となるよう指標単位で分けて返す。1件でも収まらない場合は文章を短縮し、その指標に `truncated: true` を付ける。年度別の値は短縮しない。文章を短縮しても収まらない場合は `INDICATOR_TOO_LARGE` を返す。`nextOffset` が数値なら次の指標から取得できる。

### 接続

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

SankeyQuery の条件に合う事業 ID（pid）の一覧だけを返す。AI ナビの結果を評価一覧・委託構造・バブル図に当てるとき、一覧の行に無い条件（支出先名・支出額・再委託・会計区分）をサーバー側でサンキー図のグラフに対して評価するために使う。判定は `/budget-sankey`・AI ツールと同じ `buildFilterExcludedIds`。LLM は呼ばない。

- body: `{ "query": SankeyQuery }`（`year` 省略時は既定年度）
- 200: `{ year, count, projectIds: string[] }` ／ 400: 条件が不正

```bash
curl -s -X POST http://localhost:3000/api/sankey/matches -H 'Content-Type: application/json' \
  -d '{"query":{"year":"2025","filter":{"recipientName":{"query":"NTTデータ","includeSubcontract":true}}}}'
```
