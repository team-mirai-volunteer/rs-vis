/**
 * 年金・労働保険の原表を照合してブラウザ用の内訳を作る。
 * node --import tsx scripts/generate-insurance-accounts.ts [--check] [--audit]
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { gunzipSync } from 'node:zlib';
import {
  amountTotal, INSURANCE_ACCOUNTS, INSURANCE_PERIODS, insuranceNodeId,
  type InsuranceAccount, type InsuranceBreakdown, type InsuranceDataset, type InsurancePeriod,
} from '../types/insurance-accounts';
import type { UnifiedGraph } from '../types/unified-budget';
import { amountColumn, readBudgetTables, THOUSAND_YEN, zipPath, type CsvRow } from './mof-budget-csv';
import { aggregateRevenueRows } from './unified-budget-revenue';

const output = 'app/lib/tax-burden/insurance-accounts.json';
const audit = [['年度', '基準', '特別会計', '勘定', '歳入出', '款', '項', '目', '金額（円）',
  '画面の分類', '同一会計内の相手勘定', '図の保険収入に含む', '原表ZIP', 'CSVの行（見出しは1行目）']];

function breakdown(
  account: InsuranceAccount, period: InsurancePeriod, url: string,
  tables: ReturnType<typeof readBudgetTables>, graph: UnifiedGraph,
): InsuranceBreakdown {
  const [year, basis] = period.split('-');
  const name = INSURANCE_ACCOUNTS[account];
  const settlement = basis === 'settlement';
  const subs = new Set(tables.revenue.filter(r => r.特別会計 === name).map(r => r.勘定));
  const expectedBenefits = account === 'pension'
    ? ['基礎年金勘定/基礎年金給付費', '国民年金勘定/国民年金給付費', '厚生年金勘定/保険給付費']
    : ['労災勘定/保険給付費', '雇用勘定/失業等給付金', ...(Number(year) <= 2024 ? ['雇用勘定/育児休業給付金'] : [])];
  const nodeId = insuranceNodeId(account);
  const insurance: InsuranceBreakdown['insurance'] = [];
  const benefits: InsuranceBreakdown['benefits'] = [];
  const pairs = new Map<string, { from: string; to: string; income: number; spending: number }>();

  function read(rows: CsvRow[], revenue: boolean) {
    const column = settlement ? (revenue ? '収納済歳入額(円)' : '支出済歳出額(円)') : amountColumn(rows);
    return rows.flatMap((row, i) => {
      if (row.特別会計 !== name) return [];
      const { 勘定: sub, 目名: item, 項名: category } = row;
      assert(sub && subs.has(sub) && item && category, '原表の勘定・項・目を確認してください');
      assert.match(row[column], /^\d+$/);
      const amount = Number(row[column]) * (settlement ? 1 : THOUSAND_YEN);
      assert(Number.isSafeInteger(amount));
      // 款名だけでは他会計からの受入を含む。図と同じ分類関数で目ごとに判定する。
      const inDiagram = revenue && aggregateRevenueRows([row], 'special', url).nodes[0]?.id === nodeId;
      if (revenue) assert.equal(inDiagram, amount > 0 && row.款名 === '保険収入' && item !== '一般会計より受入',
        [period, name, sub, item, '画面の集計範囲の説明と不一致'].join(' '));
      if (inDiagram) insurance.push({ sub, category, item, amount });
      const benefit = !revenue && expectedBenefits.includes(sub + '/' + item);
      if (benefit) benefits.push({ sub, item, amount });

      // 他の特別会計の勘定は含めない。1本の繰入に複数の受入行が対応する場合がある。
      const peer = [...subs].find(s => s !== sub && item === s + (revenue ? 'より受入' : 'へ繰入'));
      if (peer) {
        const [from, to] = revenue ? [peer, sub] : [sub, peer];
        const key = from + '/' + to;
        const pair = pairs.get(key) ?? { from, to, income: 0, spending: 0 };
        pair[revenue ? 'income' : 'spending'] += amount;
        pairs.set(key, pair);
      }
      const group = revenue
        ? inDiagram && item === '保険料収入' ? '対象の保険料収入' : peer ? '勘定間受入' : 'その他の歳入'
        : benefit ? '主な給付' : peer ? '勘定間繰入' : 'その他の歳出';
      audit.push([year, settlement ? '決算' : '当初予算', name, sub, revenue ? '歳入' : '歳出', row.款名 ?? '',
        category, item, String(amount), group, peer ?? '', inDiagram ? '○' : '', url, String(i + 2)]);
      return [{ sub, item, amount, other: !peer && !benefit }];
    });
  }
  const revenue = read(tables.revenue, true);
  const expenses = read(tables.expenditure, false);
  const transfers = Array.from(pairs.values(), ({ from, to, income, spending }) => {
    assert.equal(income, spending, [period, name, from, to, '繰入と受入が不一致'].join(' '));
    return { from, to, amount: spending };
  });
  const accounts = Array.from(subs, sub => {
    const out = expenses.filter(r => r.sub === sub);
    const other = out.filter(r => r.other);
    const byItem = new Map<string, number>();
    for (const { item, amount } of other) byItem.set(item, (byItem.get(item) ?? 0) + amount);
    const largest = [...byItem].sort((a, b) => b[1] - a[1])[0];
    return {
      name: sub, income: amountTotal(revenue.filter(r => r.sub === sub)), spending: amountTotal(out),
      other: amountTotal(other), largest: largest && { item: largest[0], amount: largest[1] },
    };
  });
  assert.deepEqual(benefits.map(b => b.sub + '/' + b.item).sort(), expectedBenefits.sort());
  assert.deepEqual(insurance.filter(r => r.item === '保険料収入').map(r => r.sub).sort(),
    account === 'pension' ? ['国民年金勘定', '厚生年金勘定'].sort() : ['徴収勘定']);
  const graphAccount = graph.nodes.find(n => n.id === 'acct-sp-' + name);
  assert.equal(amountTotal(revenue), graphAccount?.revenueAmount);
  assert.equal(amountTotal(expenses), graphAccount?.value);
  assert.equal(amountTotal(insurance), graph.nodes.find(n => n.id === nodeId)?.value);
  assert.equal(amountTotal(benefits) + amountTotal(transfers) + amountTotal(expenses.filter(r => r.other)), amountTotal(expenses));
  return { insurance, benefits, transfers, accounts };
}

const data = {} as InsuranceDataset;
for (const period of Object.keys(INSURANCE_PERIODS) as InsurancePeriod[]) {
  const year = Number(period.slice(0, 4));
  const suffix = period.endsWith('settlement') ? '78001' : '12001';
  const graph: UnifiedGraph = JSON.parse(gunzipSync(fs.readFileSync('public/data/unified-budget-' + period + '-graph.json.gz')).toString());
  const url = 'https://www.bb.mof.go.jp/server/' + year + '/csv/DL' + year + suffix + '.zip';
  const sha256 = createHash('sha256').update(fs.readFileSync(zipPath(year, suffix))).digest('hex');
  assert.equal(sha256, graph.metadata.revenueSources?.find(s => s.url === url)?.sha256, url);
  const tables = readBudgetTables(year, suffix);
  data[period] = { url, sha256, pension: breakdown('pension', period, url, tables, graph),
    labor: breakdown('labor', period, url, tables, graph) };
}
if (process.argv.includes('--check')) {
  assert.deepEqual(data, JSON.parse(fs.readFileSync(output, 'utf8')));
} else {
  fs.writeFileSync(output, JSON.stringify(data, null, 2) + '\n');
}
if (process.argv.includes('--audit')) {
  fs.mkdirSync('.tmp/social-insurance', { recursive: true });
  const lines = audit.map(row => row.map(cell => '"' + cell.replace(/"/g, '""') + '"').join(','));
  fs.writeFileSync('.tmp/social-insurance/原表対応表.csv', '\uFEFF' + lines.join('\r\n') + '\r\n');
}
console.log('原表とサンキー図を照合しました（' + Object.keys(data).length + '期間、' + (audit.length - 1) + '明細）');
