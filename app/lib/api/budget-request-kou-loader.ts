/** 概算要求の項の索引（明細表 + RS 対応 + 事業名）。一度組み立てたらプロセス内で使い回す */
import { buildRequestKouIndex, type RequestKouIndex } from '@/app/lib/budget-request-kou';
import { loadBudgetRequests } from '@/app/lib/api/budget-requests-loader';
import { loadBudgetRequestLinks } from '@/app/lib/api/budget-request-links-loader';
import { loadProjectLabels } from '@/app/lib/api/contract-methods-loader';
import type { BudgetRequestDataset } from '@/types/budget-requests';

let cache: { data: BudgetRequestDataset; index: RequestKouIndex } | undefined;
export function loadRequestKouIndex(): { data: BudgetRequestDataset; index: RequestKouIndex } | null {
  if (cache) return cache;
  const data = loadBudgetRequests();
  if (!data) return null;
  const links = loadBudgetRequestLinks();
  const labels = links ? loadProjectLabels(String(links.sheetYear)) : null;
  cache = { data, index: buildRequestKouIndex(data, links, labels) };
  return cache;
}
