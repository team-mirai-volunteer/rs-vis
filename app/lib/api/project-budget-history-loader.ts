/**
 * rs2025-project-budget-history.json（事業ごとの年度別 当初予算・予算現額・執行額）の読み込みとメモリキャッシュ。
 * /api/project-budget-history/[projectId] と /api/stats（by=fiscal_year）が共用する。
 *
 * 過去年度の金額は最新シート（2025）の訂正済みの値を使うため、表示年度にかかわらず 2025 シートを読む。
 */
import { readDataJson } from '@/app/lib/api/data-file';
import type { SupportedYear } from '@/types/rs-year';
import type { ProjectBudgetHistoryData } from '@/types/project-budget-history';

/** 予算の推移を持つシート年度 */
export const BUDGET_HISTORY_SHEET_YEAR: SupportedYear = '2025';

let cache: ProjectBudgetHistoryData | undefined;

export function loadProjectBudgetHistory(): ProjectBudgetHistoryData {
  cache ??= readDataJson<ProjectBudgetHistoryData>(
    'rs2025-project-budget-history.json',
    'python scripts/generate-project-budget-history.py',
  );
  return cache;
}
