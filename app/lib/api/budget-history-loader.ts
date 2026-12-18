/**
 * 事業の予算推移（rs{シート年度}-project-budget-history.json。scripts/generate-project-budget-history.py）。
 * 最新版を優先する。事業の掲載がない場合だけ、年度比較用に直前の版を分けて返す。
 */
import { readDataJson } from '@/app/lib/api/data-file';
import { LATEST_SHEET_YEAR } from '@/app/lib/rs-fiscal-year';
import type { ProjectBudgetHistoryData, ProjectBudgetHistoryResponse } from '@/types/project-budget-history';

const cache = new Map<number, ProjectBudgetHistoryData>();

/** 履歴APIと評価の差異表示で、参照する版・事業IDを一致させる。 */
export function projectBudgetHistory(projectId: string): ProjectBudgetHistoryResponse {
  const { projects, ...source } = loadBudgetHistory();
  const response: ProjectBudgetHistoryResponse = { ...source, projectId: Number(projectId), points: projects[projectId] ?? [] };
  if (!response.points.length) {
    const { projects: oldProjects, ...older } = loadBudgetHistory(source.sheetYear - 1);
    const points = oldProjects[projectId];
    if (points?.length) response.previousEdition = { ...older, projectId: response.projectId, points };
  }
  return response;
}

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
