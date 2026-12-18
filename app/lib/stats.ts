/**
 * 全体を見る問い（府省別・分野別・年度別）のための集計（Pure 層）。
 * /api/stats と MCP の get_stats が共用する。データの読み込みは app/lib/api/stats-loader.ts。
 *
 * 決まった切り口（by）だけを返す。割合・順位・増減率の計算は呼び出し側（AI）で行う。
 * 集計の単位は事業（品質スコアの1事業1行・事業ごとの予算推移）で、支出先のブロックは見ないため、
 * 同じ支出先が複数ブロックに出ても重複計上されない。
 */
import type { QualityScoreItem } from '@/app/lib/api/quality-scores-loader';
import { reportedAmounts } from '@/app/lib/quality-amounts';
import { POLICY_CATEGORY_LABELS } from '@/app/lib/policy-evaluation';
import { PROJECT_SEARCH_SCOPES, type ProjectSearchScope } from '@/app/lib/search/project-search';
import { DEFAULT_API_SHEET_YEAR, SUPPORTED_YEARS, type SupportedYear } from '@/types/rs-year';
import { RS_COVERAGE_NOTE } from '@/app/lib/rs-fiscal-year';
import type { ProjectBudgetHistoryPoint } from '@/types/project-budget-history';

export const STATS_BY = ['ministry', 'category', 'fiscal_year'] as const;
export type StatsBy = (typeof STATS_BY)[number];

/** q の上限文字数（検索 API と違い一覧を返さないので、極端に長い語だけ弾く） */
const MAX_QUERY_LENGTH = 100;

export interface StatsParams {
  by: StatsBy;
  year: SupportedYear;
  /** 絞り込みのキーワード。空なら全事業 */
  q: string;
  scope: ProjectSearchScope;
}

/** 府省別・分野別の1行 */
export interface StatsGroupRow {
  key: string;
  label: string;
  /** 歳出予算現額（当初予算＋補正＋前年度からの繰越など）の合計。1円単位 */
  budgetAmount: number | null;
  /** 執行額の合計。1円単位 */
  execAmount: number | null;
  projectCount: number;
}

/** 年度別の1行（project-budget-history と同じ定義） */
export interface StatsFiscalYearRow {
  key: string;
  label: string;
  fiscalYear: number;
  /** 当初予算の合計。値のある事業が無ければ null */
  initialBudget: number | null;
  /** その年度に使える予算（補正・前年度繰越を含む）の合計。値のある事業が無ければ null */
  totalBudget: number | null;
  /** 執行額の合計。まだ決まっていない年度は null */
  executedAmount: number | null;
  /** その年度の値（当初・予算現額・執行のいずれか）を持つ事業の数 */
  projectCount: number;
}

export type StatsRow = StatsGroupRow | StatsFiscalYearRow;

const UNCATEGORIZED_KEY = 'uncategorized';
const UNCATEGORIZED_LABEL = '未分類';

/**
 * クエリ文字列・MCP 引数を検証して StatsParams にする。
 * 年度は既存 API と同じシート年度（省略時は既定年度）。
 */
export function parseStatsParams(raw: {
  by?: unknown;
  year?: unknown;
  q?: unknown;
  scope?: unknown;
}): { params: StatsParams } | { error: string } {
  const by = raw.by;
  if (typeof by !== 'string' || !(STATS_BY as readonly string[]).includes(by)) {
    return { error: `by は ${STATS_BY.map(b => `"${b}"`).join('・')} のいずれかを指定してください（受領値: ${String(by ?? '')}）` };
  }
  let year: SupportedYear = DEFAULT_API_SHEET_YEAR;
  if (raw.year !== undefined && raw.year !== null && raw.year !== '') {
    if (typeof raw.year !== 'string' || !(SUPPORTED_YEARS as readonly string[]).includes(raw.year)) {
      return { error: `year は ${SUPPORTED_YEARS.map(y => `"${y}"`).join('・')} のいずれかを指定してください（受領値: ${String(raw.year)}）` };
    }
    year = raw.year as SupportedYear;
  }
  const q = typeof raw.q === 'string' ? raw.q.trim() : '';
  if (q.length > MAX_QUERY_LENGTH) return { error: `q は${MAX_QUERY_LENGTH}文字以内で指定してください` };
  const scopeRaw = raw.scope === undefined || raw.scope === null || raw.scope === '' ? 'name' : raw.scope;
  if (typeof scopeRaw !== 'string' || !PROJECT_SEARCH_SCOPES.includes(scopeRaw as ProjectSearchScope)) {
    return { error: `scope は "name" または "details" を指定してください（受領値: ${String(scopeRaw)}）` };
  }
  return { params: { by: by as StatsBy, year, q, scope: scopeRaw as ProjectSearchScope } };
}

/** 原票に記載のある値だけを足す。記載がなければ、0円と区別して null のままにする。 */
function addAmount(total: number | null, value: number | null): number | null {
  return value === null ? total : (total ?? 0) + value;
}

/** 府省別・分野別の集計。予算額の大きい順に並べる */
export function aggregateByGroup(items: readonly QualityScoreItem[], by: 'ministry' | 'category'): StatsGroupRow[] {
  const rows = new Map<string, StatsGroupRow>();
  for (const item of items) {
    let key: string;
    let label: string;
    if (by === 'ministry') {
      key = item.ministry || '不明';
      label = key;
    } else {
      const id = item.policyCategory ?? null;
      key = id ?? UNCATEGORIZED_KEY;
      label = id ? (POLICY_CATEGORY_LABELS[id] ?? id) : UNCATEGORIZED_LABEL;
    }
    let row = rows.get(key);
    if (!row) {
      row = { key, label, budgetAmount: null, execAmount: null, projectCount: 0 };
      rows.set(key, row);
    }
    const amounts = reportedAmounts(item);
    row.budgetAmount = addAmount(row.budgetAmount, amounts.budgetAmount);
    row.execAmount = addAmount(row.execAmount, amounts.execAmount);
    row.projectCount += 1;
  }
  return [...rows.values()].sort((a, b) =>
    Number(a.budgetAmount === null) - Number(b.budgetAmount === null)
    || (b.budgetAmount ?? 0) - (a.budgetAmount ?? 0) || a.key.localeCompare(b.key),
  );
}

/** 年度別の集計（project-budget-history の値を事業ごとに足す）。年度の古い順 */
export function aggregateByFiscalYear(
  pids: readonly string[],
  history: Readonly<Record<string, readonly ProjectBudgetHistoryPoint[]>>,
): StatsFiscalYearRow[] {
  const rows = new Map<number, StatsFiscalYearRow>();
  for (const pid of pids) {
    for (const p of history[pid] ?? []) {
      if (p.initialBudget === null && p.totalBudget === null && p.executedAmount === null) continue;
      let row = rows.get(p.fiscalYear);
      if (!row) {
        row = {
          key: String(p.fiscalYear),
          label: `${p.fiscalYear}年度`,
          fiscalYear: p.fiscalYear,
          initialBudget: null,
          totalBudget: null,
          executedAmount: null,
          projectCount: 0,
        };
        rows.set(p.fiscalYear, row);
      }
      row.initialBudget = addAmount(row.initialBudget, p.initialBudget);
      row.totalBudget = addAmount(row.totalBudget, p.totalBudget);
      row.executedAmount = addAmount(row.executedAmount, p.executedAmount);
      row.projectCount += 1;
    }
  }
  return [...rows.values()].sort((a, b) => a.fiscalYear - b.fiscalYear);
}

/** 府省別・分野別の合計（割合の分母に使う） */
export function sumGroupRows(rows: readonly StatsGroupRow[]) {
  return rows.reduce<Pick<StatsGroupRow, 'budgetAmount' | 'execAmount' | 'projectCount'>>(
    (t, r) => ({
      budgetAmount: addAmount(t.budgetAmount, r.budgetAmount),
      execAmount: addAmount(t.execAmount, r.execAmount),
      projectCount: t.projectCount + r.projectCount,
    }),
    { budgetAmount: null, execAmount: null, projectCount: 0 },
  );
}

/** 応答の meta に載せる説明（対象・年度の意味・各列の定義） */
export function statsDescription(params: StatsParams, historySheetYear: SupportedYear): Record<string, unknown> {
  const budgetYear = Number(params.year) - 1;
  const common = {
    coverage: RS_COVERAGE_NOTE,
    filter: params.q
      ? `q="${params.q}" に一致する事業だけを集計しています（/api/search/projects と同じ一致の仕方。scope=${params.scope}${params.scope === 'details' ? '：事業名と目的・概要・現状の課題の文章' : '：事業名のみ'}）。キーワードで拾えていない関連事業がありえます。`
      : '全事業を集計しています。',
    deduplication: '事業単位の金額を足しています（支出先のブロックは見ないので、同じ支出先が複数ブロックに出ても重複しません）。',
  };
  if (params.by === 'fiscal_year') {
    return {
      ...common,
      yearMeaning: `行は予算の年度（〇〇年度）ごとの推移です。値は ${historySheetYear} 年版シートの事業ごとの推移（/api/project-budget-history と同じ）を足したもので、year パラメータにかかわらず ${historySheetYear} 年版シートを使います。`,
      survivorship: `${historySheetYear} 年版シートに推移のある事業（projectsWithHistory）だけの合計です。掲載のない事業は含まれず、古い年度ほど合計・事業数が小さく出る場合があります。年度間の増減を「国全体の増減」と読まないでください。`,
      columns: {
        initialBudget: '当初予算の合計',
        totalBudget: 'その年度に使える予算（当初＋補正＋前年度からの繰越など）の合計',
        executedAmount: '実際に使った額（執行額）の合計。まだ決まっていない年度は null',
        projectCount: 'その年度に値のある事業の数',
      },
    };
  }
  return {
    ...common,
    yearMeaning: `year=${params.year} は行政事業レビューのシートの年で、${budgetYear}年度の予算と執行を表します。答えるときは「${budgetYear}年度」と書いてください。`,
    amountNote: '金額は原票に記載された値だけを合計します。対象の列に記載がなければ null です。事業数は金額の記載がない事業も含みます。',
    columns: {
      budgetAmount: `${budgetYear}年度の歳出予算現額（当初＋補正＋前年度からの繰越など）の合計`,
      execAmount: `${budgetYear}年度の執行額の合計`,
      projectCount: '事業の数',
    },
    ...(params.by === 'category'
      ? {
          categoryNote:
            '分野は政府の公式分類ではなく、政府予算ビュー独自の分類です（AI が事業ごとに付けた政策類型の32分類。/api/policy-summary の categories と同じ）。key が "uncategorized" の行は未分類の事業です。',
        }
      : { ministryNote: '府省は事業を所管する府省庁です。' }),
  };
}
