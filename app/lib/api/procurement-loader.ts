/**
 * 調達ポータルの落札実績（public/data/procurement-*.json.gz）のサーバー側読み込みと、照合用の引き表。仕様: docs/procurement.md
 * 年度ファイルは 1 つ 1.5 MB 前後（展開後は数倍）なので、プロセス内で 1 度だけ読む。引き表も初回に作って使い回す。
 */
import type { ProcurementMeta, ProcurementYearData } from '@/types/procurement';
import type { ProcurementAward, RsContractForMatch } from '@/app/lib/procurement';
import { HISTORY_SHEET_YEARS } from '@/app/lib/contract-history';
import { loadContractMethods, loadProjectLabels } from './contract-methods-loader';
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

let awardIndex: Map<string, ProcurementAward[]> | null = null;
/** 法人番号 → 落札（全年度）。法人番号が空の行は入れない */
export function procurementAwardsByCn(): Map<string, ProcurementAward[]> {
  if (awardIndex) return awardIndex;
  const meta = loadProcurementMeta();
  const index = new Map<string, ProcurementAward[]>();
  if (!meta) return (awardIndex = index);
  const ministryName = new Map(meta.ministries);
  const methodName = new Map(meta.methods);
  for (const d of loadProcurementYears()) {
    for (const [caseNo, name, date, yen, ministry, method, v] of d.rows) {
      const cn = d.vendors[v]?.[1];
      if (!cn) continue;
      (index.get(cn) ?? index.set(cn, []).get(cn)!).push({
        year: d.year, caseNo, name, date, yen, vendorName: d.vendors[v]![0],
        ministry: ministryName.get(ministry) ?? ministry, method: methodName.get(method) ?? method,
      });
    }
  }
  return (awardIndex = index);
}

/** 事業ID → 事業名・府省。その版に無い事業は、事業ID が年度をまたいで同じことを使い新しい版から順に引く */
export function projectLabel(sheetYear: string, pid: string): { name: string; ministry: string } | undefined {
  return loadProjectLabels(sheetYear)?.get(pid) ?? loadProjectLabels('2026')?.get(pid) ?? loadProjectLabels('2025')?.get(pid) ?? loadProjectLabels('2024')?.get(pid);
}

let rsByCn: Map<string, RsContractForMatch[]> | null = null;
let rsByPid: Map<string, RsContractForMatch[]> | null = null;
/** RS の契約（契約方式データ、シート 2024〜2026。法人番号と金額のあるものだけ）を、法人番号と事業ID の両方で引けるようにする */
function buildRsIndexes(): void {
  const byCn = new Map<string, RsContractForMatch[]>();
  const byPid = new Map<string, RsContractForMatch[]>();
  for (const sheet of HISTORY_SHEET_YEARS) {
    const methods = loadContractMethods(sheet);
    if (!methods) continue;
    for (const [pid, entries] of Object.entries(methods)) {
      const label = projectLabel(sheet, pid);
      for (const e of entries) {
        if (!/^\d{13}$/.test(e.cn) || e.a === null || e.a <= 0) continue;
        const c: RsContractForMatch = { sheetYear: Number(sheet), pid, amount: e.a, cn: e.cn, recipientName: e.n, method: e.m,
          ministry: label?.ministry, projectName: label?.name };
        (byCn.get(e.cn) ?? byCn.set(e.cn, []).get(e.cn)!).push(c);
        (byPid.get(pid) ?? byPid.set(pid, []).get(pid)!).push(c);
      }
    }
  }
  rsByCn = byCn;
  rsByPid = byPid;
}

export function rsContractsByCn(): Map<string, RsContractForMatch[]> {
  if (!rsByCn) buildRsIndexes();
  return rsByCn!;
}

export function rsContractsByPid(): Map<string, RsContractForMatch[]> {
  if (!rsByPid) buildRsIndexes();
  return rsByPid!;
}
