import { tryReadDataJson } from './data-file';
import { loadNpoReport } from './vendors-loader';
import { groupVendorLines, vendorResults, type VendorCatalog } from '../vendor-results';
import { indexVendorPayments } from '../vendor-payments';
import { readVendorFilter } from '../vendor-filter';
import type { VendorPaymentFile } from '@/types/vendor-payments';
import type { VendorsFile } from '@/types/vendors';

let catalog: VendorCatalog | undefined;

export function loadVendorCatalog(data: VendorsFile): VendorCatalog {
  if (catalog) return catalog;
  const report = loadNpoReport();
  const entries: VendorCatalog['entries'] = new Map();
  const ministries = new Set<string>();
  for (const sy of [...data.metadata.sheetYears].sort((a, b) => a - b)) {
    const file = tryReadDataJson<VendorPaymentFile>(`vendor-payments-${sy}.json`);
    const period = report.years.find(y => y.fiscalYear === sy - 1);
    if (!file?.rows.length || file.schemaVersion !== 1 || file.sheetYear !== sy ||
        !period || period.paymentsSha256 !== file.paymentsSha256 || period.edgesSha256 !== file.edgesSha256) {
      throw new Error(`${sy}年版の支出明細と名簿照合の版が揃っていません。npm run generate-vendors で再生成してください`);
    }
    indexVendorPayments(entries, file);
    for (const [, ministry] of Object.values(file.projects)) ministries.add(ministry);
  }
  for (const v of data.vendors) {
    const entry = entries.get(v.key);
    if (!entry) throw new Error('事業者と支出明細の版が揃っていません');
    entry.name = v.name;
    entry.kind = v.kind ?? entry.kind;
  }
  catalog = { report, entries, ministries: [...ministries].filter(Boolean).sort() };
  return catalog;
}

// 一覧と明細で同じ集計を使う。検索語や選択行を保存せず、直近の絞り込み1通りだけを保持する。
let recent: { key: string; groups: ReturnType<typeof groupVendorLines> } | undefined;
export function queryVendorPayments(data: VendorsFile, params: URLSearchParams) {
  // 画面は年度を明示する。既存の API 利用者向けに、省略時は全期間のままにする。
  const f = readVendorFilter(params, null);
  const source = loadVendorCatalog(data);
  if (f.project || f.keyword) return vendorResults(source, f);
  const key = JSON.stringify([f.fiscalYear, f.kind, f.route, f.payment, f.ministry]);
  if (recent?.key !== key) recent = { key, groups: groupVendorLines(source, f) };
  return vendorResults(source, f, recent.groups);
}
