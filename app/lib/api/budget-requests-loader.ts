/** 自動取得した概算要求データ。未生成と取得済み0件を区別する。 */
import { dataFileExists, readDataJson } from '@/app/lib/api/data-file';
import { REQUESTED_FY } from '@/app/lib/budget-requests';
import { EXTERNAL_NOTE_PREFIX, IGOMUNI_NOTE, IGOMUNI_VERSION } from '@/app/lib/budget-request-sources';
import type { BudgetRequestDataset } from '@/types/budget-requests';

let cache: BudgetRequestDataset | undefined;
export function loadBudgetRequests(): BudgetRequestDataset | null {
  if (cache) return cache;
  const fileName = `budget-requests-${REQUESTED_FY}.json`;
  if (!dataFileExists(fileName)) return null;
  const data = readDataJson<BudgetRequestDataset>(fileName, '概算要求取得パイプラインを実行してください。');
  if (data.schemaVersion !== 1 || data.requestedFY !== REQUESTED_FY || !Array.isArray(data.documents) || !Array.isArray(data.records)) {
    throw new Error('Invalid budget request dataset');
  }
  // 取り込み当時の403を、現在も一律に取得できないという案内にしない。
  for (const doc of data.documents) {
    doc.validation = doc.validation.map(note => note.startsWith(`${EXTERNAL_NOTE_PREFIX} 公開元が当方の自動取得を拒否`) && note.includes(IGOMUNI_VERSION)
      ? IGOMUNI_NOTE : note);
  }
  cache = data;
  return cache;
}
