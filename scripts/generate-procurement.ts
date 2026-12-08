/**
 * 取得済みの zip（scripts/fetch-procurement.ts の出力）から、公開データを作る。ネットワークには接続しない。仕様: docs/procurement.md
 *
 *   npx tsx scripts/generate-procurement.ts                 # 2023 年度以降
 *   npx tsx scripts/generate-procurement.ts --from 2013     # 全年度
 *
 * 出力:
 *   public/data/procurement-meta.json.gz        年度ごとの行数と日付の範囲、コード表、出典
 *   public/data/procurement-{年度}.json.gz       年度ファイル（types/procurement.ts）
 * zip の SHA-256 と行数を manifest と照合し、合わなければ止まる。行の検査は procurement-build.ts。
 */
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { ProcurementMeta } from '../types/procurement';
import {
  P_PORTAL_CREDIT, P_PORTAL_PAGE, P_PORTAL_TERMS, PROCUREMENT_SUM_NOTE,
  buildProcurementYear, dateRange, readSingleZip, sha256, validateCodeTables, type ProcurementCodeTables,
} from './procurement-build';
import { CODE_TABLES_PATH, DOWNLOAD_DIR, MANIFEST_PATH, type ProcurementDownloadManifest } from './fetch-procurement';

const OUT_DIR = join('public', 'data');
export const DEFAULT_FROM_YEAR = 2023;

async function writeGz(path: string, value: unknown): Promise<number> {
  const gz = gzipSync(Buffer.from(JSON.stringify(value)), { level: 9 });
  await writeFile(`${path}.tmp`, gz);
  await rename(`${path}.tmp`, path);
  return gz.length;
}

async function main(): Promise<void> {
  const i = process.argv.indexOf('--from');
  const from = i >= 0 ? Number(process.argv[i + 1]) : DEFAULT_FROM_YEAR;
  if (!Number.isInteger(from)) throw new Error('--from には年度（西暦）を指定する');
  const dl = JSON.parse(await readFile(MANIFEST_PATH, 'utf8')) as ProcurementDownloadManifest;
  const codes = JSON.parse(await readFile(CODE_TABLES_PATH, 'utf8')) as ProcurementCodeTables;
  validateCodeTables(codes);

  const targets = dl.files.filter(f => f.year >= from);
  if (targets.length === 0) throw new Error(`${from} 年度以降の zip が ${MANIFEST_PATH} にない。先に scripts/fetch-procurement.ts を実行する`);
  const years: ProcurementMeta['years'] = [];
  for (const f of targets) {
    const zip = await readFile(join(DOWNLOAD_DIR, f.file));
    if (zip.length !== f.bytes || sha256(zip) !== f.sha256) throw new Error(`${f.year}年度の zip が manifest の記録と合わない（取得後に変わっている）`);
    const { data: csv } = readSingleZip(zip);
    if (sha256(csv) !== f.csvSha256) throw new Error(`${f.year}年度の CSV の SHA-256 が manifest の記録と合わない`);
    const built = buildProcurementYear(f.year, csv.toString('utf8'), codes);
    if (built.rows.length !== f.rows) throw new Error(`${f.year}年度の行数が manifest の記録と合わない: ${built.rows.length} / ${f.rows}`);
    const bytes = await writeGz(join(OUT_DIR, `procurement-${f.year}.json.gz`), built);
    years.push({ year: f.year, url: f.url, zipSha256: f.sha256, zipBytes: f.bytes, csvSha256: f.csvSha256, rows: f.rows, ...dateRange(built) });
    console.log(`${f.year}年度: ${f.rows.toLocaleString()} 行、落札者 ${built.vendors.length.toLocaleString()}、${(bytes / 1e6).toFixed(2)} MB`);
  }

  const meta: ProcurementMeta = {
    schemaVersion: 1,
    source: { page: P_PORTAL_PAGE, terms: P_PORTAL_TERMS, credit: P_PORTAL_CREDIT },
    retrievedAt: targets.map(f => f.retrievedAt).sort().at(-1)!,
    specEdition: codes.source.edition,
    years,
    ministries: codes.ministries,
    methods: codes.methods,
    notes: [
      PROCUREMENT_SUM_NOTE,
      '載っているのは落札が決まった案件だけ。公告中・不調の案件、応札者、契約後の変更は原本にない',
      '少額のオープンカウンタのうち、個人事業主の落札は原本に含まれない（調達ポータルの説明による）',
    ],
  };
  await writeGz(join(OUT_DIR, 'procurement-meta.json.gz'), meta);
  if (!dl.spec.matchesCodeTables) console.warn('⚠️ 取得時の仕様書がコード表の作成元と違った（コードはすべて表にあったので、出力は作成した）');
  console.log(`✅ ${OUT_DIR}/procurement-meta.json.gz（${years.length} 年度）`);
}

if (process.argv[1] && /generate-procurement\.ts$/.test(process.argv[1])) {
  main().catch(e => { console.error(e); process.exit(1); });
}
