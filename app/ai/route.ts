/**
 * GET /ai — 利用者が自分の AI（ChatGPT・Claude など）に URL を貼って分析を頼むときに、
 * AI が最初に読む案内ページ。人向けの画面からはリンクしない。
 *
 * AI が URL をそのまま開けるよう、すべて絶対 URL で書く（ホストはリクエスト元に合わせる）。
 * 例の URL は実際に開ける形で載せる（AI によっては、ページに書かれた URL しか開けないため）。
 */
import { ATTRIBUTION_TEXT } from '@/app/lib/product';

export const dynamic = 'force-dynamic';

function guide(base: string): string {
  const q = (s: string) => encodeURIComponent(s);
  return `# 政府予算ビュー：AI 向けの案内

この案内は要約せずに全文を読んでください。お使いの道具がページを要約して返す場合は、curl などで直接取得できるなら、この URL（${base}/ai。${base}/llms.txt も同じ内容）を取得し直してから調べてください。

このページは、利用者に頼まれて「政府予算ビュー」（${base}）のデータで国の予算を調べる AI のための案内です。
データは JSON の API で取れます。認証は不要です。下の手順で調べ、最後の「答え方」に従って答えてください。

## データの約束事（必ず守ってください）

- 金額はすべて **1円単位** です（千円単位ではありません）。答えるときは「億円」「兆円」に直してください。
- 対象は **行政事業レビューの対象事業**（約5,000事業）です。国の予算全体の約27%で、国債費・地方交付税・年金の給付などは含みません。
- \`year\` パラメータは行政事業レビューの **シートの年** です。\`year=2025\` は「2024年度の予算と執行」、\`year=2024\` は「2023年度の予算と執行」を表します。答えるときは必ず「〇〇年度」（予算の年度）で書いてください。
- 支出先の「その他」（支出先名がそのまま「その他」と報告されたもの）と「その他の支出先」（表示件数の制限でまとめた集計）は別物です。
- 同じ支出先が1つの事業の中に何度も出ることがあります。金額は足し合わせて扱ってください。

## 調べ方

### 1. 事業を探す（キーワード検索）

${base}/api/search/projects?q={キーワード}&year=2025

- 事業名を部分一致で探します。\`scope=details\` を付けると、事業の目的や概要の文章も対象にします。
- 結果の \`pid\` が事業の ID です。\`budgetAmount\`（予算額）、\`execAmount\`（執行額）が入っています。
- 例：花粉の事業を探す → ${base}/api/search/projects?q=${q('花粉')}&year=2025
- 例：子育ての事業を目的の文章まで含めて探す → ${base}/api/search/projects?q=${q('子育て')}&year=2025&scope=details

### 2. 予算の推移を見る（年度ごと）

${base}/api/project-budget-history/{pid}

- 年度ごとの \`initialBudget\`（当初予算）、\`totalBudget\`（その年度に使える予算。補正予算と前年度からの繰越を含む）、\`executedAmount\`（実際に使った額。まだ決まっていない年度は null）が入っています。
- 例：${base}/api/project-budget-history/20868

### 3. 事業の中身を見る

${base}/api/project-details/{pid}?year=2025

- 事業の目的、現状の課題、概要などの文章が入っています。「なぜ予算が増えたのか」などを調べるときに読んでください。
- 例：${base}/api/project-details/20868?year=2025

### 4. お金の流れ（支出先・再委託）を見る

${base}/api/subcontracts/{pid}?year=2025

- 例：${base}/api/subcontracts/20868?year=2025

### 5. 支出先（会社・団体）を探す

${base}/api/search/recipients?q={名前}&year=2025

- 結果の \`key\` で、その支出先の詳細（${base}/api/recipients/{key}?year=2025）が取れます。

### 6. 契約の中身の言葉で支出を探す

${base}/api/search/spending?q={キーワード}&year=2025

- 支出先の役割や契約の概要の文章を対象に探します。

## 全体を集計したいとき（府省別・分野別・年度別）

「府省ごとの合計」「いちばん大きい分野」「〇〇の予算の推移」のような全体を見る問いは、事業を1件ずつ調べずに、集計 API を1回呼んでください。数十行（数KB）で返ります。

${base}/api/stats?year=2025&by={ministry|category|fiscal_year}

- \`by=ministry\`：府省ごと。\`by=category\`：分野ごと。各行に \`budgetAmount\`（予算額＝歳出予算現額）、\`execAmount\`（執行額）、\`projectCount\`（事業数）と、全行の合計 \`total\` が入っています。
- \`by=fiscal_year\`：予算の年度ごとの推移。各行に \`initialBudget\`（当初予算）、\`totalBudget\`（補正・繰越を含む使える予算）、\`executedAmount\`（執行額。未確定の年度は null）が入っています（上の「2. 予算の推移を見る」と同じ定義）。2025年版シートに載っている事業だけの合計なので、古い年度ほど小さく出ます。
- \`q={キーワード}\` を付けると、その言葉に一致する事業だけを集計します（「1. 事業を探す」と同じ一致の仕方。\`scope=details\` も使えます）。
- 分野（\`category\`）は政府の公式分類ではなく、政府予算ビュー独自の32分類です。答えるときはそう書き添えてください。
- 割合・順位・増減率は、返ってきた行から計算してください。応答の \`meta\` に、対象や各列の意味が書いてあります。
- 例：府省ごとの予算と執行額（2024年度） → ${base}/api/stats?year=2025&by=ministry
- 例：分野ごとの予算（2024年度） → ${base}/api/stats?year=2025&by=category
- 例：花粉の事業の予算の推移 → ${base}/api/stats?year=2025&by=fiscal_year&q=${q('花粉')}

府省×分野のような組み合わせや、支出先（会社・団体）ごとの集計など、上で足りない分析をしたいときは、利用者に「MCP の追加」か「リポジトリを手元に複製して Claude Code や Codex で分析する」方法を勧めてください。
- MCP の接続先：${base}/api/mcp
- リポジトリ：https://github.com/team-mirai-volunteer/rs-vis

## 答え方

- 数字には、どの API のどの値かが分かるように出典を付けてください。
- 利用者が自分で確かめられるよう、事業ごとにサイトの画面へのリンクを付けてください：${base}/subcontracts/{pid}?year=2025
- **データから分かること** と **データからは分からないこと**（検索で拾えていない事業がありうる、など）を分けて書いてください。
- グラフを頼まれたら、使った数字の表も一緒に示してください。
- 出典は「${ATTRIBUTION_TEXT}」と書いてください。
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
