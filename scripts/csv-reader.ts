/**
 * CSV読み込みユーティリティ
 * 正規化済みCSV（UTF-8）専用
 */

import * as fs from 'fs';
import type { CSVRow } from '@/types/rs-system';

/**
 * CSVファイルを読み込む（UTF-8）
 * @param filePath CSVファイルのパス
 * @returns パースされたCSV行の配列
 */
export function readShiftJISCSV(filePath: string): CSVRow[] {
  const content = fs.readFileSync(filePath, 'utf-8');
  return parseCSV(content);
}

/**
 * CSV文字列をパースしてオブジェクト配列に変換
 * @param content CSV文字列
 * @returns パースされたオブジェクト配列
 */
function parseCSV(content: string): CSVRow[] {
  const records = parseCSVRecords(content.replace(/^﻿/, ''));
  if (records.length === 0) {
    return [];
  }

  // ヘッダー行を取得。
  // RSシステムのCSVはダウンロード時期によってヘッダの括弧が全角「予算額（歳出予算項目ごと）」と
  // 半角「予算額(歳出予算項目ごと)」で揺れ、同一ファイル内で混在することもある
  // （例: 2-1 の「翌年度への繰越し(合計）」）。各スクリプトは半角表記で列名を参照しているので、
  // ヘッダだけ NFKC 正規化して揃える（データ本体は生値のまま）。
  const headers = records[0].map(h => h.normalize('NFKC').trim());

  const rows: CSVRow[] = [];
  for (let i = 1; i < records.length; i++) {
    const values = records[i];
    if (values.length === 1 && values[0] === '') {
      continue; // 空行をスキップ
    }
    if (values.length !== headers.length) {
      console.warn(`Record ${i + 1}: カラム数が一致しません (期待: ${headers.length}, 実際: ${values.length})`);
      continue;
    }

    const row: CSVRow = {};
    for (let j = 0; j < headers.length; j++) {
      row[headers[j]] = values[j];
    }
    rows.push(row);
  }

  return rows;
}

/**
 * CSV全体をレコード（フィールド配列）の配列に分割する（RFC 4180）。
 * 2026年版以降の公式CSVはダブルクォート内に改行を含むセル（事業概要・所見など）があるため、
 * 行単位ではなく文字単位で読む。各フィールドは前後の空白を除く（従来の挙動）。
 */
export function parseCSVRecords(content: string): string[][] {
  const records: string[][] = [];
  let fields: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < content.length; i++) {
    const char = content[i];
    if (inQuotes) {
      if (char === '"') {
        if (content[i + 1] === '"') {
          field += '"'; // エスケープされたダブルクォート
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      fields.push(field.trim());
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && content[i + 1] === '\n') i++;
      fields.push(field.trim());
      records.push(fields);
      fields = [];
      field = '';
    } else {
      field += char;
    }
  }
  if (field !== '' || fields.length > 0) {
    fields.push(field.trim());
    records.push(fields);
  }

  return records;
}

/**
 * 金額文字列を数値に変換（カンマ除去対応）
 * @param amountStr 金額文字列（例: "1,234,567"）
 * @returns 数値（千円単位）
 */
export function parseAmount(amountStr: string): number {
  const cleaned = amountStr.replace(/,/g, '').trim();
  const value = Number(cleaned);
  return isNaN(value) ? 0 : value;
}

/** 円単位の任意金額。空欄・ダッシュを0円に変換しない。 */
export function parseOptionalAmount(value: string | undefined): number | null {
  const text = (value ?? '').replace(/,/g, '').trim();
  if (['', '-', '―', '－'].includes(text)) return null;
  const amount = Number(text);
  if (!Number.isFinite(amount)) throw new Error(`Invalid amount: ${value}`);
  return amount;
}
