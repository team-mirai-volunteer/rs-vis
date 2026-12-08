/**
 * 公開元が当方の自動取得を拒否する府省（経済産業省・公正取引委員会）の概算要求書を、
 * igomuni/nihon-no-yosan の参照データセット（GitHub Release `dataset-reference-v0-r2` の reference-v0.tar.gz）
 * にある明細表 CSV から取り込む。
 *
 * - 対象は scripts/data/budget-request-manual-sources.json の URL（府省・掲載ページもそこから取る）
 * - データセットの manifest.json の SHA-256 で、使う CSV・文字起こしがすべて改変されていないことを確かめる
 * - 資料の hash は igomuni が記録した原本 PDF の SHA-256。当方は原本を持たないため、再抽出（reprocess）の対象外
 * - 階層: 組織は表紙の（組織）一覧、項は総表に出る 3 桁コード行。明細表でそれ以外の 3 桁・2 桁コード行は事項内の小区分
 * - 目細（02-0100 職員俸給 など）は取り込まない（目の内訳で、目の額と重複する）
 * - 原文（rawQuote）は igomuni の文字起こしの該当行
 *
 * 当方で原本を取得できるようになったら、通常の取得（fetch-budget-requests / ingest-budget-request-ministry）が
 * 原本から抽出し直して置き換える。手で保存した原本がある場合は import-budget-request-manual.ts を使う。
 *
 * 使い方: npx tsx scripts/import-budget-request-igomuni.ts --dir <reference-v0.tar.gz を展開したフォルダ> [--fy 2027]
 * 実行後: npm run validate:budget-requests && npm run generate-budget-request-links
 *
 * igomuni/nihon-no-yosan は MIT License。元資料は各府省（公共データ利用規約 第1.0版）。
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import type { BudgetRequestDataset, BudgetRequestDocument, BudgetRequestRecord, RequestAmount } from '../types/budget-requests';
import { sourceDocument } from './budget-requests-discover';
import { parseRequestAmount, validateRequestSubtotals } from './budget-requests-extract';
import { assembleDataset } from './ingest-budget-request-ministry';
import type { ManualSource } from './import-budget-request-manual';

export const IGOMUNI_RELEASE = 'igomuni/nihon-no-yosan dataset-reference-v0-r2';
export const IGOMUNI_NOTE_PREFIX = '外部抽出:';
export const igomuniNote = (pdfSha256: string) =>
  `${IGOMUNI_NOTE_PREFIX} 公開元が当方の自動取得を拒否するため、${IGOMUNI_RELEASE} の明細表 CSV から変換しました（原本 PDF の SHA-256 は igomuni の記録。当方は原本を保持していないため再抽出の対象外）`;
const METHOD = 'igomuni-reference-v0-detail-table';

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = '', quoted = false;
  const body = text.replace(/^﻿/, '');
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (quoted) {
      if (ch === '"' && body[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && body[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += ch;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows.filter(r => r.some(cell => cell !== ''));
}
const objects = (text: string) => {
  const [header, ...rows] = parseCsv(text);
  return rows.map(cells => Object.fromEntries(header.map((name, i) => [name, cells[i] ?? ''])) as Record<string, string>);
};
/** igomuni の CSV はコードの区切りに U+2011（改行しないハイフン）を使い、改行位置に空白が入ることがある */
const normalizeCode = (value: string) => value.replace(/[‐-―−]/g, '-').replace(/\s+/g, '');
const sha256 = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');

const CODE_PATTERNS: Record<string, RegExp> = {
  CODE_5_4_2_4: /^(\d{5}[-‑]\s*\d{1,4}[-‑]\s*\d{2}[-‑]\s*\d{4})\s*(.*)$/,
  DETAIL: /^(\d{2}[-‑]\d{2})\s*(.*)$/,
  CODE3: /^(\d{3})\s+(.*)$/,
  CODE2: /^(\d{2})\s+(.*)$/,
  CODE1: /^(\d)\s+(.*)$/,
};
export function splitCode(rowType: string, text: string): { code: string; name: string } | null {
  const match = CODE_PATTERNS[rowType]?.exec(text.trim());
  return match ? { code: normalizeCode(match[1]), name: match[2].replace(/\s+/g, '') } : null;
}

export interface IgomuniSourceFiles { cover: string; totalTable: string; detailTable: string; plainText: string }
interface Level { record: BudgetRequestRecord; codes: string[] }

/** 1 書分の CSV を、当方のデータセットの行（itemCodes・parentId の階層つき）に変換する */
export function convertIgomuniDocument(doc: BudgetRequestDocument, files: IgomuniSourceFiles): { records: BudgetRequestRecord[]; validation: string[]; skipped: number } {
  const cover = objects(files.cover);
  const total = objects(files.totalTable);
  const detail = objects(files.detailTable);
  const lines = files.plainText.split(/\r?\n/);
  // 表紙が無い書（総表・明細表から始まる抜粋版）は、明細表の先頭の見出し（`9905 エネルギー対策特別会計(…)`）、それも無ければ資料の会計で補う
  const context = detail.find(row => row.row_type === 'CONTEXT')?.['事項']?.replace(/^\d+\s*/, '').replace(/\s+/g, '') ?? '';
  const header = (cover.find(row => row.kind === 'HEADER')?.name ?? '').replace(/\s+/g, '') || context || doc.account || '';
  const special = /特別会計/.test(header);
  const account = special ? header.match(/^(.*?特別会計)/)?.[1] ?? doc.account : '一般会計';
  // 組織: 表紙の（組織）一覧と、総表で 3 桁コードの直後にまた 3 桁コードが来る行（組織 → 最初の項）
  const orgKeys = new Set(cover.filter(row => row.kind === 'SCOPE' && row.marker.includes('組織')).map(row => `${row.code}|${row.name.replace(/\s+/g, '')}`));
  const kouKeys = new Set<string>();
  total.forEach((row, i) => {
    if (row.row_type !== 'CODE3') return;
    const parsed = splitCode('CODE3', row['区分']);
    if (!parsed) return;
    const key = `${parsed.code}|${parsed.name}`;
    if (total[i + 1]?.row_type === 'CODE3') orgKeys.add(key); else if (!orgKeys.has(key)) kouKeys.add(key);
  });
  // 総表が別の PDF にある分冊（文部科学省など）でも項を拾えるよう、明細表で直後に事項（NN-NN）が来る 3 桁コード行も項とする
  const detailRows = objects(files.detailTable).filter(row => row.row_type !== 'CONTEXT');
  detailRows.forEach((row, i) => {
    if (row.row_type !== 'CODE3' || detailRows[i + 1]?.row_type !== 'DETAIL') return;
    const parsed = splitCode('CODE3', row['事項']);
    if (parsed && !orgKeys.has(`${parsed.code}|${parsed.name}`)) kouKeys.add(`${parsed.code}|${parsed.name}`);
  });
  const amountColumns = Object.keys(detail[0] ?? {});
  const [previousColumn, requestColumn] = [amountColumns[2], amountColumns[3]];
  const records: BudgetRequestRecord[] = [];
  const validation: string[] = [];
  let skipped = 0;
  let base: Level | null = null;      // 会計（特会）または組織
  let subaccount: Level | null = null; // 勘定
  let org: Level | null = null;
  let kou: Level | null = null;
  let jiko: Level | null = null;
  let group: Level | null = null;
  let mokuParent: Level | null = null;
  let subaccountName: string | null = null;
  const amount = (raw: string): RequestAmount => raw.trim() ? parseRequestAmount(raw, '千円') : { valueYen: null, status: 'blank', raw: '' };
  const make = (row: Record<string, string>, codes: string[], name: string, parent: Level | null, flag: BudgetRequestRecord['aggregationFlag']): Level => {
    const start = Number(row.source_line_start), end = Number(row.source_line_end);
    const quote = Number.isInteger(start) && start > 0 ? lines.slice(start - 1, (Number.isInteger(end) && end >= start ? end : start)).map(line => line.trim()).join('\n') : '';
    const record: BudgetRequestRecord = {
      id: `br-${sha256(`${doc.id}:igomuni:${row.row_index}`).slice(0, 24)}`, documentId: doc.id,
      requestedFY: doc.requestedFY, publicationFY: null, sheetFY: null, ministry: doc.ministry,
      department: special ? null : org?.record.projectName ?? null, account, subaccount: subaccountName,
      itemCodes: codes, requestNumber: row['要求番号']?.trim() || null, projectName: name,
      amounts: { request: amount(row[requestColumn] ?? ''), demand: { valueYen: null, status: 'blank', raw: '' }, specialInvestment: { valueYen: null, status: 'blank', raw: '' } },
      originalUnit: '千円', previousYear: amount(row[previousColumn] ?? ''), previousYearComparisonBasis: `${doc.requestedFY - 1}年度予算額（原表の前年度予算額）`,
      documentType: 'accounting_table', parentId: parent?.record.id ?? null, aggregationFlag: flag,
      provenance: { url: doc.url, page: Number(row.source_page) || null, cell: `igomuni:row=${row.row_index};lines=${row.source_line_start}-${row.source_line_end}`,
        rawQuote: quote || row['事項'], hash: doc.hash!, retrievedAt: doc.retrievedAt ?? doc.lastAttemptAt, extractionMethod: METHOD,
        validation: row.parse_status && row.parse_status !== 'PARSED' ? [`igomuni parse_status=${row.parse_status}`] : [] },
      rsLink: { status: 'unmatched', projectIds: [], sheetFY: null, evidence: null },
    };
    records.push(record);
    return { record, codes };
  };
  for (const row of detail) {
    const type = row.row_type;
    if (type === 'CONTEXT') continue;
    if (type === 'CODE_NN_NNNN') { skipped++; continue; }
    const parsed = splitCode(type, row['事項']);
    if (!parsed) { validation.push(`igomuni 行 ${row.row_index} を解釈できません: ${row['事項']}`); continue; }
    const key = `${parsed.code}|${parsed.name}`;
    if (type === 'CODE2' && !kou && !org) { // 特会の会計（05 エネルギー対策 など）。復興特会の所管行（31 復興庁）は会計の下に重ねない
      if (!base) base = make(row, [parsed.code], parsed.name, null, 'subtotal'); // 既存の抽出と同じく、府省別合計（total）は一般会計の組織行だけ
      continue;
    }
    if (type === 'CODE1' && (!kou || /勘定$/.test(parsed.name))) { // 勘定。1 書に複数の勘定がある（年金特会など）ときは項の後にも来る
      org = kou = jiko = group = mokuParent = null;
      subaccountName = parsed.name;
      subaccount = make(row, [...(base?.codes ?? []), parsed.code], parsed.name, base, 'subtotal');
      continue;
    }
    if (type === 'CODE3' && orgKeys.has(key)) {
      org = make(row, [parsed.code], parsed.name, special ? base : null, special ? 'subtotal' : 'total');
      if (!special) org.record.department = parsed.name;
      kou = jiko = group = mokuParent = null;
      continue;
    }
    if (type === 'CODE3' && kouKeys.has(key)) {
      const parent = org ?? subaccount ?? base;
      const prefix = org ? org.codes : subaccount ? subaccount.codes : base ? base.codes : [];
      kou = make(row, [...prefix, parsed.code], parsed.name, parent, 'subtotal');
      jiko = group = null; mokuParent = kou;
      continue;
    }
    if (type === 'DETAIL') {
      if (!kou) { validation.push(`igomuni 行 ${row.row_index}: 項の前に事項があります`); continue; }
      jiko = make(row, [...kou.codes, parsed.code], parsed.name, kou, 'subtotal');
      group = null; mokuParent = jiko;
      continue;
    }
    if (type === 'CODE3' || type === 'CODE2' || type === 'CODE1') { // 事項内の小区分（001 人件費 など）
      const parent = jiko ?? kou;
      if (!parent) { validation.push(`igomuni 行 ${row.row_index}: 項の前に小区分があります`); continue; }
      group = make(row, [...parent.codes, parsed.code], parsed.name, parent, 'subtotal');
      mokuParent = group;
      continue;
    }
    if (type === 'CODE_5_4_2_4') {
      if (!mokuParent) { validation.push(`igomuni 行 ${row.row_index}: 項の前に目があります`); continue; }
      make(row, [...mokuParent.codes, parsed.code], parsed.name, mokuParent, 'detail');
      continue;
    }
    validation.push(`igomuni 行 ${row.row_index}: 未対応の行種別 ${type}`);
  }
  // 小区分の入れ子は CSV から復元できない（字下げが無い）ので、小計の不一致は注記にとどめる
  const mismatches = validateRequestSubtotals(records);
  if (mismatches.length) validation.push(`小計の不一致 ${mismatches.length} 件（小区分の入れ子を CSV から復元できないことによるものを含む）`);
  return { records, validation, skipped };
}

interface IgomuniManifest { files: Record<string, { sha256: string; bytes: number }> | [string, { sha256: string; bytes: number }][]; sources: IgomuniSource[] | Record<string, IgomuniSource> }
interface IgomuniSource { year: string; slug: string; domain: string; sourceUrl: string; pdf: { sha256: string; bytes: number; pageCount: number; acquisition: string }; terms: { status: string }; files: Record<string, string> }

export function importIgomuni(data: BudgetRequestDataset, sources: ManualSource[], options: { dir: string; now: string; retrievedAt: string; log?: (line: string) => void }) {
  const { dir, now, retrievedAt } = options;
  const log = options.log ?? (() => {});
  const manifest: IgomuniManifest = JSON.parse(readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  const hashes = new Map(Array.isArray(manifest.files) ? manifest.files : Object.entries(manifest.files));
  const bySourceUrl = new Map((Array.isArray(manifest.sources) ? manifest.sources : Object.values(manifest.sources))
    .filter(source => Number(source.year) === data.requestedFY).map(source => [source.sourceUrl, source]));
  const read = (relative: string) => {
    const bytes = readFileSync(path.join(dir, relative));
    const expected = hashes.get(relative)?.sha256;
    if (!expected || sha256(bytes) !== expected) throw new Error(`igomuni の manifest と SHA-256 が一致しません: ${relative}`);
    return bytes.toString('utf8');
  };
  const next: BudgetRequestDataset = structuredClone(data);
  const documents = new Map(next.documents.map(doc => [doc.id, doc]));
  const records = new Map<string, BudgetRequestRecord[]>();
  for (const record of next.records) records.set(record.documentId, [...(records.get(record.documentId) ?? []), record]);
  const imported: string[] = [], missing: string[] = [];
  for (const source of sources.filter(item => item.requestedFY === next.requestedFY)) {
    const entry = bySourceUrl.get(source.url);
    if (!entry) { missing.push(source.url); continue; }
    const existing = documents.get(sourceDocument(source.url, '', source.ministry, source.requestedFY, now, null, null, 'accounting_table').id);
    // 当方が原本から抽出済みなら、そちらを優先する
    if (existing?.hash && !existing.validation.some(note => note.startsWith(IGOMUNI_NOTE_PREFIX))) { log(`skip (own extraction) ${source.url}`); continue; }
    const files = { cover: read(entry.files.cover), totalTable: read(entry.files['total-table']), detailTable: read(entry.files['detail-table']), plainText: read(entry.files['plain-text']) };
    const coverRows = objects(files.cover);
    const title = [coverRows.find(row => row.kind === 'TITLE')?.name, coverRows.find(row => row.kind === 'HEADER')?.name].filter(Boolean).join('（') + (coverRows.some(row => row.kind === 'HEADER') ? '）' : '');
    const fresh = sourceDocument(source.url, title || source.title, source.ministry, source.requestedFY, now, source.parentUrl, source.account, 'accounting_table');
    const doc: BudgetRequestDocument = { ...(existing ?? fresh), title: title || source.title, account: source.account, parentUrl: source.parentUrl, documentType: 'accounting_table',
      status: 'extracted', retrievedAt, lastAttemptAt: existing?.lastAttemptAt ?? now, hash: entry.pdf.sha256, revision: 1, revisions: [{ hash: entry.pdf.sha256, retrievedAt, revision: 1 }],
      contentType: 'application/pdf', error: null, recordCount: 0, validation: [] };
    const converted = convertIgomuniDocument(doc, files);
    doc.recordCount = converted.records.length;
    doc.status = converted.validation.some(note => !note.startsWith('小計の不一致')) ? 'partial' : 'extracted';
    doc.validation = [igomuniNote(entry.pdf.sha256), `取得: igomuni ${entry.pdf.acquisition === 'manual' ? '手動取得' : '自動取得'}（${entry.pdf.pageCount} ページ）・利用条件 ${entry.terms.status}`,
      ...(converted.skipped ? [`目細 ${converted.skipped} 行は目の内訳のため取り込んでいません`] : []), ...converted.validation];
    documents.set(doc.id, doc);
    records.set(doc.id, converted.records);
    imported.push(`${doc.status} ${doc.recordCount} rows ${source.url}`);
    log(`${doc.status} ${doc.recordCount} rows ${source.url}`);
  }
  return { dataset: assembleDataset(next, documents, records, now), imported, missing };
}

async function main() {
  const args = process.argv.slice(2);
  const option = (name: string, fallback?: string) => { const i = args.indexOf(name); return i < 0 ? fallback : args[i + 1]; };
  const dir = option('--dir');
  if (!dir) throw new Error('使い方: import-budget-request-igomuni.ts --dir <reference-v0 を展開したフォルダ> [--fy 2027]');
  const fy = Number(option('--fy', '2027'));
  // igomuni の dataset-reference-v0-r2 の公開日時。原本の取得日時は igomuni の記録に無いため、これを取得日時とする
  const retrievedAt = option('--retrieved-at', '2026-11-11T07:44:56.000Z')!;
  const base = path.join(process.cwd(), 'public', 'data', `budget-requests-${fy}.json`);
  const data: BudgetRequestDataset = existsSync(base) ? JSON.parse(readFileSync(base, 'utf8')) : JSON.parse(gunzipSync(readFileSync(`${base}.gz`)).toString('utf8'));
  const sources: ManualSource[] = JSON.parse(readFileSync(path.join(process.cwd(), 'scripts', 'data', 'budget-request-manual-sources.json'), 'utf8')).sources;
  const { dataset, imported, missing } = importIgomuni(data, sources, { dir: path.resolve(dir), now: new Date().toISOString(), retrievedAt, log: line => console.log(line) });
  const json = JSON.stringify(dataset);
  writeFileSync(base, json);
  writeFileSync(`${base}.gz`, gzipSync(json, { level: 9 }));
  console.log(JSON.stringify({ imported, missing, records: dataset.records.length }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(error => { console.error(error); process.exitCode = 1; });
