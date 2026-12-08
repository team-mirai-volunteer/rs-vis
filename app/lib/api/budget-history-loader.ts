/**
 * 事業の予算推移（rs{シート年度}-project-budget-history.json。scripts/generate-project-budget-history.py）。
 * 過年度の値は新しい版のシートで訂正されることがあるので、常に最新シートのものを使う。
 */
import { readDataJson } from '@/app/lib/api/data-file';
import { LATEST_SHEET_YEAR } from '@/app/lib/rs-fiscal-year';
import type { ProjectBudgetHistoryData } from '@/types/project-budget-history';

const cache = new Map<number, ProjectBudgetHistoryData>();

export function loadBudgetHistory(sheetYear: number = LATEST_SHEET_YEAR): ProjectBudgetHistoryData {
  let data = cache.get(sheetYear);
  if (!data) {
    data = readDataJson<ProjectBudgetHistoryData>(`rs${sheetYear}-project-budget-history.json`,
      `python scripts/generate-project-budget-history.py --year ${sheetYear} を実行してください。`);
    cache.set(sheetYear, data);
  }
  return data;
}

/**
 * 予算年度 requestFiscalYear の要求額（pid → 円）。前年度の行にある「翌年度要求額」を使う。
 * 記載の無い事業は入れない。
 */
export function loadRequestAmounts(requestFiscalYear: number, sheetYear: number = LATEST_SHEET_YEAR): Map<string, number> {
  const map = new Map<string, number>();
  for (const [pid, points] of Object.entries(loadBudgetHistory(sheetYear).projects)) {
    const amount = points.find(p => p.fiscalYear === requestFiscalYear - 1)?.nextYearRequest;
    if (amount != null) map.set(pid, amount);
  }
  return map;
}
