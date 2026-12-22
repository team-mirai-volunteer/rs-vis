import { REQUESTED_FY } from '@/app/lib/budget-requests';
import type { BudgetRequestProjectReport } from '@/types/budget-request-links';

/** サイドパネル・評価詳細・BYOKが同じ応答を読む。更新前の科目だけの応答を事業額として扱わない。 */
export async function fetchProjectBudgetRequest(pid: string, signal = AbortSignal.timeout(30_000)): Promise<BudgetRequestProjectReport> {
  const response = await fetch(`/api/budget-request-links/${encodeURIComponent(pid)}`, { signal, cache: 'no-cache' });
  if (!response.ok) throw new Error('概算要求を取得できませんでした');
  const report: BudgetRequestProjectReport = await response.json();
  const request = report?.projectRequest;
  const validAmount = request?.status === 'reported'
    ? Number.isSafeInteger(request.amountYen)
    : request?.amountYen === null && ['blank', 'no-row', 'unverified'].includes(request.status);
  if (!validAmount || report?.pid !== pid || report.requestedFY !== REQUESTED_FY || request?.requestedFY !== REQUESTED_FY
      || request.fiscalYear !== REQUESTED_FY - 1 || request.sheetYear !== REQUESTED_FY - 1
      || (report.sheetYear !== null && !Number.isInteger(report.sheetYear))
      || report.rsNextRequestFY !== (report.sheetYear === null ? null : report.sheetYear + 1)
      || !Array.isArray(report.items) || !Array.isArray(report.unmatched)) {
    throw new Error('概算要求の事業と年度を確認できませんでした');
  }
  return report;
}
