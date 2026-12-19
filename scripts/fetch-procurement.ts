/**
 * 調達ポータルの落札実績オープンデータ（全件データ）の年度別 zip を取得する。仕様: docs/procurement.md
 *
 *   npx tsx scripts/fetch-procurement.ts                  # 今年度と前年度
 *   npx tsx scripts/fetch-procurement.ts --years 2023-2026
 *
 * 保存先は data/download/p-portal/（Git 管理外）。取得した zip ごとの URL・SHA-256・行数を manifest.json に書く。
 * 全件データは前月末時点の公表分なので、月 1 回の取り直しで足りる。
 * 指定外の年度は、manifest にある前回の記録を残す。
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  P_PORTAL_SPEC_URL, fiscalYearOf, parseCsv, procurementZipName, procurementZipUrl, readSingleZip, sha256,
  type ProcurementCodeTables,
} from './procurement-build';

export const DOWNLOAD_DIR = join('data', 'download', 'p-portal');
export const MANIFEST_PATH = join(DOWNLOAD_DIR, 'manifest.json');
export const CODE_TABLES_PATH = join('scripts', 'data', 'p-portal-code-tables.json');
const MAX_BYTES = 200 * 1024 * 1024;
const USER_AGENT = 'rs-vis-procurement/1.0 (+https://github.com/team-mirai-volunteer/rs-vis)';

export interface ProcurementDownloadFile {
  year: number;
  file: string;
  url: string;
  sha256: string;
  bytes: number;
  csvSha256: string;
  rows: number;
  retrievedAt: string;
}
export interface ProcurementDownloadManifest {
  schemaVersion: 1;
  spec: { url: string; sha256: string; bytes: number; retrievedAt: string; matchesCodeTables: boolean };
  files: ProcurementDownloadFile[];
}

export function parseYears(arg: string | undefined, today = new Date()): number[] {
  const fy = fiscalYearOf(today);
  if (!arg) return [fy - 1, fy];
  const years = new Set<number>();
  for (const part of arg.split(',')) {
    const m = /^(\d{4})(?:-(\d{4}))?$/.exec(part.trim());
    if (!m) throw new Error(`--years の書式が合わない: ${part}`);
    const a = Number(m[1]), b = Number(m[2] ?? m[1]);
    if (a > b || a < 2013 || b > fy) throw new Error(`--years の範囲が合わない（2013〜${fy}）: ${part}`);
    for (let y = a; y <= b; y++) years.add(y);
  }
  return [...years].sort((x, y) => x - y);
}

async function download(url: string): Promise<Buffer> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(120_000), headers: { 'User-Agent': USER_AGENT } });
      if (!res.ok) { await res.body?.cancel(); throw new Error(`HTTP ${res.status}`); }
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length === 0) throw new Error('応答本文が空');
      if (buf.length > MAX_BYTES) throw new Error('200 MB を超えた');
      return buf;
    } catch (e) {
      if (attempt >= 1) throw new Error(`${url}: ${(e as Error).message}`);
      await new Promise(r => setTimeout(r, 3_000));
    }
  }
}

async function writeAtomic(path: string, data: Buffer | string): Promise<void> {
  const tmp = `${path}.tmp`;
  await writeFile(tmp, data);
  await rename(tmp, path);
}

async function main(): Promise<void> {
  const i = process.argv.indexOf('--years');
  const years = parseYears(i >= 0 ? process.argv[i + 1] : undefined);
  await mkdir(DOWNLOAD_DIR, { recursive: true });
  const prev: ProcurementDownloadManifest | null = existsSync(MANIFEST_PATH) ? JSON.parse(await readFile(MANIFEST_PATH, 'utf8')) : null;
  const codes = JSON.parse(await readFile(CODE_TABLES_PATH, 'utf8')) as ProcurementCodeTables;

  const spec = await download(P_PORTAL_SPEC_URL);
  const specSha = sha256(spec);
  const matchesCodeTables = specSha === codes.source.sha256;
  await writeAtomic(join(DOWNLOAD_DIR, 'rakusatsuopendata.pdf'), spec);
  if (!matchesCodeTables) {
    console.warn(`⚠️ 仕様書の PDF が、コード表の作成元（${codes.source.edition}）と違う。府省コード・入札方式コードが増えていないか確かめ、${CODE_TABLES_PATH} を更新すること`);
  }

  const files = new Map((prev?.files ?? []).map(f => [f.year, f]));
  for (const year of years) {
    const url = procurementZipUrl(year);
    const zip = await download(url);
    const { data } = readSingleZip(zip);
    const rows = parseCsv(data.toString('utf8').replace(/^﻿/, '')).filter(r => !(r.length === 1 && r[0] === '')).length;
    const file = procurementZipName(year);
    await writeAtomic(join(DOWNLOAD_DIR, file), zip);
    const before = files.get(year);
    files.set(year, { year, file, url, sha256: sha256(zip), bytes: zip.length, csvSha256: sha256(data), rows, retrievedAt: new Date().toISOString() });
    const change = !before ? '新規' : before.csvSha256 === sha256(data) ? '変更なし' : `更新（${before.rows} → ${rows} 行）`;
    console.log(`${year}年度: ${rows.toLocaleString()} 行、${(zip.length / 1e6).toFixed(1)} MB（${change}）`);
  }

  const manifest: ProcurementDownloadManifest = {
    schemaVersion: 1,
    spec: { url: P_PORTAL_SPEC_URL, sha256: specSha, bytes: spec.length, retrievedAt: new Date().toISOString(), matchesCodeTables },
    files: [...files.values()].sort((a, b) => a.year - b.year),
  };
  await writeAtomic(MANIFEST_PATH, `${JSON.stringify(manifest, null, 1)}\n`);
  console.log(`✅ ${MANIFEST_PATH}`);
}

if (process.argv[1] && /fetch-procurement\.ts$/.test(process.argv[1])) {
  main().catch(e => { console.error(e); process.exit(1); });
}
