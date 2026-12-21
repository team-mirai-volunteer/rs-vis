/**
 * /api/stats と MCP の get_stats の本体: データを読み、q で絞り、by の切り口で集計した応答を組み立てる。
 * 集計そのものは app/lib/stats.ts（Pure）、一致判定は app/lib/search/project-search.ts の matchProjects
 * （/api/search/projects と同じ）に委ねる。
 */
import { buildMetadata } from '@/app/lib/api/api-notes';
import { loadQualityScores, type QualityScoreItem } from '@/app/lib/api/quality-scores-loader';
import { loadProjectDetails } from '@/app/lib/api/project-details-loader';
import { loadBudgetHistory } from '@/app/lib/api/budget-history-loader';
import { LATEST_SHEET_YEAR } from '@/app/lib/rs-fiscal-year';
import { matchProjects } from '@/app/lib/search/project-search';
import {
  aggregateByFiscalYear,
  aggregateByGroup,
  statsDescription,
  sumGroupRows,
  type StatsParams,
  type StatsRow,
} from '@/app/lib/stats';
import { SUPPORTED_YEARS, type SupportedYear } from '@/types/rs-year';

export interface StatsResponse {
  meta: Record<string, unknown>;
  /** 府省別・分野別のみ。全行の合計（割合の分母） */
  total?: ReturnType<typeof sumGroupRows>;
  rows: StatsRow[];
}

/** 対象の事業（q があれば検索 API と同じ一致の仕方で絞る） */
export function selectStatsProjects(year: SupportedYear, q: string, scope: StatsParams['scope']): QualityScoreItem[] {
  const { items } = loadQualityScores(year);
  if (!q) return items;
  const projectDetails = scope === 'details' ? loadProjectDetails(year) : undefined;
  return matchProjects(items, q, { scope, projectDetails }).map(h => h.item);
}

/** 年度別には各年版の事業名と説明文を使う。3年分の採点データ・サンキー図は読み込まない。 */
function buildFiscalYearStats(params: StatsParams): StatsResponse {
  const editions = SUPPORTED_YEARS.map(year => {
    const details = loadProjectDetails(year);
    const pids = params.q
      ? matchProjects(
          Object.entries(details).map(([pid, d]) => ({ pid, name: d.projectName })),
          params.q, { scope: params.scope, projectDetails: details },
        ).map(hit => hit.item.pid)
      : Object.keys(details);
    const history = loadBudgetHistory(Number(year));
    const { sheetYear, sourceUrl, sourceSha256, retrievedAt, hasCarryoverToNextColumn } = history;
    return {
      sheetYear, pids, projects: history.projects,
      source: { sheetYear, sourceUrl, sourceSha256, retrievedAt, hasCarryoverToNextColumn, matchedProjects: pids.length },
    };
  });
  const { rows, matchedProjects, projectsWithHistory } = aggregateByFiscalYear(editions);
  const latest = `${LATEST_SHEET_YEAR}` as const;
  return {
    meta: buildMetadata(latest, {
      by: params.by, query: params.q || null, scope: params.q ? params.scope : null,
      matchedProjects, projectsWithHistory,
      sources: editions.map(edition => edition.source),
      hasCarryoverToNextColumn: loadBudgetHistory().hasCarryoverToNextColumn,
      ...statsDescription(params, latest),
    }),
    rows,
  };
}

export function buildStats(params: StatsParams): StatsResponse {
  if (params.by === 'fiscal_year') return buildFiscalYearStats(params);
  const projects = selectStatsProjects(params.year, params.q, params.scope);
  const meta = buildMetadata(
    params.year,
    {
      by: params.by,
      query: params.q || null,
      scope: params.q ? params.scope : null,
      matchedProjects: projects.length,
      ...statsDescription(params, params.year),
    },
  );

  const rows = aggregateByGroup(projects, params.by);
  return { meta, total: sumGroupRows(rows), rows };
}
