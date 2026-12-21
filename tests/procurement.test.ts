import test from 'node:test';
import assert from 'node:assert/strict';
import * as zlib from 'node:zlib';
import { buildProcurementYear, dateRange, fiscalYearOf, parseCsv, readSingleZip, validateCodeTables, type ProcurementCodeTables } from '../scripts/procurement-build';
import { parseYears } from '../scripts/fetch-procurement';
import codeTables from '../scripts/data/p-portal-code-tables.json';

const codes = codeTables as unknown as ProcurementCodeTables;
const line = (cells: string[]) => cells.map(c => `"${c.replace(/"/g, '""')}"`).join(',');
const ROW = ['0000000000000585024', '令和８～１０年度双葉町特定帰還居住区域被災建物等解体撤去等及び除染等工事（その４）', '2026-05-20', '46450000000.00', 'T1', '8002040', '前田建設工業株式会社', '4010001008789'];
const csvOf = (...rows: string[][]) => `﻿${rows.map(line).join('\r\n')}\r\n`;

/** 1 ファイルだけの zip を作る（deflate） */
function zipOf(name: string, data: Buffer): Buffer {
  const body = zlib.deflateRawSync(data);
  const n = Buffer.from(name);
  const crc = zlib.crc32(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
  local.writeUInt32LE(crc, 14); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(n.length, 26);
  const cd = Buffer.alloc(46);
  cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(8, 10);
  cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(body.length, 20); cd.writeUInt32LE(data.length, 24); cd.writeUInt16LE(n.length, 28); cd.writeUInt32LE(0, 42);
  const cdOffset = 30 + n.length + body.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(46 + n.length, 12); eocd.writeUInt32LE(cdOffset, 16);
  return Buffer.concat([local, n, body, cd, n, eocd]);
}

test('コード表: 仕様書の全件があり、重複がない', () => {
  validateCodeTables(codes);
  assert.equal(codes.ministries.length, 54);
  assert.equal(codes.methods.length, 16);
});

test('zip: 1 ファイルの zip を展開し、CRC が合わなければ止まる', () => {
  const csv = Buffer.from(csvOf(ROW));
  const zip = zipOf('a.csv', csv);
  assert.deepEqual(readSingleZip(zip), { name: 'a.csv', data: csv });
  const broken = Buffer.from(zip);
  broken.writeUInt32LE((zlib.crc32(csv) + 1) >>> 0, 30 + 5 + zlib.deflateRawSync(csv).length + 16);
  assert.throws(() => readSingleZip(broken), /CRC-32/);
});

test('CSV: 引用符の中のカンマ・改行・二重引用符を読む', () => {
  assert.deepEqual(parseCsv('"a,b","c\r\nd","e""f"\r\n"g"'), [['a,b', 'c\r\nd', 'e"f'], ['g']]);
  assert.throws(() => parseCsv('"a'), /引用符/);
});

test('年度ファイル: 落札者を表にまとめ、原本の列の順で持つ', () => {
  const unit = ['0000000000000536939', '医療用マスクの購入', '2026-06-01', '1.74', 'T1', '8002050', '株式会社テスト', ''];
  const d = buildProcurementYear(2026, csvOf(ROW, unit, unit.map((c, j) => (j === 3 ? '1.77' : c))), codes);
  assert.equal(d.rows.length, 3);
  assert.deepEqual(d.rows[0], ['0000000000000585024', ROW[1], '2026-05-20', 46450000000, 'T1', '8002040', 0]);
  assert.deepEqual(d.vendors, [['前田建設工業株式会社', '4010001008789'], ['株式会社テスト', '']]);
  assert.equal(d.rows[2][3], 1.77);
  assert.equal(d.rows[2][6], 1);
  assert.deepEqual(dateRange(d), { dateMin: '2026-05-20', dateMax: '2026-06-01' });
});

test('年度ファイル: 合わない行があれば止まる（捨てない・直さない）', () => {
  const bad = (i: number, v: string) => () => buildProcurementYear(2026, csvOf(ROW.map((c, j) => (j === i ? v : c))), codes);
  assert.throws(bad(0, '123'), /19 桁/);
  assert.throws(bad(1, ''), /名称が空/);
  assert.throws(bad(2, '2026-02-30'), /実在する日付/);
  assert.throws(bad(2, '2027-04-01'), /年度/);
  assert.throws(bad(3, '1,000'), /書式/);
  assert.throws(bad(3, '1.234'), /書式/);
  assert.throws(bad(4, 'ZZ'), /府省コード/);
  assert.throws(bad(5, '9999999'), /入札方式コード/);
  assert.throws(bad(6, ''), /商号又は名称/);
  assert.throws(bad(7, '123'), /法人番号/);
  assert.throws(() => buildProcurementYear(2026, csvOf(ROW.slice(0, 7)), codes), /列数/);
});

test('年度: 4 月始まりの会計年度と --years の解釈', () => {
  assert.equal(fiscalYearOf(new Date('2026-03-31T00:00:00Z')), 2025);
  assert.equal(fiscalYearOf(new Date('2026-04-01T00:00:00Z')), 2026);
  const today = new Date('2026-12-08T00:00:00Z');
  assert.deepEqual(parseYears(undefined, today), [2025, 2026]);
  assert.deepEqual(parseYears('2023-2025,2013', today), [2013, 2023, 2024, 2025]);
  assert.throws(() => parseYears('2027', today), /範囲/);
});
