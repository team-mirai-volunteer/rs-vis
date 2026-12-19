import type { ProjectBudgetAmounts, ProjectBudgetEdition, ProjectBudgetHistoryResponse } from '@/types/project-budget-history';

/** 比較する2年の当初予算か執行額を、同じ旧版で確かめられる場合だけ使う。 */
export function comparisonEdition(latest: ProjectBudgetHistoryResponse, year?: number): ProjectBudgetEdition {
  const older = latest.previousEdition;
  if (latest.points.length || !older || older.projectId !== latest.projectId || !year
    || year >= older.sheetYear || older.sheetYear >= latest.sheetYear) return latest;
  const current = older.points.find(p => p.fiscalYear === year);
  const previous = older.points.find(p => p.fiscalYear === year - 1);
  if (current && previous && ((current.executedAmount != null && previous.executedAmount != null)
    || (current.initialBudget != null && previous.initialBudget != null))) return older;
  return latest;
}

export interface BudgetYear extends ProjectBudgetAmounts {
  fiscalYear: number;
  request: number | null;
}

/** 1事業・同じ版の記載値をグラフと比較に共用する。欠けた年度を飛ばして比較しない。 */
export function budgetYears(data: ProjectBudgetEdition, selectedYear?: number): BudgetYear[] {
  if (!data.points.length) return [];
  const rows = new Map(data.points.map(row => [row.fiscalYear, row]));
  const first = Math.min(...rows.keys());
  const last = Math.max(...rows.keys());
  // 要求額は、1年前の行の「翌年度要求額」。明記された0円と未記載を区別する。
  const end = rows.get(last)?.nextYearRequest == null ? last : last + 1;
  const from = Math.min(first, selectedYear ?? first);
  const to = Math.max(end, selectedYear ?? end);
  return Array.from({ length: to - from + 1 }, (_, index) => {
    const fiscalYear = from + index;
    const row = rows.get(fiscalYear);
    return {
      fiscalYear,
      initialBudget: row?.initialBudget ?? null,
      supplementaryBudget: row?.supplementaryBudget ?? null,
      carryoverFromPrevious: row?.carryoverFromPrevious ?? null,
      reserveFund: row?.reserveFund ?? null,
      totalBudget: row?.totalBudget ?? null,
      executedAmount: fiscalYear < data.sheetYear ? row?.executedAmount ?? null : null,
      carryoverToNext: fiscalYear < data.sheetYear ? row?.carryoverToNext ?? null : null,
      request: rows.get(fiscalYear - 1)?.nextYearRequest ?? null,
    };
  });
}

/** 増減率は丸める前の円額で計算する。前年度が0円なら差額だけを返す。 */
export function amountChange(previous: number | null, current: number | null) {
  if (previous == null || current == null || !Number.isSafeInteger(previous) || !Number.isSafeInteger(current)) {
    return { difference: null, rate: null };
  }
  const difference = current - previous;
  return { difference, rate: previous > 0 ? difference / previous : null };
}

export function compareBudgetYear(years: BudgetYear[], fiscalYear: number) {
  const previous = years.find(y => y.fiscalYear === fiscalYear - 1);
  const current = years.find(y => y.fiscalYear === fiscalYear);
  const compare = (key: 'initialBudget' | 'executedAmount') => {
    const before = previous?.[key] ?? null;
    const after = current?.[key] ?? null;
    return { before, after, ...amountChange(before, after) };
  };
  // 異なる指標の差は、前年比に使わない。
  const execution = previous?.executedAmount ?? null;
  const request = current?.request ?? null;
  return {
    initialBudget: compare('initialBudget'),
    executedAmount: compare('executedAmount'),
    request: { execution, request, difference: amountChange(execution, request).difference },
  };
}
