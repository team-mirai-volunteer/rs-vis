/**
 * 事業の予算推移（rs{シート年度}-project-budget-history.json。scripts/generate-project-budget-history.py）。
 * 最新版を優先する。推移がない場合だけ、記録が残る最も新しい旧版を分けて返す。
 */
import { readDataJson } from '@/app/lib/api/data-file';
import { LATEST_SHEET_YEAR, RS_SHEET_YEARS } from '@/app/lib/rs-fiscal-year';
import { BUDGET_AMOUNT_FIELDS } from '@/app/lib/project-budget-fields';
import type { ProjectRequest } from '@/types/budget-request-links';
import type { ProjectBudgetEdition, ProjectBudgetHistoryData, ProjectBudgetHistoryReport, ProjectBudgetHistoryResponse } from '@/types/project-budget-history';

const cache = new Map<number, ProjectBudgetHistoryData>();

function projectEdition(projectId: string, sheetYear: number): ProjectBudgetEdition {
  const { projects, projectNames, sourceUrl, sourceSha256, retrievedAt, hasCarryoverToNextColumn } = loadBudgetHistory(sheetYear);
  return {
    sheetYear, sourceUrl, sourceSha256, retrievedAt, hasCarryoverToNextColumn,
    projectId: Number(projectId),
    projectName: projectNames[projectId] ?? null,
    points: projects[projectId] ?? [],
  };
}

/** 履歴APIと評価の差異表示で、参照する版・事業IDを一致させる。 */
export function projectBudgetHistory(projectId: string): ProjectBudgetHistoryResponse {
  const current: ProjectBudgetHistoryResponse = projectEdition(projectId, LATEST_SHEET_YEAR);
  if (!current.points.length) {
    for (const year of RS_SHEET_YEARS.slice(1)) {
      const previous = projectEdition(projectId, year);
      if (!previous.points.length) continue;
      current.previousEdition = previous;
      break;
    }
  }
  return current;
}

/** REST と MCP で同じ金額・出典・読み方を返す。 */
export function projectBudgetHistoryReport(projectId: string): ProjectBudgetHistoryReport {
  const history = projectBudgetHistory(projectId);
  const { sheetYear, points, previousEdition } = history;
  const notes = [
    `予算の推移は${sheetYear}年版シートの記載に基づきます。事業開始後でもシートに載っていない年度は欠けることがあります`,
  ];
  if (points.length === 0) {
    notes.unshift(
      `事業ID ${projectId} は${sheetYear}年版シートに推移の記載がありません（points は空）。` +
        (previousEdition
          ? `${previousEdition.sheetYear}年版の記録を previousEdition に添えています。異なる版の金額を足し合わせないでください`
          : `year=${sheetYear} で事業名を検索し、/api/project-details/{pid}?year=${sheetYear} の oldProjectNumber で旧事業とのつながりを確認してください`),
    );
  }
  notes.push('金額は1円単位です。空欄・未収録・未確定は null、明記された0円は 0 です。');
  const edition = previousEdition ?? history;
  if (!edition.hasCarryoverToNextColumn) {
    notes.push(`${edition.sheetYear}年版には翌年度への繰越しの列がないため、carryoverToNext は全年度 null です。`);
  }
  return {
    ...history,
    unit: 'JPY',
    fields: {
      fiscalYear: '予算の対象年度。シートの年版（sheetYear）とは異なります。',
      ...BUDGET_AMOUNT_FIELDS,
      nextYearRequest: '翌年度（fiscalYear＋1）の要求額。この年度の歳出予算現額には含めません。',
    },
    notes,
  };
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

/** RS 2-1 の前年度行にある翌年度要求額（合計）。終了事業を旧版の要求額で補完しない。 */
export function projectRequestFor(pid: string, requestedFY: number, sheetYear: number = LATEST_SHEET_YEAR): ProjectRequest {
  const history = loadBudgetHistory(sheetYear);
  const { projects, omittedFiscalYears, sourceUrl, sourceSha256, retrievedAt } = history;
  const fiscalYear = requestedFY - 1;
  const source = { requestedFY, fiscalYear, sheetYear: history.sheetYear, sourceUrl, sourceSha256, retrievedAt };
  if (history.sheetYear !== sheetYear || fiscalYear > sheetYear || fiscalYear < sheetYear - 5) {
    return { ...source, amountYen: null, status: 'unverified' };
  }
  const row = projects[pid]?.find(p => p.fiscalYear === fiscalYear);
  if (row?.nextYearRequest != null) return { ...source, amountYen: row.nextYearRequest, status: 'reported' };
  // 旧生成物には原票の行の有無や翌年度要求額の列がないことがある。
  if (row?.nextYearRequest === null || omittedFiscalYears?.[pid]?.includes(fiscalYear)) {
    return { ...source, amountYen: null, status: 'blank' };
  }
  const knownAbsent = !row && omittedFiscalYears && (projects[pid] || omittedFiscalYears[pid]);
  return { ...source, amountYen: null, status: knownAbsent ? 'no-row' : 'unverified' };
}
