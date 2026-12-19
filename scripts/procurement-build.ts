/**
 * 調達ポータルの落札実績（全件データの CSV）を検査し、年度ファイルにする純粋関数。仕様: docs/procurement.md
 *
 * 検査と zip の読み方は igomuni/nihon-no-yosan（MIT License, Copyright (c) 2026 igomuni）の
 * packages/pipeline/src/build/procurement.ts を移植した。
 *
 * 全行を検査し、合わない行があれば止まる。行を捨てたり直したりはしない。
 *   - 8 列ある
 *   - 調達案件番号が 19 桁の数字
 *   - 案件名と落札者が空でない
 *   - 落札決定日が実在する日付で、ファイルの年度（4 月〜翌 3 月）に入る
 *   - 落札価格が小数 2 桁までの数字で、数値に直して書き戻すと元の文字になる
 *   - 府省コードと入札方式コードが仕様書の表にある
 *   - 法人番号が空か 13 桁の数字
 */
import { createHash } from 'node:crypto';
import * as zlib from 'node:zlib';
import type { ProcurementRow, ProcurementYearData } from '../types/procurement';

export interface ProcurementCodeTables {
  source: { name: string; url: string; edition: string; bytes: number; sha256: string };
  ministries: [string, string][];
  methods: [string, string][];
}

export const P_PORTAL_PAGE = 'https://www.p-portal.go.jp/pps-web-biz/UAB02/OAB0201';
export const P_PORTAL_TERMS = 'https://www.p-portal.go.jp/pps-web-biz/resources/app/html/sitepolicy.html';
export const P_PORTAL_SPEC_URL = 'https://www.p-portal.go.jp/pps-web-biz/resources/app/pdf/rakusatsuopendata.pdf';
export const P_PORTAL_CREDIT = '出典：調達ポータル（https://www.p-portal.go.jp/）の落札実績オープンデータを加工して作成';
export const PROCUREMENT_SUM_NOTE = '落札価格の合計は支出の総額ではない。単価契約の単価など総額でない値も含みうるが、原本の列からは区別できない';

/** 年度ファイルの zip の URL（ページの「ダウンロード」ボタンが呼ぶ API） */
export const procurementZipUrl = (year: number): string =>
  `https://api.p-portal.go.jp/pps-web-biz/UAB03/OAB0301?fileversion=v001&filename=successful_bid_record_info_all_${year}.zip`;
export const procurementZipName = (year: number): string => `successful_bid_record_info_all_${year}.zip`;

export const sha256 = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');

/** 日付から会計年度（4 月始まり） */
export const fiscalYearOf = (d: Date): number => (d.getUTCMonth() >= 3 ? d.getUTCFullYear() : d.getUTCFullYear() - 1);

/**
 * 中身が 1 ファイルだけの zip を展開する。対応する圧縮方式は deflate（8）と無圧縮（0）。
 * 展開後の大きさと CRC-32 を確かめる。zip64・暗号化・複数ファイルの zip ではエラーにする。
 */
export function readSingleZip(zip: Buffer): { name: string; data: Buffer } {
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 0xffff); i--) if (zip.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('zip の終端レコード（EOCD）が見つからない');
  const entries = zip.readUInt16LE(eocd + 10);
  if (entries !== 1) throw new Error(`zip のファイル数が 1 でない: ${entries}`);
  const cd = zip.readUInt32LE(eocd + 16);
  if (zip.readUInt32LE(cd) !== 0x02014b50) throw new Error('zip のセントラルディレクトリの形式が合わない');
  const flags = zip.readUInt16LE(cd + 8);
  const method = zip.readUInt16LE(cd + 10);
  const crc = zip.readUInt32LE(cd + 16);
  const csize = zip.readUInt32LE(cd + 20);
  const usize = zip.readUInt32LE(cd + 24);
  const nameLen = zip.readUInt16LE(cd + 28);
  const local = zip.readUInt32LE(cd + 42);
  if (flags & 1) throw new Error('暗号化された zip は読まない');
  if (csize === 0xffffffff || usize === 0xffffffff || local === 0xffffffff) throw new Error('zip64 は読まない');
  const name = zip.subarray(cd + 46, cd + 46 + nameLen).toString('utf8');
  if (zip.readUInt32LE(local) !== 0x04034b50) throw new Error('zip のローカルファイルヘッダの形式が合わない');
  const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
  const body = zip.subarray(start, start + csize);
  if (method !== 0 && method !== 8) throw new Error(`zip の圧縮方式に対応していない: ${method}`);
  const data = method === 8 ? zlib.inflateRawSync(body) : Buffer.from(body);
  if (data.length !== usize) throw new Error(`zip を展開した大きさが記録と合わない: ${data.length} / ${usize}`);
  if (zlib.crc32(data) !== crc) throw new Error('zip を展開した中身の CRC-32 が記録と合わない');
  return { name, data };
}

/** RFC 4180 形式の CSV を読む。引用符の中の改行・カンマ・二重引用符（""）を扱う。改行は CRLF と LF のどちらでもよい */
export function parseCsv(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); out.push(row); row = []; field = '';
    } else field += c;
  }
  if (quoted) throw new Error('CSV の引用符が閉じていない');
  if (field !== '' || row.length > 0) { row.push(field); out.push(row); }
  return out;
}

const isBlankRow = (r: string[]): boolean => r.length === 1 && r[0] === '';

/** 年度の CSV（UTF-8、BOM 付き、ヘッダ行なし）を、検査しながら年度ファイルにする */
export function buildProcurementYear(year: number, csvText: string, codes: Pick<ProcurementCodeTables, 'ministries' | 'methods'>): ProcurementYearData {
  const ministries = new Set(codes.ministries.map(([c]) => c));
  const methods = new Set(codes.methods.map(([c]) => c));
  const from = `${year}-04-01`, to = `${year + 1}-03-31`;
  const vendorIdx = new Map<string, number>();
  const vendors: [string, string][] = [];
  const rows: ProcurementRow[] = [];
  parseCsv(csvText.replace(/^﻿/, '')).forEach((r, n) => {
    if (isBlankRow(r)) return;
    const where = `${year}年度 ${n + 1}行目`;
    if (r.length !== 8) throw new Error(`${where}: 列数が 8 でない（${r.length} 列）`);
    const [caseNo, name, date, price, ministry, method, vendorName, corp] = r as [string, string, string, string, string, string, string, string];
    if (!/^\d{19}$/.test(caseNo)) throw new Error(`${where}: 調達案件番号が 19 桁の数字でない: 「${caseNo}」`);
    if (name === '') throw new Error(`${where}: 調達案件名称が空`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`)) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) {
      throw new Error(`${where}: 落札決定日が実在する日付でない: 「${date}」`);
    }
    if (date < from || date > to) throw new Error(`${where}: 落札決定日がファイルの年度（${from}〜${to}）の外にある: ${date}`);
    if (!/^\d{1,17}(\.\d{1,2})?$/.test(price)) throw new Error(`${where}: 落札価格の書式が合わない: 「${price}」`);
    const yen = Number(price);
    const [int = '', frac = ''] = price.split('.');
    if (yen.toFixed(2) !== `${int.replace(/^0+(?=\d)/, '')}.${frac.padEnd(2, '0')}`) throw new Error(`${where}: 落札価格を数値に直すと元の値と一致しない: 「${price}」`);
    if (!ministries.has(ministry)) throw new Error(`${where}: 府省コードが仕様書の表にない: 「${ministry}」`);
    if (!methods.has(method)) throw new Error(`${where}: 入札方式コードが仕様書の表にない: 「${method}」`);
    if (vendorName === '') throw new Error(`${where}: 商号又は名称が空`);
    if (corp !== '' && !/^\d{13}$/.test(corp)) throw new Error(`${where}: 法人番号が空でも 13 桁の数字でもない: 「${corp}」`);
    const key = `${vendorName}\t${corp}`;
    let v = vendorIdx.get(key);
    if (v === undefined) { v = vendors.length; vendors.push([vendorName, corp]); vendorIdx.set(key, v); }
    rows.push([caseNo, name, date, yen, ministry, method, v]);
  });
  return { schemaVersion: 1, year, vendors, rows };
}

/** 年度ファイルの落札決定日の範囲（0 行なら空文字） */
export function dateRange(data: ProcurementYearData): { dateMin: string; dateMax: string } {
  let dateMin = '', dateMax = '';
  for (const r of data.rows) {
    if (dateMin === '' || r[2] < dateMin) dateMin = r[2];
    if (r[2] > dateMax) dateMax = r[2];
  }
  return { dateMin, dateMax };
}

/** コード表の形を確かめる（コードの重複、空の名前） */
export function validateCodeTables(t: ProcurementCodeTables): void {
  for (const [label, list] of [['府省', t.ministries], ['入札方式', t.methods]] as const) {
    const seen = new Set<string>();
    if (list.length === 0) throw new Error(`${label}コードの表が空`);
    for (const [c, n] of list) {
      if (!c || !n) throw new Error(`${label}コードの表に空のコードまたは名前がある`);
      if (seen.has(c)) throw new Error(`${label}コードが重複している: ${c}`);
      seen.add(c);
    }
  }
}
