/**
 * /api/stats と MCP の get_stats の本体: データを読み、q で絞り、by の切り口で集計した応答を組み立てる。
 * 集計そのものは app/lib/stats.ts（Pure）、一致判定は app/lib/search/project-search.ts の matchProjects
 * （/api/search/projects と同じ）に委ねる。
 */
import { buildMetadata } from '@/app/lib/api/api-notes';
import { loadQualityScores, type QualityScoreItem } from '@/app/lib/api/quality-scores-loader';
import { loadProjectDetails } from '@/app/lib/api/project-details-loader';
import { BUDGET_HISTORY_SHEET_YEAR, loadProjectBudgetHistory } from '@/app/lib/api/project-budget-history-loader';
import { matchProjects } from '@/app/lib/search/project-search';
import {
  aggregateByFiscalYear,
  aggregateByGroup,
  statsDescription,
  sumGroupRows,
  type StatsParams,
  type StatsRow,
} from '@/app/lib/stats';
import type { SupportedYear } from '@/types/rs-year';

export interface StatsResponse {
  meta: Record<string, unknown>;
  /** 府省別・分野別のみ。全行の合計（割合の分母） */
  total?: { budgetAmount: number; execAmount: number; projectCount: number };
  rows: StatsRow[];
}

/** 対象の事業（q があれば検索 API と同じ一致の仕方で絞る） */
export function selectStatsProjects(year: SupportedYear, q: string, scope: StatsParams['scope']): QualityScoreItem[] {
  const { items } = loadQualityScores(year);
  if (!q) return items;
  const projectDetails = scope === 'details' ? loadProjectDetails(year) : undefined;
  return matchProjects(items, q, { scope, projectDetails }).map(h => h.item);
}

export function buildStats(params: StatsParams): StatsResponse {
  // 年度別の推移は 2025 年版シートの事業ごとの推移（/api/project-budget-history と同じ）を使うため、
  // 事業の選び方（q の一致）も同じシートで行う
  const sheetYear = params.by === 'fiscal_year' ? BUDGET_HISTORY_SHEET_YEAR : params.year;
  const projects = selectStatsProjects(sheetYear, params.q, params.scope);

  const meta = buildMetadata(
    sheetYear,
    {
      by: params.by,
      query: params.q || null,
      scope: params.q ? params.scope : null,
      matchedProjects: projects.length,
      ...statsDescription(params, BUDGET_HISTORY_SHEET_YEAR),
    },
  );

  if (params.by === 'fiscal_year') {
    const rows = aggregateByFiscalYear(projects.map(p => p.pid), loadProjectBudgetHistory().projects);
    return { meta, rows };
  }
  const rows = aggregateByGroup(projects, params.by);
  return { meta, total: sumGroupRows(rows), rows };
}
