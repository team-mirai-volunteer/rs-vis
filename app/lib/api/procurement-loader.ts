/**
 * 調達ポータルの落札実績（public/data/procurement-*.json.gz）のサーバー側読み込み。仕様: docs/procurement.md
 * 年度ファイルは 1 つ 1.5 MB 前後（展開後は数倍）なので、プロセス内で 1 度だけ読む。
 */
import type { ProcurementMeta, ProcurementYearData } from '@/types/procurement';
import { tryReadDataJson } from './data-file';

let metaCache: ProcurementMeta | null | undefined;
const yearCache = new Map<number, ProcurementYearData | null>();

export function loadProcurementMeta(): ProcurementMeta | null {
  if (metaCache === undefined) metaCache = tryReadDataJson<ProcurementMeta>('procurement-meta.json');
  return metaCache;
}

/** meta に載っている年度だけを読む（ファイル名を入力から組み立てない） */
export function loadProcurementYears(): ProcurementYearData[] {
  const meta = loadProcurementMeta();
  if (!meta) return [];
  const out: ProcurementYearData[] = [];
  for (const { year } of meta.years) {
    if (!Number.isInteger(year)) continue;
    if (!yearCache.has(year)) yearCache.set(year, tryReadDataJson<ProcurementYearData>(`procurement-${year}.json`));
    const d = yearCache.get(year);
    if (d) out.push(d);
  }
  return out;
}
