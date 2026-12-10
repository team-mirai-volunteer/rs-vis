/**
 * 概算要求の過年度（FY2023〜FY2026）の 項 の一覧を作る（/budget-requests の推移）。
 *
 * - igomuni/nihon-no-yosan の参照データセット（dataset-reference-v0-r2）の明細表 CSV を、
 *   import-budget-request-igomuni.ts と同じ変換（convertIgomuniDocument）で当方の行にし、項 に組み立てる（buildRequestKouIndex）
 * - 各年度の要求書の「前年度予算額」は前年度の当初予算額なので、FY2022〜FY2025 の当初予算も並ぶ
 * - 当年度（FY2027）の 項 とのつなぎは読み込み時（app/lib/budget-request-history.ts）。当年度のデータを更新しても作り直しは要らない
 *
 * 使い方: npx tsx scripts/generate-budget-request-history.ts --dir <reference-v0.tar.gz を展開したフォルダ>
 * 出力: public/data/budget-request-history-2027.json(.gz)
 *
 * igomuni/nihon-no-yosan は MIT License。元資料は各府省（公共データ利用規約 第1.0版）。
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import type { BudgetRequestDataset, BudgetRequestDocument, BudgetRequestRecord } from '../types/budget-requests';
import type { BudgetRequestHistoryFile, PastKouTuple } from '../types/budget-request-kou';
import { attachRequestKouHistory, buildRequestKouIndex } from '../app/lib/budget-request-kou';
import { historyKey, type HistoryKou } from '../app/lib/budget-request-history';

import { sourceDocument } from './budget-requests-discover';
import { convertIgomuniDocument, IGOMUNI_RELEASE } from './import-budget-request-igomuni';

export const HISTORY_FY = 2027;
export const PAST_YEARS = [2023, 2024, 2025, 2026];

const sha256 = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');

/** igomuni の発行元の呼び方 → 当方のデータセットの府省名 */
const MINISTRY_ALIASES: Record<string, string> = { 内閣本府: '内閣府', 東日本大震災復興: '復興庁', 皇室費: '宮内庁' };

interface FreezeDocument { publisherAuthority: string; account: string; accountType: string; sourceUrl: string }
interface ManifestSource { year: string; sourceUrl: string; files: Record<string, string> }

/** igomuni の 1 年度分を 項 の一覧にする */
export function pastYearKou(dir: string, year: number, read: (relative: string) => string, log: (line: string) => void = () => {}): HistoryKou[] {
  const manifest = JSON.parse(readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  const sources: ManifestSource[] = (Array.isArray(manifest.sources) ? manifest.sources : Object.values(manifest.sources) as ManifestSource[])
    .filter((source: ManifestSource) => Number(source.year) === year);
  const freeze: { documents: FreezeDocument[] } = JSON.parse(read(`budget-request/${year}/pdf-corpus-freeze.json`));
  const authority = new Map(freeze.documents.map(doc => [doc.sourceUrl, doc]));
  const documents: BudgetRequestDocument[] = [];
  const records: BudgetRequestRecord[] = [];
  let skipped = 0;
  for (const source of sources) {
    if (!source.files['detail-table']) { skipped++; continue; }
    const meta = authority.get(source.sourceUrl);
    const ministry = MINISTRY_ALIASES[meta?.publisherAuthority ?? ''] ?? meta?.publisherAuthority ?? '不明';
    const doc: BudgetRequestDocument = {
      ...sourceDocument(source.sourceUrl, '', ministry, year, `${year - 1}-09-01T00:00:00.000Z`, null, meta?.accountType === 'general' ? '一般会計' : meta?.account ?? null, 'accounting_table'),
      status: 'extracted', hash: sha256(source.sourceUrl), retrievedAt: null,
    };
    const optional = (key: string) => source.files[key] ? read(source.files[key]) : '';
    const converted = convertIgomuniDocument(doc, { cover: optional('cover'), totalTable: optional('total-table'), detailTable: read(source.files['detail-table']), plainText: optional('plain-text') });
    documents.push(doc);
    records.push(...converted.records);
  }
  const data = { requestedFY: year, documents, records } as unknown as BudgetRequestDataset;
  const index = buildRequestKouIndex(data, null);
  log(`FY${year}: 資料 ${documents.length}（明細表なし ${skipped}）・行 ${records.length}・項 ${index.rows.length}`);
  return index.rows.map(row => ({ key: historyKey(row), account: row.account, organization: row.organization, kouName: row.kouName, ministries: row.ministries,
    requestYen: row.requestYen, previousYen: row.previousYen, url: row.url, page: row.page }));
}


function loadDataset(fy: number): BudgetRequestDataset {
  const base = path.join(process.cwd(), 'public', 'data', `budget-requests-${fy}.json`);
  return existsSync(base) ? JSON.parse(readFileSync(base, 'utf8')) : JSON.parse(gunzipSync(readFileSync(`${base}.gz`)).toString('utf8'));
}

async function main() {
  const args = process.argv.slice(2);
  const i = args.indexOf('--dir');
  const dir = i >= 0 ? path.resolve(args[i + 1]) : null;
  if (!dir) throw new Error('使い方: generate-budget-request-history.ts --dir <reference-v0 を展開したフォルダ>');
  const manifest = JSON.parse(readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  const hashes = new Map<string, { sha256: string }>(Array.isArray(manifest.files) ? manifest.files : Object.entries(manifest.files));
  const read = (relative: string) => {
    const bytes = readFileSync(path.join(dir, relative));
    const expected = hashes.get(relative)?.sha256;
    if (!expected || sha256(bytes) !== expected) throw new Error(`igomuni の manifest と SHA-256 が一致しません: ${relative}`);
    return bytes.toString('utf8');
  };
  const past = PAST_YEARS.map(year => ({ year, rows: pastYearKou(dir, year, read, line => console.log(line)) }));
  // URL は表に寄せ、行は配列にして小さくする
  const urls: string[] = [], urlIndex = new Map<string, number>();
  const urlId = (url: string) => { let i = urlIndex.get(url); if (i === undefined) { i = urls.length; urls.push(url); urlIndex.set(url, i); } return i; };
  const generalTotals = past.map(({ year, rows }) => {
    const general = rows.filter(row => row.account === '一般会計');
    return { fy: year, requestYen: general.reduce((sum, row) => sum + (row.requestYen ?? 0), 0), previousYen: general.reduce((sum, row) => sum + (row.previousYen ?? 0), 0), kou: general.length };
  });
  for (const total of generalTotals) console.log(`FY${total.fy} 一般会計の項の合計: 要求 ${(total.requestYen / 1e12).toFixed(2)}兆円・前年度 ${(total.previousYen / 1e12).toFixed(2)}兆円（項 ${total.kou}）`);
  const file: BudgetRequestHistoryFile = {
    schemaVersion: 2, requestedFY: HISTORY_FY, years: PAST_YEARS, generatedAt: new Date().toISOString(),
    source: `${IGOMUNI_RELEASE}（FY${PAST_YEARS[0]}〜FY${PAST_YEARS.at(-1)} の明細表 CSV）`,
    generalTotals, urls,
    past: Object.fromEntries(past.map(({ year, rows }) => [String(year), rows.map((row): PastKouTuple =>
      [row.account, row.organization, row.kouName, row.ministries, row.requestYen, row.previousYen, urlId(row.url), row.page])])),
  };
  // 当年度のデータセットとつないだときの件数（確認用。つなぎ自体は画面の読み込み時に行う）
  const index = attachRequestKouHistory(buildRequestKouIndex(loadDataset(HISTORY_FY), null), file);
  console.log(JSON.stringify(index.historyStats, null, 2));
  const out = path.join(process.cwd(), 'public', 'data', `budget-request-history-${HISTORY_FY}.json`);
  const json = JSON.stringify(file);
  writeFileSync(out, json);
  writeFileSync(`${out}.gz`, gzipSync(json, { level: 9 }));
  console.log(`${(json.length / 1024).toFixed(0)} KB`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(error => { console.error(error); process.exitCode = 1; });
