/**
 * GET /ai — 利用者が自分の AI（ChatGPT・Claude など）に URL を貼って分析を頼むときに、
 * AI が最初に読む案内ページ。人向けの画面からはリンクしない。
 *
 * AI が URL をそのまま開けるよう、すべて絶対 URL で書く（ホストはリクエスト元に合わせる）。
 * 例の URL は実際に開ける形で載せる（AI によっては、ページに書かれた URL しか開けないため）。
 */
import { ATTRIBUTION_TEXT } from '@/app/lib/product';
import { RS_CSV_INDEX_PATH, RS_CSV_SUMMARIES, RS_CSV_TERMS } from '@/app/lib/rs-csv-sources';
import { REQUEST_DOWNLOAD_PATH, REQUESTED_FY } from '@/app/lib/budget-requests';
import { IGOMUNI_URL, REQUEST_INDEX_URL, REQUEST_TERMS_PATH } from '@/app/lib/budget-request-sources';
import { LATEST_SHEET_YEAR, RS_COVERAGE_NOTE, fiscalYear } from '@/app/lib/rs-fiscal-year';
import { DEFAULT_API_SHEET_YEAR, SUPPORTED_YEARS } from '@/types/rs-year';

export const dynamic = 'force-dynamic';

function guide(base: string): string {
  const q = (s: string) => encodeURIComponent(s);
  const year = LATEST_SHEET_YEAR;
  const fiscal = fiscalYear(year);
  return `# 政府予算ビュー：AI 向けの案内

この案内は要約せずに全文を読んでください。お使いの道具がページを要約して返す場合は、curl などで直接取得できるなら、この URL（${base}/ai。${base}/llms.txt も同じ内容）を取得し直してください。

## 要点（要約するときも、この6つは残してください）
1. このサイトの API と加工データの金額は **1円単位** です（千円単位ではありません）。原資料は単位を確認し、答えるときは「億円」「兆円」に直してください。
2. \`year\` はシートの年です。**\`year=${year}\` は${fiscal}年度**、\`year=2025\` は2024年度の実績です（対応は ${SUPPORTED_YEARS.join('・')}）。事業検索や府省別・分野別の集計で省略すると \`year=${DEFAULT_API_SHEET_YEAR}\`（${fiscalYear(DEFAULT_API_SHEET_YEAR)}年度実績）になります。最新の実績には \`year=${year}\` を指定し、答えは「〇〇年度」と書いてください。
3. 推移・合計・府省別・分野別は、事業を1件ずつ調べずに、まず集計 API を1回呼んでください：${base}/api/stats?year=${year}&by=fiscal_year&q=${q('花粉')} （\`by\` は ministry・category・fiscal_year）
4. **null は未確定・未報告** です。0 として数えたり、グラフに 0 で描いたりしないでください。
5. 答えには数字ごとの出典（API の値や原資料の URL・年度・列）と確認先（例 ${base}/subcontracts/{pid}?year=${year}）を付け、**データから分かること** と **分からないこと** を分けてください。サイトの RS 集計を使ったときの例は「${ATTRIBUTION_TEXT}」です。公式 CSV を直接集計した場合は公開元と集計者を明記してください。
6. API の応答は JSON で、認証は不要です。応答の \`metadata.notes\`（集計 API は \`meta\`、推移 API は \`notes\`）に読み方が、\`links\` にそのまま開ける絶対 URL が入っています。

このページは、利用者に頼まれて「政府予算ビュー」（${base}）のデータで国の予算を調べる AI のための案内です。以下は詳しい使い方です。

## 調べ方

- **事業を探す**：${base}/api/search/projects?q={キーワード}&year=${year}
  - 事業名の部分一致。\`scope=details\` で目的・概要の文章も対象にします。結果の \`pid\` が事業 ID、\`budgetAmount\` が予算額、\`execAmount\` が執行額です。 金額に対応する Status（例：\`budgetAmountStatus\`）が \`reported\` 以外なら、その値は未記載または未確認です。
  - 例：${base}/api/search/projects?q=${q('花粉')}&year=${year} ／ ${base}/api/search/projects?q=${q('子育て')}&year=${year}&scope=details
- **予算の推移（年度ごと）**：${base}/api/project-budget-history/{pid}
  - 事業名は \`projectName\`、金額は1円単位（\`unit\` は JPY）、項目の定義は \`fields\` にあります。各行の \`fiscalYear\` が予算年度です。MCP では \`get_project_budget_history\` に \`pid\` を渡します。
  - \`totalBudget\`（歳出予算現額）の内訳は \`initialBudget\`（当初予算）、\`supplementaryBudget\`（その年度の補正予算）、\`carryoverFromPrevious\`（前年度からの繰越し）、\`reserveFund\`（予備費等）です。繰越額から元の予算の成立年度や補正の別は特定できません。
  - \`executedAmount\` は執行額、\`carryoverToNext\` は翌年度への繰越しです。どちらも予算現額に加算しません。空欄・未確定・未収録は null、明記された0円は 0 です。2026年版には翌年度への繰越しの列がありません。
  - ${year}年版シートの記載を使います。開始年度より前や未掲載の年度は欠ける場合があります。推移の記載がない ID は \`points\` が空になり、\`notes\` に理由が入ります。 直前の版に推移がある場合は \`previousEdition\` に分けて示します。版をまたいで合計しないでください。
  - 例：${base}/api/project-budget-history/20868
- **事業の中身**：${base}/api/project-details/{pid}?year=${year}
  - 目的・現状の課題・概要の文章。「なぜ予算が増えたか」を調べるときに読んでください。\`oldProjectNumber\`（前のシートでの事業番号）で旧事業とつながります。
  - 例：${base}/api/project-details/20868?year=${year}
- **お金の流れ（支出先・再委託）**：${base}/api/subcontracts/{pid}?year=${year}（例：${base}/api/subcontracts/20868?year=${year}）
- **支出先（会社・団体）を探す**：${base}/api/search/recipients?q={名前}&year=${year}。結果の \`key\` で ${base}/api/recipients/{key}?year=${year} が取れます。
- **契約の中身の言葉で支出を探す**：${base}/api/search/spending?q={キーワード}&year=${year}

## 全体を集計したいとき（府省別・分野別・年度別）

${base}/api/stats?year=${year}&by={ministry|category|fiscal_year}

- 数十行（数KB）で返ります。割合・順位・増減率は返ってきた行から計算してください。応答の \`meta\` に対象や各列の意味があります。
- \`by=ministry\`（府省ごと）・\`by=category\`（分野ごと）：各行に \`budgetAmount\`（予算額＝歳出予算現額）、\`execAmount\`（執行額）、\`projectCount\`（事業数）と、全行の合計 \`total\`。分野は政府の公式分類ではなく政府予算ビュー独自の32分類です（答えるときにそう書き添えてください）。 金額は記載分だけの合計で、全件未記載の列は null です。
- \`by=fiscal_year\`（MCP の \`get_stats\` でも同じ）は、年度ごとに当初・補正・前年度からの繰越し・予備費等・予算現額・執行額・翌年度への繰越しを返します。上の「予算の推移」と同じ名前の列です。記載額のみを合計し、全件未記載の列は null です。複数年度の予算現額を足すと、繰越額が重複する場合があります。
  - \`year\` にかかわらず${year}年版の事業が対象です。該当する事業数は \`meta.matchedProjects\`、推移のある事業数は \`meta.projectsWithHistory\`。掲載のない事業は含まれず、古い年度は小さく出ることがあります。
- \`q={キーワード}\` で、その言葉に一致する事業だけを集計します（事業検索と同じ一致の仕方。\`scope=details\` も使えます）。
- 例：府省ごとの予算と執行額（${fiscal}年度） → ${base}/api/stats?year=${year}&by=ministry
- 例：分野ごとの予算（${fiscal}年度） → ${base}/api/stats?year=${year}&by=category
- 例：花粉の事業の予算の推移 → ${base}/api/stats?year=${year}&by=fiscal_year&q=${q('花粉')}

## 全事業から条件に合う事業を抽出するとき

行政事業レビュー見える化サイト（内閣官房）の「2-1 予算・執行サマリ」は次の公式 ZIP から直接取得できます。JavaScript は不要です。ダウンロードして中の CSV を UTF-8 で読みます。

${RS_CSV_SUMMARIES.map(file => `- ${file.sheetYear}年版 ${file.url}`).join('\n')}

- 作例 ${base}/examples/supplementary-budget は2025年版の2021〜2025年度分を使っています。年版はファイルの版で、各行の年度は「予算年度」です。
- 「当初予算（一般会計・特別会計合計）」「補正予算（一般会計・特別会計合計）」などの合計列は会計ごとに繰り返されます。1つの年版内で「予算事業ID」×「予算年度」ごとに値が一致することを確認し、1回だけ数えます。空欄や行のない年度と、明記された0円は区別します。
- 他の CSV（2-2 予算種別・歳出予算項目など）を含む公式 URL・確認日時・SHA-256 の一覧 ${base}${RS_CSV_INDEX_PATH}
- 公式の更新により本サイトの集計時と版が異なる場合があります。取得できない場合やハッシュが違う場合は一覧の sourcePage で確認してください。利用条件 ${RS_CSV_TERMS}

## ${REQUESTED_FY}年度の概算要求を調べるとき

- 明細検索の例 ${base}/api/budget-requests?fy=${REQUESTED_FY}&q=${q('ガバメントAI')} （空欄の見出しと直下行は headings）
- 抽出した全明細の加工データ（gzip を展開すると JSON） ${base}${REQUEST_DOWNLOAD_PATH}
- records の request が要求額、previousYear が原表の前年度予算額です。valueYen と status を一緒に読みます。成立予算や執行実績と区別し、見出し・小計・総計と内訳を合算しないでください。
- records の documentId を documents の id に照合し、掲載元・原資料の URL と明細の page を示してください。財務省の年度索引から一般会計・特別会計の掲載先もたどれます。 ${REQUEST_INDEX_URL}
- RS 事業と要求書の対応例 ${base}/api/budget-request-links/1 は2025年版シートの項・目を照合した結果です。要求額は複数事業で共有する「目」全体の額です。対応なしは要求なしを意味しません。
- 各府省・機関の明細表をチームみらいが整理・円換算しています。経済産業省と公正取引委員会の抽出元 ${IGOMUNI_URL}
- 再利用時は原資料の表示と掲載元ごとの条件を確認してください。 ${base}${REQUEST_TERMS_PATH}

上記の方法で足りない分析には、MCP（${base}/api/mcp）やリポジトリ（https://github.com/team-mirai-volunteer/rs-vis）を手元に複製して Claude Code や Codex で分析する方法もあります。

## そのほかの約束事

- ${RS_COVERAGE_NOTE}
- 支出先の「その他」（支出先名がそのまま「その他」と報告されたもの）と「その他の支出先」（表示件数の制限でまとめた集計）は別物です。
- 同じ支出先が複数のブロックに出る場合は集計済みの \`totals\` を使い、直接受注と再委託を分けてください。両者を足すと二重計上になります。
- グラフを頼まれたら、使った数字の表も一緒に示してください。
`;
}

export function GET(req: Request) {
  const base = new URL(req.url).origin;
  return new Response(guide(base), {
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Cache-Control': 'public, max-age=300, s-maxage=3600',
    },
  });
}
