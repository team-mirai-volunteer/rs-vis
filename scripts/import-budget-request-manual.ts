/**
 * 公開元が自動取得を拒否する府省（経済産業省・公正取引委員会）の概算要求資料を、手で保存したファイルから取り込む。
 *
 * 両府省のサイトは、正直な UA（rs-vis-budget-requests/1.0）からの取得をトップページを含めて HTTP 403 で拒否する。
 * UA を偽装して突破はしない。代わりに scripts/data/budget-request-manual-sources.json の URL をブラウザで開いて保存し、
 * data/budget-requests/manual/<URL のファイル名> に置く。このツールはそのファイルを「その URL から取得した原本」として
 * 通常の取得と同じ経路（acquireDocument → SHA-256 で原本保存 → extractRequestDocument）に通す。
 * 資料には「手動取得」の注記を残し、取得日時はファイルの更新日時を使う。ファイルが無い資料は飛ばす（既存の状態を保つ）。
 *
 * 使い方: npx tsx scripts/import-budget-request-manual.ts [--fy 2027] [--dir data/budget-requests/manual]
 * 実行後: npm run validate:budget-requests && npm run generate-budget-request-links
 */
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import type { BudgetRequestDataset, BudgetRequestRecord, RequestDocumentType } from '../types/budget-requests';
import type { SourceResponse } from './fetch-budget-requests';
import { sourceDocument } from './budget-requests-discover';
import { acquireAndExtract, assembleDataset } from './ingest-budget-request-ministry';

export interface ManualSource { ministry: string; requestedFY: number; parentUrl: string; url: string; title: string; account: string | null; documentType: RequestDocumentType; }
export const MANUAL_NOTE = '手動取得: 公開元が自動取得を拒否するため、ブラウザで保存した原本を取り込みました（SHA-256 で同一性を記録）';

const CONTENT_TYPES: Record<string, string> = { '.pdf': 'application/pdf', '.csv': 'text/csv', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.xls': 'application/vnd.ms-excel', '.html': 'text/html' };
export const manualFileName = (url: string) => decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '');

export async function importManualSources(data: BudgetRequestDataset, sources: ManualSource[], options: { dir: string; now: string; cacheDir: string; log?: (line: string) => void }): Promise<{ dataset: BudgetRequestDataset; imported: string[]; missing: string[] }> {
  const { dir, now, cacheDir } = options;
  const log = options.log ?? (() => {});
  const next: BudgetRequestDataset = structuredClone(data);
  const documents = new Map(next.documents.map(doc => [doc.id, doc]));
  const records = new Map<string, BudgetRequestRecord[]>();
  for (const record of next.records) records.set(record.documentId, [...(records.get(record.documentId) ?? []), record]);
  const imported: string[] = [], missing: string[] = [];
  for (const source of sources.filter(item => item.requestedFY === next.requestedFY)) {
    const file = path.join(dir, manualFileName(source.url));
    if (!existsSync(file)) { missing.push(source.url); log(`skip (no file) ${file}`); continue; }
    const fresh = sourceDocument(source.url, source.title, source.ministry, source.requestedFY, now, source.parentUrl, source.account, source.documentType);
    const old = documents.get(fresh.id);
    // 既存の資料（過去に 403 で記録されたもの）は取得履歴・revision を引き継ぐ
    documents.set(fresh.id, old ? { ...old, title: source.title, account: source.account, parentUrl: source.parentUrl, documentType: old.hash ? old.documentType : source.documentType } : fresh);
    const retrievedAt = statSync(file).mtime.toISOString();
    const fetcher = async (url: string): Promise<SourceResponse> => {
      if (url !== source.url) throw new Error(`手動取得の対象外です: ${url}`);
      return { bytes: readFileSync(file), contentType: CONTENT_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream', url, retrievedAt };
    };
    const doc = await acquireAndExtract(fresh.id, documents, records, fetcher, { now, cacheDir, log, notes: [MANUAL_NOTE] });
    imported.push(`${doc.status} ${doc.recordCount} rows ${source.url}`);
  }
  return { dataset: assembleDataset(next, documents, records, now), imported, missing };
}

async function main() {
  const args = process.argv.slice(2);
  const option = (name: string, fallback: string) => { const i = args.indexOf(name); return i < 0 ? fallback : args[i + 1]; };
  const fy = Number(option('--fy', '2027'));
  const dir = path.resolve(option('--dir', path.join('data', 'budget-requests', 'manual')));
  const base = path.join(process.cwd(), 'public', 'data', `budget-requests-${fy}.json`);
  const data: BudgetRequestDataset = existsSync(base) ? JSON.parse(readFileSync(base, 'utf8')) : JSON.parse(gunzipSync(readFileSync(`${base}.gz`)).toString('utf8'));
  const sources: ManualSource[] = JSON.parse(readFileSync(path.join(process.cwd(), 'scripts', 'data', 'budget-request-manual-sources.json'), 'utf8')).sources;
  const { dataset, imported, missing } = await importManualSources(data, sources, { dir, now: new Date().toISOString(), cacheDir: path.join(process.cwd(), 'data', 'budget-requests', 'sources'), log: line => console.log(line) });
  if (!imported.length) { console.log(`取り込むファイルがありません。次の URL をブラウザで保存し ${dir} に置いてください:\n${missing.join('\n')}`); return; }
  const json = JSON.stringify(dataset);
  writeFileSync(base, json);
  writeFileSync(`${base}.gz`, gzipSync(json, { level: 9 }));
  console.log(JSON.stringify({ imported, missing, records: dataset.records.length }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(error => { console.error(error); process.exitCode = 1; });
