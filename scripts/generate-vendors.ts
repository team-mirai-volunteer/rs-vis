/**
 * 契約方式データと、5-1・5-2で直接交付を確認した補助金等を事業者ごとにまとめる。
 *   npm run generate-vendors（原票の配置・照合手順は docs/npo-spending.md）
 * 出力: public/data/vendors.json(.gz)
 * 契約は法人番号、番号が無い場合は正規化した名称を使う。直接交付は有効な法人番号がある分に限る。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { contractCategory, type ContractMethodEntry, type ContractMethodsByPid } from '../app/lib/contract-method';
import { isValidCorporateNumber, normalizeRecipientName } from '../app/lib/recipient-key';
import { genericRecipientNote } from '../app/lib/recipient-profile';
import { addVendorAmount, emptyVendorYear, VENDOR_MINISTRY_LIMIT, VENDOR_REPEAT_LIMIT, VENDOR_YEAR_FIELDS } from '../app/lib/vendors';
import type { Vendor, VendorRepeatProject, VendorYear, VendorsFile } from '../types/vendors';
import type { RecipientExternalFile } from '../types/recipient-external';

const SHEET_YEARS = [2024, 2025, 2026];

type DirectGrant = { pid: string; block: string; number: string; ministry: string; amounts: number[] };
// 5-1の合計行と明細行の検算、5-2の経路判定をNPOの年度別明細と共通にする。
const grants: Record<string, DirectGrant[]> = JSON.parse(execFileSync(
  process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3'),
  ['-X', 'utf8', '-m', 'scripts.vendor_grants'], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
));
if (Object.keys(grants).join() !== SHEET_YEARS.join()) throw new Error('契約と補助金の対象年度が異なります');

function readJson<T>(name: string): T | null {
  const base = path.resolve('public/data', name);
  if (fs.existsSync(`${base}.gz`)) return JSON.parse(gunzipSync(fs.readFileSync(`${base}.gz`)).toString('utf8')) as T;
  if (fs.existsSync(base)) return JSON.parse(fs.readFileSync(base, 'utf8')) as T;
  return null;
}

/** 事業ID → 事業名・府省。新しいシートの名前を優先する（後から読んだ版で上書き） */
const labels = new Map<string, { name: string; ministry: string }>();
for (const y of SHEET_YEARS) {
  const items = readJson<Array<{ pid: number | string; name: string; ministry: string }>>(`project-quality-scores-${y}.json`) ?? [];
  for (const p of items) labels.set(String(p.pid), { name: p.name, ministry: p.ministry });
}
const external = readJson<RecipientExternalFile>('recipient-external.json');

type MinistryTotals = Map<string, { amount: number; pids: Set<string> }>;
function addMinistry(totals: MinistryTotals, ministry: string, pid: string, amount: number) {
  if (!ministry) return;
  const entry = totals.get(ministry) ?? { amount: 0, pids: new Set<string>() };
  entry.amount += amount;
  entry.pids.add(pid);
  totals.set(ministry, entry);
}
function topMinistries(totals: MinistryTotals) {
  return [...totals].map(([ministry, v]) => ({ ministry, amount: v.amount, projects: v.pids.size }))
    .sort((a, b) => b.amount - a.amount).slice(0, VENDOR_MINISTRY_LIMIT);
}

type Acc = {
  key: string; cn: string; names: Map<string, number>;
  years: Map<number, VendorYear>;
  /** 年度ごとの事業・府省の集合（件数を数えるため） */
  pids: Map<number, Set<string>>; mins: Map<number, Set<string>>;
  /** 府省 → 契約金額・事業の集合（全年度） */
  byMinistry: MinistryTotals;
  contractMins: Map<number, Set<string>>;
  grantsByMinistry: MinistryTotals;
  grantNames: Map<string, number>;
  /** 事業 → 年度 → 競争入札の1者応札の金額 */
  singleByPid: Map<string, Map<number, number>>;
  /** 事業 → 競争なしの随意契約があった年度 */
  soleByPid: Map<string, Set<number>>;
};
const byKey = new Map<string, Acc>();

const vendorKey = (e: ContractMethodEntry): string | null => {
  if (genericRecipientNote(e.n)) return null;
  const name = normalizeRecipientName(e.n);
  if (!name) return null;
  return isValidCorporateNumber(e.cn) ? e.cn.trim() : `name:${name}`;
};

for (const sheetYear of SHEET_YEARS) {
  const file = readJson<ContractMethodsByPid>(`contract-methods-${sheetYear}.json`);
  if (!file) throw new Error(`contract-methods-${sheetYear}.json がありません`);
  for (const [pid, entries] of Object.entries(file)) {
    const ministry = labels.get(pid)?.ministry ?? '';
    for (const e of entries) {
      const key = vendorKey(e);
      if (!key) continue;
      const acc: Acc = byKey.get(key) ?? { key, cn: key.startsWith('name:') ? '' : key, names: new Map(), years: new Map(), pids: new Map(), mins: new Map(),
        byMinistry: new Map(), contractMins: new Map(), grantsByMinistry: new Map(), grantNames: new Map(),
        singleByPid: new Map(), soleByPid: new Map() };
      byKey.set(key, acc);
      acc.names.set(e.n, (acc.names.get(e.n) ?? 0) + 1);
      const y = acc.years.get(sheetYear) ?? emptyVendorYear(sheetYear);
      acc.years.set(sheetYear, y);
      const a = e.a ?? 0;
      const category = contractCategory(e.m);
      addVendorAmount(y, category, a, e.ap, e.br);
      if (category !== 'non-contract') {
        addMinistry(acc.byMinistry, ministry, pid, a);
        if (ministry) (acc.contractMins.get(sheetYear) ?? acc.contractMins.set(sheetYear, new Set()).get(sheetYear)!).add(ministry);
      }
      (acc.pids.get(sheetYear) ?? acc.pids.set(sheetYear, new Set()).get(sheetYear)!).add(pid);
      if (ministry) (acc.mins.get(sheetYear) ?? acc.mins.set(sheetYear, new Set()).get(sheetYear)!).add(ministry);
      if ((category === 'open' || category === 'selective') && e.ap === 1) {
        const m = acc.singleByPid.get(pid) ?? new Map<number, number>();
        m.set(sheetYear, (m.get(sheetYear) ?? 0) + a);
        acc.singleByPid.set(pid, m);
      } else if (category === 'negotiated-sole') {
        (acc.soleByPid.get(pid) ?? acc.soleByPid.set(pid, new Set()).get(pid)!).add(sheetYear);
      }
    }
  }

  // 直接交付は上記の契約以外の明細の内数。支出額や契約額に再加算しない。
  for (const { number, pid, block, ministry, amounts } of grants[sheetYear]) {
    const acc = byKey.get(number);
    const y = acc?.years.get(sheetYear);
    const entries = file[pid]?.filter(e => e.cn === number && e.b === block &&
      (e.m === 'subsidy' || e.m === 'management-expense-grant')) ?? [];
    const recorded = entries.map(e => e.a).sort();
    if (!acc || !y || !entries.length || recorded.length !== amounts.length ||
        amounts.sort().some((a, i) => a !== recorded[i])) {
      throw new Error(`${sheetYear}年版 事業${pid} ブロック${block} ${number} の直接交付額が契約方式データと一致しません`);
    }
    const amount = amounts.reduce((sum, a) => sum + a, 0);
    y.directGrantCount += amounts.length;
    y.directGrantAmount += amount;
    addMinistry(acc.grantsByMinistry, ministry, pid, amount);
    for (const e of entries) acc.grantNames.set(e.n, (acc.grantNames.get(e.n) ?? 0) + 1);
  }
}

const vendors: Vendor[] = [];
for (const acc of byKey.values()) {
  const years = [...acc.years.values()].sort((a, b) => a.sheetYear - b.sheetYear);
  for (const y of years) {
    y.projects = acc.pids.get(y.sheetYear)?.size ?? 0;
    y.ministries = acc.mins.get(y.sheetYear)?.size ?? 0;
    y.contractMinistries = acc.contractMins.get(y.sheetYear)?.size ?? 0;
  }
  if (!years.some(y => y.contractCount || y.directGrantCount)) continue;
  const total = emptyVendorYear(0);
  for (const y of years) for (const k of VENDOR_YEAR_FIELDS) total[k] += y[k];
  total.projects = new Set([...acc.pids.values()].flatMap(s => [...s])).size;
  total.ministries = new Set([...acc.mins.values()].flatMap(s => [...s])).size;
  total.contractMinistries = acc.byMinistry.size;
  const names = total.contractCount ? acc.names : acc.grantNames;
  const name = [...names.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ja'))[0][0];
  const repeat: VendorRepeatProject[] = [];
  for (const [pid, perYear] of acc.singleByPid) {
    if (perYear.size < 2) continue;
    const info = labels.get(pid);
    repeat.push({ pid, ...(info ? { name: info.name, ministry: info.ministry } : {}), sheetYears: [...perYear.keys()].sort(), amount: [...perYear.values()].reduce((s, v) => s + v, 0) });
  }
  repeat.sort((a, b) => b.amount - a.amount || Number(a.pid) - Number(b.pid));
  const ministries = topMinistries(acc.byMinistry);
  const grantMinistries = topMinistries(acc.grantsByMinistry);
  const kind = acc.cn ? external?.byCn[acc.cn]?.k : undefined;
  vendors.push({ key: acc.key, name, corporateNumber: acc.cn, ...(kind ? { kind } : {}), years, total, ministries,
    ...(grantMinistries.length ? { grantMinistries } : {}),
    repeatSingle: repeat.slice(0, VENDOR_REPEAT_LIMIT), repeatSingleCount: repeat.length,
    repeatSoleCount: [...acc.soleByPid.values()].filter(s => s.size >= 2).length });
}
vendors.sort((a, b) => b.total.contractAmount - a.total.contractAmount ||
  b.total.directGrantAmount - a.total.directGrantAmount || a.key.localeCompare(b.key));

const out: VendorsFile = {
  metadata: {
    generatedAt: new Date().toISOString(),
    sheetYears: SHEET_YEARS,
    source: '行政事業レビュー5-1の契約方式等と5-2の支出先ブロックのつながり。シート年度 N は年度 N−1 の実績',
    inclusion: '契約（入札・随意契約・国庫債務負担行為）または国から直接の補助金等・運営費交付金がある事業者。集約行を除く',
    notes: [
      '契約は法人番号、番号のない記載は正規化した名前でまとめる。同じ会社が番号あり・なしで別に数えられることがある',
      '補助金・交付金は有効な法人番号と明細の金額を確認できた直接交付。経由・経路未確認・その他を含めない。契約額は経由分も含むため両列を足さない',
      '1者応札率は、競争入札（一般・指名）のうち応札者数の記載がある契約に対する、応札が1者だった契約の割合（件数ベース）',
      '落札率は記載のある契約の単純平均。1者応札には特殊装備・備蓄基地など参入障壁が合理的なものを含み、率の高さは不適切さの判定ではない',
      'シート2024は元データの約14%の契約に方式が無く、生成時に落ちている',
    ],
    vendors: vendors.length,
  },
  vendors,
};
const file = path.resolve('public/data', 'vendors.json');
const text = JSON.stringify(out);
fs.writeFileSync(file, text);
fs.writeFileSync(`${file}.gz`, gzipSync(text, { level: 9 }));
console.log(JSON.stringify({ vendors: vendors.length, bytes: text.length, withRepeatSingle: vendors.filter(v => v.repeatSingleCount > 0).length }));
