import { contractCategory, contractMethodFromCsvLabel } from './contract-method';
import { normalizeRecipientName } from './recipient-key';
import { genericRecipientNote } from './recipient-profile';
import {
  addVendorAmount, emptyVendorYear, VENDOR_MINISTRY_LIMIT, VENDOR_REPEAT_LIMIT, VENDOR_YEAR_FIELDS,
} from './vendors';
import type { Vendor, VendorRepeatProject, VendorYear } from '@/types/vendors';
import type { IndexedPayment, VendorPaymentFile } from '@/types/vendor-payments';

export interface VendorEntry {
  key: string;
  name: string;
  corporateNumber: string;
  kind?: string;
  payments: IndexedPayment[];
}

/** 5-1 の原票行を事業者ごとにまとめる。番号がない名前を同名の法人に寄せない。 */
export function indexVendorPayments(entries: Map<string, VendorEntry>, file: VendorPaymentFile) {
  const fiscalYear = file.sheetYear - 1;
  const rows = new Set<number>();
  for (const [projectId, block, number, recipient, kind, route, row, method, amount, purpose, applicants, bidRate, checked] of file.rows) {
    const [project, ministry] = file.projects[projectId];
    if (rows.has(row) || !Number.isSafeInteger(amount)) throw new Error('事業者明細の金額か行番号が不正です');
    rows.add(row);
    if (genericRecipientNote(recipient)) continue;
    const key = number || 'name:' + normalizeRecipientName(recipient);
    if (key === 'name:') continue;
    const code = contractMethodFromCsvLabel(method);
    if (method && !code) throw new Error('未対応の契約方式です');
    const entry = entries.get(key) ?? { key, name: recipient, corporateNumber: number, payments: [] as IndexedPayment[] };
    if (kind) entry.kind = kind;
    entry.payments.push({
      fiscalYear, projectId, project, ministry, block, recipient, route, row, method, amount, purpose,
      applicants, bidRate, checked, code,
      kind: !code ? 'unspecified' : code === 'others' ? 'other'
        : contractCategory(code) === 'non-contract' ? 'grant' : 'contract',
    });
    entries.set(key, entry);
  }
}

type MinistryTotals = Map<string, { amount: number; pids: Set<string> }>;
function addMinistry(map: MinistryTotals, line: IndexedPayment) {
  const item = map.get(line.ministry) ?? { amount: 0, pids: new Set<string>() };
  item.amount += line.amount;
  item.pids.add(line.projectId);
  map.set(line.ministry, item);
}

function topMinistries(map: MinistryTotals) {
  return [...map].map(([ministry, v]) => ({ ministry, amount: v.amount, projects: v.pids.size }))
    .sort((a, b) => b.amount - a.amount).slice(0, VENDOR_MINISTRY_LIMIT);
}

/** 先に年度・経路・事業・区分を明細ごとに絞る。経由・未確認の一覧には合計額を作らない。 */
export function summarizeVendor(entry: VendorEntry, payments: IndexedPayment[], onlyCounts: boolean): Vendor {
  const total = emptyVendorYear(0);
  const byYear = new Map<number, VendorYear>();
  const contracts: MinistryTotals = new Map(), grants: MinistryTotals = new Map();
  const single = new Map<string, VendorRepeatProject>();
  const sole = new Map<string, Set<number>>();
  const projects = new Set<string>(), ministries = new Set<string>();
  // 同じ事業者の明細は年版の昇順。年をまたぐ重複は全期間と年度内でそれぞれ除く。
  const yearPids = new Set<string>(), yearMinistries = new Set<string>(), yearContracts = new Set<string>();
  for (const p of payments) {
    const sheetYear = p.fiscalYear + 1;
    let y = byYear.get(sheetYear);
    if (!y) {
      y = emptyVendorYear(sheetYear);
      byYear.set(sheetYear, y);
      yearPids.clear(); yearMinistries.clear(); yearContracts.clear();
    }
    projects.add(p.projectId);
    ministries.add(p.ministry);
    yearPids.add(p.projectId);
    yearMinistries.add(p.ministry);
    y.projects = yearPids.size;
    y.ministries = yearMinistries.size;
    if (onlyCounts) { y.count++; continue; }
    const category = p.code ? contractCategory(p.code) : 'non-contract';
    addVendorAmount(y, category, p.amount, p.applicants, p.bidRate);
    if (p.kind === 'grant' && p.route === 'direct' && p.checked && entry.corporateNumber) {
      y.directGrantCount++;
      y.directGrantAmount += p.amount;
      addMinistry(grants, p);
    }
    if (p.kind !== 'contract') continue;
    addMinistry(contracts, p);
    yearContracts.add(p.ministry);
    y.contractMinistries = yearContracts.size;
    if ((category === 'open' || category === 'selective') && p.applicants === 1) {
      const repeat: VendorRepeatProject = single.get(p.projectId) ?? { pid: p.projectId, sheetYears: [], amount: 0 };
      repeat.name = p.project;
      repeat.ministry = p.ministry;
      repeat.amount += p.amount;
      if (!repeat.sheetYears.includes(sheetYear)) repeat.sheetYears.push(sheetYear);
      single.set(p.projectId, repeat);
    } else if (category === 'negotiated-sole') {
      const years = sole.get(p.projectId) ?? new Set<number>();
      years.add(sheetYear);
      sole.set(p.projectId, years);
    }
  }
  const years = [...byYear.values()];
  for (const year of years) for (const key of VENDOR_YEAR_FIELDS) total[key] += year[key];
  total.projects = projects.size;
  total.ministries = ministries.size;
  total.contractMinistries = contracts.size;
  const repeat = [...single.values()].filter(p => p.sheetYears.length > 1)
    .sort((a, b) => b.amount - a.amount || Number(a.pid) - Number(b.pid));
  return {
    key: entry.key, name: entry.name, corporateNumber: entry.corporateNumber, kind: entry.kind, years, total,
    ministries: topMinistries(contracts), grantMinistries: topMinistries(grants),
    repeatSingle: repeat.slice(0, VENDOR_REPEAT_LIMIT), repeatSingleCount: repeat.length,
    repeatSoleCount: [...sole.values()].filter(s => s.size > 1).length,
  };
}
