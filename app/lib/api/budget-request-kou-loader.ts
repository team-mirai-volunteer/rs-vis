/** 概算要求の項の索引（明細表 + RS 対応 + 事業名）。一度組み立てたらプロセス内で使い回す */
import { attachRequestKouHistory, buildRequestKouIndex, type RequestKouIndex } from '@/app/lib/budget-request-kou';
import { dataFileExists, readDataJson } from '@/app/lib/api/data-file';
import type { BudgetRequestHistoryFile } from '@/types/budget-request-kou';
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
  const historyFile = `budget-request-history-${data.requestedFY}.json`;
  const history = dataFileExists(historyFile) ? readDataJson<BudgetRequestHistoryFile>(historyFile, 'npx tsx scripts/generate-budget-request-history.ts --dir <igomuni reference-v0>') : null;
  if (history && (history.schemaVersion !== 2 || history.requestedFY !== data.requestedFY || !history.past)) throw new Error('Invalid budget request history dataset');
  cache = { data, index: attachRequestKouHistory(buildRequestKouIndex(data, links, labels), history) };
  return cache;
}
