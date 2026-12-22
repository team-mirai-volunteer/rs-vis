---
name: rs-vis-data
description: 日本の国の予算・行政事業レビュー（RS）のデータを、政府予算ビュー（rs-vis）の MCP サーバーから引いて答える。事業・支出先・再委託・AI 評価・年度比較・注目事業（1者応札、支出集中、不用率など）を調べたいとき、国の事業の予算額・執行額・支出先を聞かれたとき、「この省庁で○○な事業」「この会社が受注している事業」「予算が余っている事業」のような問いに使う。
---

# rs-vis のデータを MCP で引く

政府予算ビュー（https://rs-vis.team-mir.ai）は、国の行政事業レビュー対象事業の予算・執行・支出先を、
行政事業レビュー見える化サイト（内閣官房）と財務省の予算書・決算書データベースから編集・加工して公開している。
このスキルは、そのデータを MCP サーバー経由でツールとして引き、根拠つきで答えるための手順。

## 準備（1 回だけ）

```bash
claude mcp add --transport http rs-vis https://rs-vis.team-mir.ai/api/mcp
# ローカルで動かしているとき
claude mcp add --transport http rs-vis-local http://localhost:3000/api/mcp
```

認証なし・公開データのみ。サーバーは LLM を呼ばない（ツールの実行だけ）。

## データの約束事（答える前に必ず押さえる）

| 事項 | 内容 |
|---|---|
| 金額 | RS の金額は **1 円単位**。「100 億円」= 10000000000。租税特別措置の `amountThousandYen` は千円単位なので、円換算は 1,000 倍 |
| 年度 `year` | RS の **シート年度**。`"2025"` には 2024 年度の執行・支出先が載る（シート年度 = 実績年度 + 1）。対応は `"2024"`、`"2025"`、`"2026"`（2025 年度実績）。省略時は `"2024"` |
| 対象範囲 | RS 検索では行政事業レビューの掲載事業が対象。基礎年金給付（事業2826）も含む。掲載事業の合計を国の予算総額として示さない |
| 「その他」 | 支出先名が文字どおり「その他」と報告された支出。**「その他の支出先」** は表示上の上位 N 件以外をまとめたノード。両者を区別する |
| 同じ支出先が複数ブロックに出る | 同一の支出先でも直接支出と再委託は分ける。`get_recipient_detail` の `totals` を使う。上位明細だけで総額を作らない |
| AI 評価 | 独自基準による **試行**。政府の公式評価とは区別する。評価一覧の総合点は `overallScore`、報告書の品質指標は `totalScore`。`scoredFindingWithheld` があれば点数の根拠の一部は確認中 |
| 出典 | 数字を示すときは「出典：チームみらい 政府予算ビュー（https://rs-vis.team-mir.ai）行政事業レビュー見える化サイト等を加工」と明記する |

## 全事業の元CSVや概算要求の明細が必要な場合

- https://rs-vis.team-mir.ai/ai に各年版の「2-1 予算・執行サマリ」への直接リンクがある。他のレビューシートCSVの公式ZIPも https://rs-vis.team-mir.ai/rs-csv-links.json で探せる。公式CSVを直接集計した場合は、行政事業レビュー見える化サイトのURL、年版、集計主体と方法を記す。
- 公開元が同じURLのZIPを更新することがある。取得日や SHA-256 が違えば、年版が同じでも0円と空欄の扱いや金額が異なる場合がある。使った版と取得日を添える。
- 2-1の合計列は複数の会計で繰り返される。1つの年版の中で予算事業IDと予算年度ごとに値が一致することを確認し、合計列は1回だけ数える。
- https://rs-vis.team-mir.ai/downloads/budget-requests-2027.json.gz はチームみらいが各機関の資料を加工した概算要求の明細。小計や総計を含めた全行の合算は避ける。原資料のURLとページ、掲載元、加工者はファイル内の情報に沿って示す。

## 問いの種類で進め方を切り替える

聞き方で 2 つのモードを使い分ける。サイト内の AI ナビ（`app/lib/ai/chat-core.ts` のシステムプロンプト）と同じ分け方。

| モード | 聞き方の例 | やること | 答え方 |
|---|---|---|---|
| **A. 絞り込み（事業の集合を求める）** | 「〜の事業」「〜な事業を探して／見せて」「○○省で予算 100 億円以上」「再委託がある事業」「怪しい／気になる事業」 | 条件を `run_sankey_query` の `query` に翻訳し、件数と金額を確かめる。名前や金額で表せない基準（支出先の集中、低評価×高予算、不用率）は `get_highlights` で pid を集めて条件にする | 件数・予算合計・上位 10 件を示し、条件をどう解釈したかを 1 文添える。確認用に対応する条件を反映した URL を付ける。図は支出経路の有無などで件数が異なる場合がある |
| **B. 内容・評価の問い合わせ（特定の事業・支出先について知りたい）** | 「この事業は何をしている？」「○○事業の予算と執行は？」「評価が低い理由は？」「△△が受注しているのは？」「去年から増えた？」「〜にいくら使われている？」 | `search_projects` → `get_project_detail` / `get_quality_scores` / `get_subcontract_chain` / `get_recipient_detail` / `compare_years` / `search_spending` で値を取り、ツール応答から転記する | 数字は必ずツール応答から。評価は「レビューシートの記載としては〜」と言い、良し悪しを断定しない。直接支出と再委託は分けて述べる |

- 両方を含む問い（「子育て支援の事業を探して、一番大きいものの中身を教えて」）は A → B の順で進める。
- どちらにも当てはまらない問い（雑談、データに無い切り口）はツールを呼ばず、聞ける質問の例を返す。
- 「評価（総合点など）が低い事業だけ」は `run_sankey_query` の `filter.scores`（例: `{ overall: { max: 40 } }`。項目は overall / design / evidence / transparency / proportionality / necessity）で絞れる。執行率や支出先の集中のように条件に無い基準は `get_highlights` で pid を集めて `filter.projectIds` に入れるか、できない旨を正直に言う。

## ツールの使い分け

| 知りたいこと | ツール | 主な引数 |
|---|---|---|
| 名前から事業を探す | `search_projects` | `q`（事業名の部分一致）、`scope: "details"` で概要文も対象 |
| 支出先（会社・団体）を探す | `search_recipients` | `q` |
| 役割・契約概要の文章で探す（「システム改修」「調査研究」など） | `search_spending` | `q`（2 文字以上） |
| 事業の目的・現状課題・概要・予算・執行・支出合計・評価・開始年度・実施方法 | `get_project_detail` | `pid` |
| 1事業の予算推移と内訳、執行、翌年度要求 | `get_project_budget_history` | `pid` のみ。`fields` の定義を参照し、当年度の補正予算と前年度からの繰越しを分ける。`null` を0円として扱わない。`points` が空なら `previousEdition` の有無を確認し、記録のある旧版を年版付きで示す |
| 成果の目標と実績、単位、出典 | `get_project_indicators` | `pid`。`nextOffset` が数値なら同じ年版・事業の `offset` に渡す。`truncated` があれば説明文の一部は省略されている |
| 評価一覧の総合点・5軸と推奨判断、報告書の品質指標 | `get_quality_scores` | `pids`（最大 10 件）。`remainingPids` があれば同じ年版の `pids` に渡して続きを取得する |
| 政策・施策別の事業数と金額 | `search_rs_policies` | `q`、`ministry`（府省名）。施策間で事業が重なるため金額を合算しない |
| 施策などの集計と上位事業 | `get_rs_policy` | `policyId`（同じ年版の `search_rs_policies` の結果） |
| ある支出先が受注している事業の一覧（直接支出・再委託の内訳） | `get_recipient_detail` | 同じ年版の `search_recipients` が返した `key` をそのまま使う |
| 再委託の連鎖（誰が誰に委託したか） | `get_subcontract_chain` | `pid` |
| 注目事業（指標別の上位） | `get_highlights` | `metric`: `spendingChange` 支出の増減 / `otherRatio` 「その他」比率 / `concentration` 支出先の集中 / `lowScoreHighBudget` 低評価×高予算 / `execBudgetGap` 予算と執行の乖離 / `subcontractDepth` 再委託の深さ |
| 条件に合う事業の件数・金額・上位（府省・名前・金額・再委託・支出先） | `run_sankey_query` | `query`（下記） |
| 条件に合う事業の年度間比較 | `compare_years` | `query`、`baseYear`、`compareYear` |
| 事業の支出先一覧（契約方式・応札者数・落札率・役割・再委託の階層） | `get_project_recipients` | `pid` |
| 基金を探す（残高・国庫返納・終了予定・点検の要点） | `search_funds` | `q`（基金名・保有法人・府省）または `pid`（事業に関連する基金） |
| 基金 1 件の詳細（年度別の残高・収支・保有割合・造成の経緯・必要性の記載） | `get_fund` | `key`（`search_funds` の key） |
| 事業者（法人）の全府省での受注状況、1 者応札が続く事業 | `get_vendor` | `q`（名前・法人番号で検索）または `key`（法人番号で 1 件） |
| 事業の来年度（2027 年度）概算要求と財務省明細表の突き合わせ | `get_budget_request` | `pid` |
| 概算要求の明細を府省・事項名で探す（事業を特定しない問い） | `search_budget_requests` | `q`、`ministry`（府省名の完全一致） |
| 府省別・分野別の合計と、終了事業を含む年度別集計 | `get_stats` | `by`（`ministry` / `category` / `fiscal_year`）、`q`、`scope`。年度別は `year` にかかわらず各年度の翌年版で検索・集計する。初期の年度は最古の収録版、当年度予算は最新版。各行の `fiscalYear` は予算年度、`sheetYear` は参照した年版。出典は `meta.sources`。行なし・未記載は0円にしない |
| 法人税の租税特別措置（税優遇）の適用件数・適用額・AI 評価・関連 RS 事業 | `search_tax_expenditures` | `q`（制度名・条文・キーワード）、`year`（`2022`〜`2024`） |
| 家計の税・保険料・給付の試算（2025 年度制度のモデル計算） | `estimate_tax_burden` | `income`（年収・円）、`household`（世帯の型）、`age`、`share`、`includeConsumption` |

事業IDや年版は数字の文字列で渡す。RS の最新実績には `"year":"2026"` を指定する。`compare_years` は `baseYear`・`compareYear` を指定し、`query` 内にも `year` を入れない。`get_project_budget_history`、`search_funds`、`get_fund`、`get_vendor`、`get_budget_request`、`search_budget_requests`、`estimate_tax_burden` には `year` を渡さない。`search_tax_expenditures` の `year` は適用年度。

`run_sankey_query` の引数の例。`year` は外側か `query` の内側のどちらか一方で指定する。`filter` の条件は AND。

```json
{
  "year": "2025",
  "query": {
    "filter": {
      "projectName": { "query": "子育て|こども|保育", "regex": true },
      "recipientName": { "query": "市|町|村|県", "regex": true, "includeSubcontract": false },
      "ministries": ["こども家庭庁"]
    }
  }
}
```

- `projectName` と `recipientName` は通常、全角・半角、英字の大小、空白を区別しない部分一致。例として `NTTデータ` は `ＮＴＴデータ` にも一致する。正規表現は元の表記に適用する。
- `ministries` は府省庁名の完全一致。`get_project_detail` などで正式名を確認する。自治体名らしい文字列に一致した候補は、支出先名と法人番号を確認する。
- `budget` は事業の予算現額。`{"year":"2026","query":{"filter":{"budget":{"min":0,"max":0}}}}` で、0円と明記された事業を取得する。金額未記載は除外される。`summary.projects.budgetTotal` は記載分の合計、`budgetMissingCount` は未記載件数。未記載だけのときは合計が `null` になる。
- `spending` は支出先の全事業にわたる受領額。事業の執行額は `get_project_detail` の `execAmount` で確認する。`spending.min` が 0 でも支出先への経路がない事業は対象外。事業の予算だけを調べるときは支出先条件を付けない。
- REST の `/api/subcontracts/{pid}` で `budget`・`execution` が 0 のときは、それぞれ `budgetAmountStatus`・`execAmountStatus` が `reported` の場合だけ0円と扱う。

## 進め方

1. **候補を探す**: `search_projects` / `search_recipients` / `search_spending` で当たりをつける。ヒットが 0 件なら言い換える（「再エネ」→「再生可能エネルギー」、略称 → 正式名）。
2. **深掘りする**: `get_project_detail` で予算・執行を、`get_project_recipients` で支出先を、`get_subcontract_chain` で再委託を、`get_quality_scores` で評価を見る。
3. **条件で確かめる**: 「○○省で予算 100 億円以上」のような問いは `run_sankey_query` で件数と金額を確定させる。0 件なら条件を緩める。
4. **答える**: 単位を確認してから億円・兆円に直し（1 億円 = 100,000,000）、事業名・事業 ID・年度・出典を添える。サイトで確かめられる URL を付ける。

## サイトの URL（答えに添える）

| 見せたいもの | URL |
|---|---|
| 事業の詳細（評価一覧のダイアログ） | `https://rs-vis.team-mir.ai/quality?fiscalYear=2024&detail={pid}` |
| 事業の委託構造 | `https://rs-vis.team-mir.ai/subcontracts/{pid}?fiscalYear=2024` |
| 事業をサンキー図で（府省 → 事業 → 支出先） | `https://rs-vis.team-mir.ai/budget-sankey?year=2024&cols=mi,pr,ps,re&fnrs=0&sel=project-budget-{pid}&fr=1` |
| 事業名で絞ったサンキー図 | `https://rs-vis.team-mir.ai/budget-sankey?year=2024&cols=mi,pr,ps,re&fnrs=0&fpq={事業名}&ffp=1` |
| 支出先名で絞ったサンキー図 | `https://rs-vis.team-mir.ai/budget-sankey?year=2024&cols=mi,pr,ps,re&fnrs=0&frq={支出先名}&ffp=1` |

`fiscalYear` / `year` は実績年度（2024）。シート年度 `"2025"` のデータに対応する。

## 典型的な問いと手順

- **「○○省で予算 100 億円以上の事業は」**: `run_sankey_query` で `ministries` と `budget.min` を指定 → 件数・予算合計・上位 10 件が返る → 気になる事業を `get_project_detail`。
- **「株式会社△△が受注している事業」**: `search_recipients` で `key` を取り、`get_recipient_detail`。同じ法人が複数の表記で載ることがあるので、候補を複数見る。
- **「予算が余っている事業」**: `get_highlights` の `execBudgetGap`。繰越しや金額の未記載を確かめ、予算と執行の差額すべてを不用額とみなさない。
- **「子育て支援で自治体への支出が多い事業」**: 上の JSON のとおり `projectName`（正規表現）と `recipientName`（正規表現）を組み合わせる。
- **「この事業は再委託されているか」**: `get_subcontract_chain`。`maxDepth` はブロックの階層数。直接支出が 1、再委託が 2、再々委託が 3。経路は `topChains` でも確認する。
- **「支出先が偏っている事業」「『その他』が多い事業」**: `get_highlights` の `concentration` / `otherRatio`。
- **「○○省で 1 者応札が続いている事業は」**: `get_vendor`（q で事業者を特定 → key で詳細）の `repeatSingle` に 2 年度以上 1 者応札が続く事業が載る。事業側からは `get_project_recipients` で支出先ごとの契約方式・応札者数（`applicants` が 1 なら 1 者応札）・落札率を見る。
- **「この基金は余っていないか」**: `search_funds` → `get_fund`。残高（`balance`）と同じ年度の支出（`expense`）、国庫返納（`returned`）、各年度の `years[].ownership` と算定根拠（`ownershipBasis`）、終了予定日を見る。
- **「来年度はいくら要求しているか」** は `get_budget_request` の `projectRequest.amountYen`（事業全体、円）を使い、`projectRequest.requestedFY` と `status` を併記する。記載ありは `reported`（0円を含む）。空欄・前年度行なし・未確認は `null`。`items[].rsNextRequestYen` は `rsNextRequestFY` 年度の科目別内訳、`items[].requestYen` は複数事業で共有し得る目全体の通常要求額。科目が未照合でも要求額が存在する場合がある。

## 答え方の注意

- 事業名は正式名で引用し、事業 ID（pid）を添える（同名の事業が複数の府省にある）。
- 執行額が予算より小さいことは珍しくない（繰越・不用）。乖離の理由を決めつけない。
- AI 評価の点数だけで良し悪しを断定しない。「公開資料に基づく試行の評価では」と前置きする。
- データに無いもの（地方自治体の予算、個別の契約書の中身、2022 年度以前の支出先）は無いと言う。自治体の配分は姉妹サイトの対象で、このサーバーでは引けない。
