/** vendors.json（事業者別の横断集計）の読み込み。生成は scripts/generate-vendors.ts */
import { tryReadDataJson } from '@/app/lib/api/data-file';
import type { VendorsFile } from '@/types/vendors';
import { validateNpoReport, verifiedNpoVendor } from '@/app/lib/npo-spending';
import type { NpoReport } from '@/types/npo-spending';

let cache: VendorsFile | null | undefined;
export function loadVendors(): VendorsFile | null {
  if (cache === undefined) {
    const data = tryReadDataJson<VendorsFile>('vendors.json');
    if (data && !data.vendors.some(v => v.total.directGrantCount > 0)) {
      throw new Error('直接交付の集計がない事業者データです。npm run generate-vendors で再生成してください');
    }
    cache = data;
  }
  return cache;
}

let npoReport: NpoReport | undefined;
export function loadNpoReport(): NpoReport {
  if (npoReport) return npoReport;
  const report = tryReadDataJson<NpoReport>('npo-spending.json');
  if (!report) throw new Error('NPO法人の照合データを読み込めません');
  npoReport = validateNpoReport(report);
  return npoReport;
}

let npoVendors: VendorsFile['vendors'] | undefined;

/** 契約・直接交付額は共通。NPO絞り込みではさらに名簿で各年度の法人状態を確認する。 */
export function loadNpoVendors(data: VendorsFile) {
  if (!npoVendors) {
    const { organizations } = loadNpoReport();
    npoVendors = data.vendors.filter(v => verifiedNpoVendor(v, organizations));
  }
  return npoVendors;
}
