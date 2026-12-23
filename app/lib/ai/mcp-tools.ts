/**
 * MCP サーバー（/api/mcp）に公開するツールのカタログ。
 *
 * チャットのエージェント（chat-core.ts）と同じ `TOOLS` を元にし（会話を終える submit_result・navigate_page は除く）、会話の文脈で決まっていた年度を
 * 明示の引数 `year` に変えて公開する。確定用の `submit_result` は会話を終えるための道具なので出さない。
 * 実行は chat-core の `executeToolCall`（検証込み）に委ね、ここは定義（名前・説明・JSON Schema）だけを持つ Pure 層。
 *
 * 集計と個別事業の予算推移は MCP 専用に定義し、/api/mcp が REST と共通のローダを呼ぶ。
 */
import { SANKEY_QUERY_DEFAULTS } from '@/app/lib/sankey-query';
import { SUPPORTED_YEARS, type SupportedYear } from '@/types/rs-year';
import { ACTION_TOOL_NAMES, SANKEY_QUERY_DESCRIPTION, TOOLS } from '@/app/lib/ai/chat-core';
import { ATTRIBUTION_TEXT } from '@/app/lib/product';
import { STATS_BY } from '@/app/lib/stats';
import { LATEST_ACTUAL_FISCAL_YEAR, LATEST_SHEET_YEAR, RS_COVERAGE_NOTE, RS_EDITION_NOTE } from '@/app/lib/rs-fiscal-year';

/** MCP クライアントへ送る 1 ツールの定義（JSON Schema はそのまま inputSchema として渡す） */
export interface McpToolSpec {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** RS のシート年度を受け取るツールだけで year を共通検証する。 */
  usesSheetYear: boolean;
}

const YEAR_DESCRIPTION =
  `RS（行政事業レビュー）のシート年度。${SUPPORTED_YEARS.map(y => `"${y}"`).join('・')}。` +
  `シート年度 N には N-1 年度の執行・支出先が載る。最新の${LATEST_ACTUAL_FISCAL_YEAR}年度実績は "${LATEST_SHEET_YEAR}" を指定。省略時は "${SANKEY_QUERY_DEFAULTS.year}"`;

/** MCP サーバーの instructions（クライアントの LLM に最初に渡す使い方とデータの約束事） */
export const MCP_INSTRUCTIONS = [
  '日本の国の予算・行政事業レビュー（RS）のデータを引くツール群です。',
  'RS の金額は 1 円単位です。search_tax_expenditures の amountThousandYen は千円単位です。',
  '支出先名「その他」は公開データ側の記載で、「その他の支出先」は上位 N 件以外の集計です。別物として扱ってください。',
  'RS の year はシート年度で、N 年版のシートには N-1 年度の執行・支出先が載ります。search_tax_expenditures の year は租税特別措置の適用年度です。',
  'year・baseYear・compareYear と事業ID（pid・pids の各要素）は数字の文字列で渡してください。例 {"q":"花粉","year":"2025"}。対応する年版は各ツールの入力定義で確認してください。',
  `RS の最新の実績には year="${LATEST_SHEET_YEAR}" を明示してください。省略時は "${SANKEY_QUERY_DEFAULTS.year}" です。get_stats の by=fiscal_year は year にかかわらず、終了事業を含むよう年度ごとに年版を選びます。`,
  RS_COVERAGE_NOTE,
  RS_EDITION_NOTE,
  '成果目標と実績は get_project_indicators で確認してください。各指標の単位と年度別の値を使い、未記載とゼロを区別してください。',
  '1事業の年度別の予算・補正・繰越・執行は get_project_budget_history に事業IDを渡して確認します。前年度からの繰越額を当年度の補正予算に含めないでください。',
  'get_budget_request の事業要求額は projectRequest.amountYen と status で確認します。目全体の額と分け、空欄や科目の不一致から要求なしと判断しないでください。',
  'AI 評価は独自基準による試行です。評価一覧の総合点は overallScore、報告書の品質指標は totalScore です。政府の公式評価ではありません。scoredFindingWithheld は点数に含まれる所見の一部を保留中です。',
  `回答で数字を示すときは「${ATTRIBUTION_TEXT}」と出典を明記してください。`,
  '進め方: search_projects / search_recipients で候補を探し、get_project_detail・get_subcontract_chain・get_quality_scores で深掘りし、条件が固まったら run_sankey_query で件数・金額を確かめます。',
  '府省が定めた施策（政策体系）の単位で見るときは search_rs_policies → get_rs_policy。複数の施策に属する事業は各施策に全額を数えているので、施策ごとの金額は足し合わせないでください。',
  '府省ごと・分野ごとの合計や、キーワードで絞った事業の予算の推移のような全体を見る問いは、get_stats で1回で集計できます（割合・順位・増減率は返ってきた行から計算してください）。',
].join('\n');

/** JSON Schema に `year` を足して返す（元の定義は変更しない） */
function withYear(parameters: Record<string, unknown>): Record<string, unknown> {
  const properties = (parameters.properties ?? {}) as Record<string, unknown>;
  return {
    ...parameters,
    properties: { ...properties, year: { type: 'string', enum: [...SUPPORTED_YEARS], description: YEAR_DESCRIPTION } },
  };
}

/** MCP 専用の集計ツール名（/api/stats と同じ集計。実行は /api/mcp が直接行う） */
export const STATS_TOOL_NAME = 'get_stats';
export const BUDGET_HISTORY_TOOL_NAME = 'get_project_budget_history';

const BUDGET_HISTORY_TOOL: McpToolSpec = {
  name: BUDGET_HISTORY_TOOL_NAME,
  usesSheetYear: false,
  description:
    '事業IDから事業名、予算年度ごとの当初予算・補正予算・前年度からの繰越し・予備費等・歳出予算現額・執行額・翌年度への繰越し・翌年度要求額、項目の定義と出典を返す。' +
    '常に最新年版を使い、掲載がない事業の旧版は previousEdition に分ける。1円単位。空欄・未収録・未確定は null。',
  inputSchema: {
    type: 'object',
    properties: { pid: { type: 'string', pattern: '^[0-9]{1,8}$', description: 'search_projects が返す事業ID' } },
    required: ['pid'],
    additionalProperties: false,
  },
};

const STATS_TOOL: McpToolSpec = {
  name: STATS_TOOL_NAME,
  usesSheetYear: true,
  description:
    '全事業（または q で絞った事業）を決まった切り口で集計する。by=ministry は府省別、by=category は分野別' +
    '（政府予算ビュー独自の政策類型32分類で、政府の公式分類ではない）で、各行に budgetAmount（歳出予算現額）・execAmount（執行額）・projectCount と、' +
    '全行の合計 total を返す。by=fiscal_year は年度ごとに initialBudget（当初）・supplementaryBudget（補正）・carryoverFromPrevious（前年度からの繰越し）・' +
    'reserveFund（予備費等）・totalBudget（歳出予算現額）・executedAmount（執行額）・carryoverToNext（翌年度への繰越し）・projectCount を返す。' +
    '列ごとに記載額を合計し、全件未記載なら null。年度別では year の指定にかかわらず各年度の翌年版で検索・集計する。初期の年度には最古の収録版、当年度の予算には最新版を使う。出典は各行の sheetYear と meta.sources を確認する。' +
    `金額は1円単位。${RS_COVERAGE_NOTE}割合・順位・増減率は返した行から計算すること。`,
  inputSchema: withYear({
    type: 'object',
    properties: {
      by: { type: 'string', enum: [...STATS_BY], description: '集計の切り口。ministry=府省別、category=分野別、fiscal_year=年度別の推移' },
      q: { type: 'string', description: '任意。キーワードで事業を絞ってから集計する（search_projects と同じ一致の仕方）。例: "花粉"' },
      scope: { type: 'string', enum: ['name', 'details'], description: 'q の対象。name（既定）=事業名のみ、details=事業名＋目的・概要の文章' },
    },
    required: ['by'],
  }),
};

/** executeToolCall が呼び出し元の年版を使うツールだけ。複数年・固定年や独自の適用年度を除く。 */
const SHEET_YEAR_TOOLS = new Set([
  'run_sankey_query', 'search_projects', 'search_recipients', 'search_spending',
  'get_project_detail', 'get_project_indicators', 'get_quality_scores', 'get_recipient_detail',
  'get_subcontract_chain', 'get_highlights', 'get_project_recipients', 'search_rs_policies', 'get_rs_policy',
]);

export const MCP_TOOLS: readonly McpToolSpec[] = [
  ...TOOLS
    .filter(t => !ACTION_TOOL_NAMES.includes(t.function.name))
    .map(({ function: fn }) => {
      const usesSheetYear = SHEET_YEAR_TOOLS.has(fn.name);
      return {
        name: fn.name,
        description: fn.name === 'run_sankey_query' ? SANKEY_QUERY_DESCRIPTION : fn.description,
        inputSchema: usesSheetYear ? withYear(fn.parameters) : { ...fn.parameters, additionalProperties: false },
        usesSheetYear,
      };
    }),
  STATS_TOOL,
  BUDGET_HISTORY_TOOL,
];

/** 引数の year を取り出し、無ければ既定年度にする（未対応の値はエラー文を返す） */
export function resolveToolYear(args: Record<string, unknown>): { year: SupportedYear } | { error: string } {
  const raw = args.year;
  if (raw === undefined || raw === null || raw === '') return { year: SANKEY_QUERY_DEFAULTS.year };
  if (typeof raw === 'string' && (SUPPORTED_YEARS as readonly string[]).includes(raw)) return { year: raw as SupportedYear };
  return { error: `year は ${SUPPORTED_YEARS.map(y => `"${y}"`).join('・')} のいずれかで指定してください（受領値: ${String(raw)}）` };
}
