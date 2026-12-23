/** 概算要求と RS 事業の対応（scripts/generate-budget-request-links.ts の生成物）。未生成なら null */
import { dataFileExists, readDataJson } from '@/app/lib/api/data-file';
import { projectRequestFor } from './budget-history-loader';
import { REQUESTED_FY } from '@/app/lib/budget-requests';
import type { BudgetRequestLinksFile, BudgetRequestProjectReport } from '@/types/budget-request-links';

const FILE = `budget-request-links-${REQUESTED_FY}.json`;

let cache: BudgetRequestLinksFile | null | undefined;
export function loadBudgetRequestLinks(): BudgetRequestLinksFile | null {
  // 開発中は生成し直した結果をすぐ見たいので、本番だけモジュール内に保持する
  if (cache !== undefined && process.env.NODE_ENV === 'production') return cache;
  if (!dataFileExists(FILE)) { cache = null; return cache; }
  const data = readDataJson<BudgetRequestLinksFile>(FILE, 'npm run generate-budget-request-links');
  if (data.schemaVersion !== 1 || data.requestedFY !== REQUESTED_FY || !Number.isInteger(data.sheetYear)
      || !data.byPid || !Array.isArray(data.ministries)) throw new Error('Invalid budget request links dataset');
  cache = data;
  return cache;
}

/** 事業の要求額は2-1で確定する。科目が未照合でも、古い2-2で照合していても同じ値を返す。 */
export function budgetRequestReport(pid: string, data = loadBudgetRequestLinks()): BudgetRequestProjectReport {
  const links = data?.byPid[pid];
  return {
    pid, requestedFY: REQUESTED_FY,
    projectRequest: projectRequestFor(pid, REQUESTED_FY, REQUESTED_FY - 1),
    sheetYear: data?.sheetYear ?? null,
    rsNextRequestFY: data ? data.sheetYear + 1 : null,
    generatedAt: data?.generatedAt ?? null,
    coverage: links?.coverage ?? (data ? 'no-line-items' : 'unavailable'),
    items: links?.items ?? [], unmatched: links?.unmatched ?? [],
  };
}
