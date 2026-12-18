/**
 * node --import tsx tools/check-award-vendors.ts [--check]
 * 年度別の事業者明細に落札者の法人番号がない場合を検出する。
 * 図・事業者データ更新時に実行。全社の名簿を画面に送らず、未照合の組だけを保持する。
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { loadVendors } from '../app/lib/api/vendors-loader';
import { loadVendorCatalog } from '../app/lib/api/vendor-payments-loader';
import type { UnifiedGraph } from '../types/unified-budget';

const data = loadVendors();
if (!data) throw Error('事業者データがありません');
const catalog = loadVendorCatalog(data);
const missing = new Set<string>();
const checked = new Set<string>();
const files = readdirSync('public/data').filter(f => /^unified-budget-\d{4}-\w+-graph\.json\.gz$/.test(f));
for (const file of files) {
  const { nodes, metadata }: UnifiedGraph = JSON.parse(gunzipSync(readFileSync('public/data/' + file)).toString());
  for (const { award } of nodes) {
    if (!award) continue;
    const year = metadata.budgetYear - (award.basis === 'prior-year' ? 1 : 0);
    const key = year + '/' + award.corporateNumber;
    if (checked.has(key)) continue;
    checked.add(key);
    const vendor = catalog.entries.get(award.corporateNumber);
    if (!vendor?.payments.some(p => p.fiscalYear === year)) missing.add(key);
  }
}
if (!checked.size) throw Error('落札データがありません');
const output = 'app/lib/unified-budget/award-vendor-missing.json';
const json = JSON.stringify([...missing].sort(), null, 2) + '\n';
if (process.argv.includes('--check')) {
  if (readFileSync(output, 'utf8').replaceAll('\r\n', '\n') !== json) throw Error('落札者と事業者の照合結果に変更があります');
} else writeFileSync(output, json);
console.log(files.length, 'graphs,', checked.size, 'vendor-years,', missing.size, 'without matching number');
