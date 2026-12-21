# 「自分で分析する」公開前の初回点検　2026年12月20日

> **この文書は修正前の比較記録です。** 修正後の数値・検査結果と公開前に残る確認は[公開候補の再点検](20261220-release-readiness.md)を参照してください。

> **点検後の修正（ローカル）**　以下の表は修正前の記録。年度別集計は[予算年度ごとに参照版を選ぶ方式](../api-guide.md#get-apistats)に変更した。手元で「花粉」を検索すると2021年度1億700万円、2022年度1億900万円、2023年度1億500万円が再現する。2024〜2026年版のいずれかで検索に一致したのは6事業、集計対象の年度に金額のある事業は4件。各行の `sheetYear` と `meta.sources` を確認する。公開後の確認には下記の旧候補の3事業を基準にしない。

**初回の公開判断は要修正。** 既存のMCPツールはすべて残り、案内の主要なAPIも動く。ただし、予算0円の件数、補正予算の作例、配布スキルの単位と支出先の手順は、案内どおりに使うと誤った答えや取得失敗につながる。手元の接続修正もまだ `origin/dev` に入っていない。

## 比較した版

[自分で分析する #77](https://github.com/team-mirai-volunteer/rs-vis/pull/77)、[集計 #85](https://github.com/team-mirai-volunteer/rs-vis/pull/85)、[補正予算の作例 #76](https://github.com/team-mirai-volunteer/rs-vis/pull/76)、[AI向け案内と絶対URLの変更](https://github.com/team-mirai-volunteer/rs-vis/commit/b53657b) を起点に、関連する既存の仕様書と配布物も調べた。以下は利用時の差異で、各変更の作者への帰属を示すものではない。

| 点検項目 | [現行本番](https://rs-vis.team-mir.ai/analyze) | `origin/dev` | 手元の公開候補 |
|---|---|---|---|
| 比較基準 | `origin/main` は `06c2294` | `d82d646` | 同じコミット＋点検開始時の未コミット差分 |
| MCPツール数 | 19 | 23 | 23 |
| `readOnlyHint: true` | 0/19 | 0/23 | 23/23 |
| 租税特別措置に `year="2023"` | 入力エラー | 入力エラー | 2023年度 |
| 同じ検索に `year="2025"` | 2024年度を返す | 2024年度を返す | 対応外としてエラー |
| `search_recipients` → 法人番号なしの詳細 | 検索にキーがなく名称で失敗 | 同左 | 応答の `key` で成功 |
| `run_sankey_query` の次の操作 | 存在しない `submit_result` を案内 | 同左 | 誤案内なし |
| 概算要求「ガバメントAI」「ガバメントクラウド」 | 旧年度のため比較外 | いずれも明細0件、見出し情報なし | 明細0件に加え各1見出しと直下行 |
| 「花粉」の年度別集計 | 2025年版、5事業 | 2026年版、3事業 | 2026年版、3事業 |

本番欄は実際の公開URLで測定した。稼働中のデプロイのコミットIDは断定していない。ほかの2列はそれぞれ独立したディレクトリに展開し、クリーンインストールと本番用ビルド後、`next start` で測定した。Vercelのプレビュー環境は使っていない。

## 公開前に直す項目

### 1. 予算0円を指定すると未記載が含まれる

MCPの `run_sankey_query` に次の引数を渡すと、`origin/dev` と手元の両方で `summary.projects.count = 285` になる。

```json
{"year":"2026","query":{"filter":{"budget":{"min":0,"max":0}}}}
```

[公式2026年版の2-1](https://rssystem.go.jp/download-csv/2026)で2025年度の「計（一般会計・特別会計歳出予算現額合計）」を事業IDごとに照合した。複数会計に同じ合計があれば1回だけ数えた。

| 母集団 | 正額 | 明記された0円 | 空欄 | 年度行なし | 合計 |
|---|---:|---:|---:|---:|---:|
| 全事業 | 4,742 | 91 | 487 | 506 | 5,826 |
| 図で予算値が0 | 0 | 91 | 487 | 506 | 1,084 |
| そのうち支出先へつながる事業 | 0 | 13 | 247 | 25 | 285 |

[絞り込みと集計](../../app/lib/sankey-query.ts) の380行付近で図の数値を比較し、401〜415行で支出先への線が残らない事業を除外する。MCPの件数とこの条件で再構成した件数が一致した。これは支出先のある事業に限る条件で、全事業の「予算0円」を数える方法には使えない。現行本番でも2025年版で288件中、現在取得できる同年版の原票に0円の記載があるのは42件。同年版内にも後述の取得時期による差がある。

- 事業ID 11の原票では予算が空欄、執行額が246,336,727円。`get_project_detail`、`get_quality_scores`、`get_stats`、予算推移は予算が `null`。事業検索RESTは `0` と `budgetAmountStatus="blank"` の組。`run_sankey_query` の上位事業と [委託構造API](../../app/api/subcontracts/%5BprojectId%5D/route.ts) は `budget: 0` を返し、記載状態を区別できない。
- **対処**　[金額の状態](../../app/lib/api/quality-scores-loader.ts)を予算の範囲判定・上位事業・委託構造APIにも適用する。図の線幅用の0と公表額を分ける。既存の数値型を保つ場合は状態を返し、集計から未記載を除く。支出先がある事業に限る場合はその条件を応答とスキルに明記する。
- **合格条件**　予算0円は全事業なら91件、支出先がある事業に限るなら13件。どちらでもID 11は除外され、執行額は変わらない。2026年版の予算100億円以上は621件のまま。

### 2. 補正予算の作例がリンク先の原票・評価と一致しない

[公開作例](https://rs-vis.team-mir.ai/examples/supplementary-budget) は個人による分析で、[静的HTML](../../public/examples/supplementary-budget/index.html) の565〜592、668〜671、716、819〜853行付近に数字と説明が固定されている。本番と候補の双方に残る。

**問い2の執行ゼロ。** 2024年度の補正が正額で予算現額に等しく、当初・繰越・予備費等が空欄または0の294件を再集計した。9月取得版はリポジトリ同梱の5,794事業の推移と一致した。

| 2025年版2-1の取得版 | 執行額が明記された0円 | 空欄 | 正額 | 0円明記の事業の補正予算合計 |
|---|---:|---:|---:|---:|
| 9月取得版 | 181 | 0 | 113 | 約5,322億円 |
| [今回の公式リンク先](https://rssystem.go.jp/download-csv/2025) | 95 | 86 | 113 | 約3,382億円 |

作例の「6割」「181事業」は9月取得版で再現できる。現行ZIPで空欄の86件を支払いゼロと断定できない。作例が挙げる73事業の当初予算も、5年すべて明記された0円は9月取得版で61件、現行ZIPで4件。後者の365事業年度は0円86、空欄267、行なし12だった。

- **対処**　取得日とハッシュを併記し、作例の取得版と現在のリンク先の相違を明記する。現在の値で更新する場合は0円・未記載・年度行なしを図と本文で分ける。「5年間ゼロ」は「確認できた年度に当初予算の正額の記載がなく、補正予算が4年以上」に改める。旧版での再現性と現時点で確認できる事実を分け、結論も確認する。
- 9月取得版のSHA-256は `6540aa6a8902a061656233c4888e164b3596e9592a86cde4df9d1afe6064d1b6`、今回の公式ZIPは `b75aa23477677ed30d06b45495e9e269797f628521e78a93765a1206e689a67f`。現在の配布先は[公式リンク一覧](../../public/rs-csv-links.json)のハッシュと一致した。

**問い3のAI評価。** 作例から実際に開く2024年度実績の詳細画面で、掲載6件すべての「検証可能性」が異なった。数値は10点満点で小数第1位表示。

| 事業ID | 20916 | 20908 | 20829 | 20955 | 20735 | 20495 |
|---|---:|---:|---:|---:|---:|---:|
| 作例 | 2.0 | 2.7 | 2.7 | 1.7 | 1.3 | 1.3 |
| 詳細画面 | 8.0 | 4.0 | 4.7 | 3.0 | 2.0 | 2.3 |
| 現行で指摘を保留 | － | 該当 | 該当 | 該当 | 該当 | － |

- 「4点以下の割合が約1.6倍」は、開始年度が2024年度以降の新設事業を作例の条件で抽出すると、当初のみ60/166件、補正のみ150/261件で再現できた。ただし計427件中201件に再確認の印がある。倍率の再現だけで個別の指摘を裏付けることはできない。
- **対処**　特に旧指摘が表示され続ける4件は、確認まで表示を保留する。再掲載時は同じ評価版・対象年で事例を選び直し、集計と文章を一緒に検証する。確認には `/api/quality-scores/20916?year=2025&full=1` のように詳細を使い、`evidenceReadiness` と `outcomeReview` を確認する。MCPの `get_quality_scores` だけではこの値と保留を確認できない。

### 3. 配布スキルとAPIガイドを実際の返り値に合わせる

| 場所 | 確認した差 | 変更と確認方法 |
|---|---|---|
| [配布スキル](../../skills/rs-vis-data/SKILL.md) 26〜28、75、102行と [AI案内](../../app/ai/route.ts) 冒頭 | 「すべて1円単位」には例外がある。`search_tax_expenditures` の `amountThousandYen` は千円。研究開発税制の2024年度の値は `1006889450` | RSの円と租税特別措置の千円を分け、後者は1,000倍して円に換算する。`year` はこのツールでは適用年度。 |
| 配布スキル28行と作例670行 | 「国全体の約27%」は年版・分母・重複処理が不明。スキルの「年金給付を含まない」は基礎年金給付の検索結果と矛盾 | 「行政事業レビューシート掲載事業。国の予算全体とは異なる」に統一する。 |
| 配布スキル63、119行 | 法人番号がない場合に名称を渡す手順は手元でも失敗 | `year="2025"` で「協議会」を検索し、同じ年版で `items[].key` をそのまま渡す。「品川駅・田町駅周辺地域都市再生緊急整備協議会」の詳細取得で確認する。 |
| 配布スキル62行と [API仕様](../api-guide.md) 328行 | `get_quality_scores` には推奨判断がなく、`get_project_detail` に支出先上位もない | 返す項目だけを列挙する。支出先一覧は `get_project_recipients` を呼ぶ。 |
| [README](../../README.md) 122行、API仕様、配布スキル | 手元のMCPは23ツール。READMEは18、仕様表は21、スキルは20。現行本番のZIPには `get_stats` 自体も載っていない | 仕様表に `search_rs_policies`、`get_rs_policy` を追加。スキルにはその2つと `get_project_indicators` を追加。ZIPと `tools/list` を突き合わせる。 |
| [MCPの入力定義](../../app/lib/ai/mcp-tools.ts) 98〜106行 | `search_funds`、`get_fund`、`get_vendor`、`get_budget_request`、`search_budget_requests`、`estimate_tax_burden`、`compare_years` に無効な共通 `year` が付いている | [実行処理](../../app/lib/ai/chat-core.ts) 904〜957行でこの値を参照しない。代表入力で2024と2026の応答が同一。対象年を説明し、入力定義から不要な年度を外す。年度比較は `baseYear` と `compareYear` を案内する。 |

[API仕様](../api-guide.md)の15、253、265、277、289行に残る以下のGETは本番・手元ともに **404**。以前から残っていた記述で、今回の更新による廃止ではない。現役の仕様から外し、必要なら移行先を明記する。

- `/api/sankey`
- `/api/entities`、`/api/entities-v2`、`/api/entity-labels-csv`
- `/api/map/globe`、`/api/map/circuit`、`/api/map/treemap`

`GET /api/sankey/mof-overview` と `POST /api/sankey/matches` は稼働している。用途が異なるため、旧URLをまとめて転送しない。

## 既存利用者に伝える変更

### 同じ年度指定でも「花粉」の推移が変わる

[本番の確認用URL](https://rs-vis.team-mir.ai/api/stats?year=2025&by=fiscal_year&q=%E8%8A%B1%E7%B2%89) とMCPの `get_stats` に `{"year":"2025","by":"fiscal_year","q":"花粉"}` を指定した。年度別だけは [最新年版を参照する仕様](../../app/lib/api/stats-loader.ts) で、旧版を固定できない。府省別・分野別で2025年版を指定した場合は本番と同じ行・合計になった。

| 予算現額（円） | 2021年度 | 2022年度 | 2023年度 | 2024年度 | 2025年度 | 2026年度 |
|---|---:|---:|---:|---:|---:|---:|
| 本番、2025年版 | 107,000,000 | 109,000,000 | 105,000,000 | 11,711,642,580 | 11,184,511,911 | 行なし |
| 候補、2026年版 | 行なし | 行なし | 15,000,000 | 11,706,540,580 | 11,184,511,911 | 5,895,995,000 |

- [答えの例](../../app/analyze/page.tsx) は2025年版と明示しており、その版で数字は再現できる。候補の標準質問で同じ図にはならない。2026年度の執行額は未確定。行なしも `null` も0として描かない。例を最新版に更新するか、旧版を使う手順と新旧の違いを併記する。固定版の指定を追加するなら、既存の既定動作を保つ。
- [個別の予算推移](../../app/lib/api/budget-history-loader.ts) は旧版の5,794事業のうち544件が `points: []` となり、`previousEdition.points` にのみ残る。ID 3352は5行から0行＋旧版5行に変化。`?year=2025` は固定指定にならない。旧版を使うときは年版を明記し、2版を合算しない。ID 20868の2024年度当初予算は `0` から `null` に変化する。
- 事業検索と府省別・分野別の集計は省略時に2024年版（2023年度実績）。最新の2025年度実績には `year=2026` を指定。評価一覧のRESTは `sheetYear=2026` を使う。ここで `year=2026` を指定すると要求年度になる。`/ai?v=…` は案内のキャッシュを更新するための指定で、データを固定しない。

### Web版ChatGPTとClaudeでの使い方

- 「ChatGPTで試す」で渡すのは `/ai` を参照する依頼文。MCPの利用には[Web版のカスタムMCP接続手順](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)に沿った登録が別途必要。公開後は既存の接続も必要に応じてツール一覧を更新し、`search_projects` と `get_stats` を呼べるか確認する。[読み取り専用の注釈](https://developers.openai.com/api/docs/guides/custom-mcp-server)は手元にのみ入っている。OpenAIの仕様では注釈のないツールが書き込み操作として扱われる。
- [OpenAIのクローラー仕様](https://developers.openai.com/api/docs/bots)では `OAI-SearchBot` は検索用。候補の案内にあるAPI例10本をrobots規則に照らすと本番・`origin/dev` は0本、手元は9本許可。残る概算要求の明細検索は原文を含むため対象外。`ChatGPT-User` は10本許可。これは許可規則の確認で、実際の巡回やWeb版での成功を示さない。
- [接続手順](../../app/analyze/content.ts) 117〜130行は、[Claudeのコネクタ](https://support.claude.com/en/articles/11176164-use-connectors-to-extend-claude-s-capabilities)と[スキルのアップロード](https://support.claude.com/en/articles/12512180-use-skills-in-claude)で入口が変わる。`Plugins → Add → Upload plugin` が表示される場合も併記する。
- 同141〜167行の `git clone` 後の例に「最初に `skills/rs-vis-data/SKILL.md` を読んで」と入れる。置き場所が [Codex](https://learn.chatgpt.com/docs/build-skills) の `.agents/skills` や [Claude Code](https://code.claude.com/docs/en/skills) の `.claude/skills` と異なり、起動だけでの自動適用は保証できない。

## 動作を確認できた範囲

- 本番の19ツールは2つの候補の `tools/list` にすべて残った。追加は `get_project_budget_history`、`get_project_indicators`、`search_rs_policies`、`get_rs_policy`。両候補で23ツールすべてに代表入力で `tools/call` が成功した。別の入力での不一致は上記のとおり。
- `/mcp` と `/api/mcp` は3環境で初期化、一覧、検索が成功。隔離設定のClaude Codeでも接続を確認。手元の `get_stats` と `/api/stats` は3年版×3集計方法で行と合計が一致。`POST /api/sankey/matches` のNTTデータの再委託を含む例もMCPと同じ122件。
- `/developers` は `/analyze` に308転送。`/ai` と `/llms.txt` は同一。現行案内の具体的なGET例8本は3環境、更新後の10本は両候補ですべて200。配布ZIPの `rs-vis-data/SKILL.md` はそれぞれのソースと一致。
- Chromiumで候補の画面幅390pxと1,390pxを確認。編集後の質問、コピー、ChatGPT・Claudeへのリンクの依頼文は一致。スキルの5種類の画面リンクから対象事業や絞り込みを復元できた。作例に出てくる104事業（3つの一覧の重複を除く）も存在した。
- [RSの公式リンク一覧](../../public/rs-csv-links.json)の全45件でZIPと展開後CSVのSHA-256が一致。2027年度概算要求の加工ファイルは53,563行で `rawQuote` を含まない。
- 2つの候補とも `npm ci`、`npm run build`、`npm run check-traces` が成功。データを同梱する102関数で違反なし。Windows、Node.js 23.11.0で一部開発依存のエンジン警告あり。手元の関連7テストファイルで66件成功。

## 再確認手順

[点検スクリプト](../../tools/audit-analysis-guide.py) はPython 3.10以上の標準ライブラリを使う。引数なしではリポジトリだけを読む。`--base-url` を指定すると公開GETと読み取り専用のMCP呼び出しを行う。公式ZIPはそれぞれの年版の「2-1 予算・執行サマリ」を指定する。例のURLとファイル名は検証先に合わせる。

```powershell
python -X utf8 tools/audit-analysis-guide.py
python -X utf8 tools/audit-analysis-guide.py --base-url http://localhost:3000 --official-zip .\rs-2025-2-1.zip --official-2026-zip .\rs-2026-2-1.zip
node --import tsx --test tests/ai-access.test.ts tests/analyze-content.test.ts tests/api-links.test.ts tests/stats.test.ts tests/mcp-tools.test.ts tests/data-sources.test.ts tests/tool-shaping-secondary.test.ts
```

`local_examples` と `local_zero_2026` は手元のファイル、`site` は指定先の応答。結果は観測値で、正常終了は公開可能の判定を意味しない。初回の全23ツールの呼び出し、ブラウザ、旧URL、45件のハッシュ照合はスクリプトとは別に実施した。再点検では `--check` を追加し、`--base-url` と併用すると全23ツールと年度別集計も検査できる。

1. 公開するコミットで再ビルドし、表の手元の修正がすべて入っていることを確認する。上記の未記載、配布スキル、作例の合格条件を再確認する。
2. 公開後は同じコマンドの `--base-url` を `https://rs-vis.team-mir.ai` に変え、`tools`、`read_only`、`recipient_without_number`、`tax_2023`、`tax_2025`、`zero_budget`、`budget_11` を確認する。
3. Web版ChatGPTとClaudeでは、依頼文を渡す経路とMCPを選択する経路を別々に試す。後者は「事業名に花粉を含む事業の年度別の予算現額を出して」と依頼し、ツール履歴、2021〜2026年度の値、年版ごとの出典を確認する。2026年版に限った事業検索は3件で、終了事業を含む年度別集計とは対象が異なる。

**検証の限界**　ログイン済みのWeb版ChatGPT・Claudeでの実際のモデル回答、特定モデルで報告された失敗の再現、Vercel本番への反映は未確認。外部AIに依頼文を送信していない。記事の政策判断や法令解釈は点検対象外。
