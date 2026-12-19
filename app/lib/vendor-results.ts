import {
  displaySignals, countsOnly, listMinimumApplies, PAYMENT_PAGE_SIZE, VENDOR_PAGE_SIZE, type VendorFilter,
} from './vendor-filter';
import { summarizeVendor, type VendorEntry } from './vendor-payments';
import { normalizeRecipientName } from './recipient-key';
import {
  emptyVendorYear, inVendorList, matchesVendorFunding, matchVendor, sortVendors, toVendorRow, vendorKindGroup, vendorSignals, VENDOR_SIGNALS,
} from './vendors';
import type { Vendor } from '@/types/vendors';
import type { IndexedPayment, PaymentSummary, VendorResults } from '@/types/vendor-payments';
import type { NpoPeriod, NpoReport } from '@/types/npo-spending';

export interface VendorCatalog {
  entries: Map<string, VendorEntry>;
  ministries: string[];
  report: NpoReport;
}

type Group = { vendor: Vendor; lines: IndexedPayment[]; npo: boolean };
const normalize = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
const normalizeKeyword = (s: string) => normalize(s).replace(/特定非営利活動法人/g, 'npo法人');

/** 年度比較にも一覧と同じ明細の条件を適用する。年度のみ呼び出し元で指定する。 */
function paymentMatcher(catalog: VendorCatalog, f: VendorFilter) {
  const project = normalize(f.project);
  const projectId = /^\d+$/.test(project);
  const keyword = normalizeKeyword(f.keyword);
  return (entry: VendorEntry, p: IndexedPayment) => {
    if ((f.route && p.route !== f.route) || (f.payment && p.kind !== f.payment) ||
        (f.ministry && p.ministry !== f.ministry)) return false;
    // 契約の旧集計には訂正額等を残す。経路別集計・名簿照合には検算済みの組だけを使う。
    if ((f.route || f.kind === 'npo') && !p.checked) return false;
    if (project && (projectId ? p.projectId !== project : !normalize(p.project).includes(project))) return false;
    if (!keyword) return true;
    const org = catalog.report.organizations[entry.key];
    return [org?.name ?? entry.name, org?.portalName, p.recipient, p.project]
      .some(name => name && normalizeKeyword(name).includes(keyword));
  };
}

/** 個別の事業と府省は該当行だけを残す。事業IDは完全一致、法人番号の部分一致とは別の入力欄。 */
export function groupVendorLines(catalog: VendorCatalog, f: VendorFilter) {
  const groups: Group[] = [];
  const matches = paymentMatcher(catalog, f);
  const onlyCounts = countsOnly(f);
  for (const entry of catalog.entries.values()) {
    const org = catalog.report.organizations[entry.key];
    if (f.kind === 'npo' && !org) continue;
    if (f.kind && f.kind !== 'npo' && vendorKindGroup(entry.kind) !== f.kind) continue;
    const lines = entry.payments.filter(p => (!f.fiscalYear || p.fiscalYear === f.fiscalYear) && matches(entry, p));
    if (!lines.length) continue;
    const npo = !!org && lines.every(p => p.checked);
    if (org && f.kind && f.kind !== 'npo' && lines.some(p => p.checked)) continue;
    const vendor = summarizeVendor(entry, lines, onlyCounts);
    if (npo) vendor.name = org.name;
    groups.push({ vendor, lines, npo });
  }
  return groups;
}

function totals(list: Vendor[], f: VendorFilter): PaymentSummary {
  const t: PaymentSummary = {
    vendors: list.length, count: 0, contracts: 0, contract: 0, grants: 0, grant: 0, single: 0, sole: 0,
    direct: f.route === 'direct' && list.length ? 0 : null,
  };
  for (const { total: y } of list) {
    t.count += y.count;
    t.contracts += y.contractCount;
    t.contract += y.contractAmount;
    t.grants += y.directGrantCount;
    t.grant += y.directGrantAmount;
    t.single += y.singleAmount;
    t.sole += y.soleAmount;
    if (t.direct !== null) t.direct += y.amount;
  }
  return t;
}

function verification(report: NpoReport, f: VendorFilter) {
  const excluded: NpoPeriod['excluded']['direct'] = {};
  for (const y of report.years) {
    if (f.fiscalYear && f.fiscalYear !== y.fiscalYear) continue;
    for (const [route, entries] of Object.entries(y.excluded)) {
      if (f.route && route !== f.route) continue;
      for (const [reason, item] of Object.entries(entries)) {
        const key = reason as keyof typeof excluded;
        const v = excluded[key] ??= { count: 0, amount: 0, unreported: 0 };
        v.count += item.count;
        v.unreported += item.unreported;
        if (f.route === 'direct') v.amount += item.amount;
      }
    }
  }
  return { portal: report.portal, taxListAsOf: report.taxListAsOf, excluded };
}

function selectedVendor(groups: Group[], index: number, sorted: Vendor[], catalog: VendorCatalog, f: VendorFilter) {
  const { report } = catalog;
  const vendor = sorted[index];
  if (!vendor) return null;
  const { lines, npo } = groups.find(g => g.vendor === vendor)!;
  const name = normalizeRecipientName(vendor.name);
  const sameName = groups.filter(({ vendor: v }) => v.key !== vendor.key &&
    Boolean(v.corporateNumber) !== Boolean(vendor.corporateNumber) && normalizeRecipientName(v.name) === name)
    .slice(0, 10).map(g => toVendorRow(g.vendor));
  const namesakes = npo ? Object.entries(report.organizations)
    .filter(([key, org]) => key !== vendor.key && normalizeRecipientName(org.name) === name)
    .map(([number, org]) => ({ number, prefecture: org.prefecture })) : [];
  const paymentPage = Math.min(f.paymentPage, Math.ceil(lines.length / PAYMENT_PAGE_SIZE));
  const offset = (paymentPage - 1) * PAYMENT_PAGE_SIZE;
  const payments = [...lines].sort((a, b) => b.fiscalYear - a.fiscalYear || a.row - b.row)
    .slice(offset, offset + PAYMENT_PAGE_SIZE);
  const matches = paymentMatcher(catalog, f);
  const entry = catalog.entries.get(vendor.key)!;
  // 事業者は選択済み。一覧の掲載下限・論点を別の年に再適用せず、明細条件をそろえる。
  // 選択年の合計、明細ページ、シグナルの判定には比較年の明細を混ぜない。
  const annualHistory = countsOnly(f) ? undefined : report.years.map(({ fiscalYear }) => {
    const current = vendor.years.find(y => y.sheetYear === fiscalYear + 1);
    if (current) return current;
    const items = entry.payments.filter(p => p.fiscalYear === fiscalYear && matches(entry, p));
    if (!items.length || (f.kind && f.kind !== 'npo' && report.organizations[entry.key] && items.some(p => p.checked))) {
      return emptyVendorYear(fiscalYear + 1);
    }
    return summarizeVendor(entry, items, false).years[0];
  }).sort((a, b) => a.sheetYear - b.sheetYear);
  const directHistory = f.route === 'direct' ? annualHistory?.map(y => ({
    fiscalYear: y.sheetYear - 1, amount: y.count ? y.amount : null,
  })) : undefined;
  return {
    vendor, index, prev: sorted[index - 1]?.key, next: sorted[index + 1]?.key, sameName, namesakes,
    npo: npo ? report.organizations[vendor.key] : undefined, payments, paymentPage, annualHistory, directHistory,
  };
}

export function vendorResults(catalog: VendorCatalog, f: VendorFilter, groups = groupVendorLines(catalog, f)): VendorResults {
  const lowerLimit = listMinimumApplies(f);
  const q = f.q.trim();
  const matched = groups.filter(({ vendor: v, lines, npo }) => {
    if ((lowerLimit && !inVendorList(v)) || !matchesVendorFunding(v, f.funding)) return false;
    if (!q || matchVendor(v, q)) return true;
    if (npo && matchVendor({ name: catalog.report.organizations[v.key].portalName, corporateNumber: '' }, q)) return true;
    return lines.some(p => p.recipient !== v.name && matchVendor({ name: p.recipient, corporateNumber: '' }, q));
  });
  const signals = Object.fromEntries(VENDOR_SIGNALS.map(s => [s, { count: 0, single: 0 }])) as VendorResults['signals'];
  const active = displaySignals(f);
  const hits: Vendor[] = [];
  for (const { vendor } of matched) {
    const tags = active.length ? vendorSignals(vendor) : [];
    for (const tag of tags) {
      signals[tag].count++;
      signals[tag].single += vendor.total.singleAmount;
    }
    if (!f.signal || tags.includes(f.signal)) hits.push(vendor);
  }
  const sorted = sortVendors(hits, f.sort, f.desc);
  const index = f.vendor ? sorted.findIndex(v => v.key === f.vendor) : -1;
  const page = index >= 0 ? Math.floor(index / VENDOR_PAGE_SIZE) + 1
    : Math.min(f.page, Math.max(1, Math.ceil(sorted.length / VENDOR_PAGE_SIZE)));
  const shown = sorted.slice((page - 1) * VENDOR_PAGE_SIZE, page * VENDOR_PAGE_SIZE);
  const byKey = new Map(matched.map(g => [g.vendor.key, g]));
  const rows = shown.map(v => {
    const { npo, lines } = byKey.get(v.key)!;
    return { ...toVendorRow(v), npo, prefecture: npo ? catalog.report.organizations[v.key].prefecture : undefined,
      kinds: [...new Set(lines.map(p => p.kind))] };
  });
  const grantGroups = [false, true].map(contract => {
    const list = sorted.filter(v => v.total.directGrantCount && (v.total.contractCount > 0) === contract);
    return { contract, count: list.length, amount: list.reduce((a, v) => a + v.total.directGrantAmount, 0) };
  });
  return {
    rows, page, ministries: catalog.ministries, summary: totals(hits, f), grantGroups, signals, beforeSignal: matched.length,
    selected: selectedVendor(matched, index, sorted, catalog, f),
    verification: f.kind === 'npo' ? verification(catalog.report, f) : undefined,
  };
}
