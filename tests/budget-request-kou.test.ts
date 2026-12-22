import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRequestKouIndex, requestKouDetail, requestKouList, resolvedAmount } from '../app/lib/budget-request-kou';
import { EMPTY_REQUEST_KOU_FILTERS, filterRequestKouRows, requestKouTotal } from '../app/lib/budget-request-kou-filter';
import type { BudgetRequestDataset, BudgetRequestRecord } from '../types/budget-requests';
import type { BudgetRequestLinksFile } from '../types/budget-request-links';

const amount = (yen: number | null) => yen === null ? { valueYen: null, status: 'blank' as const, raw: '' } : { valueYen: yen, status: 'numeric' as const, raw: String(yen) };
function rec(id: string, ministry: string, url: string, codes: string[], name: string, request: number | null, previous: number | null, parentId: string | null, extra: Partial<BudgetRequestRecord> = {}): BudgetRequestRecord {
  return { id, documentId: `d-${ministry}`, requestedFY: 2027, publicationFY: null, sheetFY: null, ministry, department: '本省', account: '一般会計', subaccount: null,
    itemCodes: codes, requestNumber: null, projectName: name, amounts: { request: amount(request), demand: amount(null), specialInvestment: amount(null) },
    originalUnit: '千円', previousYear: amount(previous), previousYearComparisonBasis: null, documentType: 'accounting_table', parentId, aggregationFlag: parentId ? 'subtotal' : 'total',
    provenance: { url, page: 3, cell: null, rawQuote: name, hash: 'h', retrievedAt: '', extractionMethod: 't', validation: [] }, rsLink: { status: 'unmatched', projectIds: [], sheetFY: null, evidence: null }, ...extra };
}
const A = 'https://www.example.go.jp/a.pdf';
// 項 100（額は空欄 → 事項・目から補う）と 項 200（新規・繰入）
const records = [
  rec('o', '甲省', A, ['010'], '本省', 300, 200, null),
  rec('k1', '甲省', A, ['010', '100'], '振興費', null, null, 'o'),
  rec('j1', '甲省', A, ['010', '100', '01-95'], '振興に必要な経費', null, null, 'k1'),
  rec('g1', '甲省', A, ['010', '100', '01-95', '001'], '人件費', 60, 50, 'j1'),
  rec('m1', '甲省', A, ['010', '100', '01-95', '001', '12345-1234-12-1234'], '庁費', 60, 50, 'g1', { aggregationFlag: 'detail' }),
  rec('m1d', '甲省', A, ['010', '100', '01-95', '001', '12345-1234-12-1234', '02-0100'], '庁費細目', 60, 50, 'm1', { aggregationFlag: 'detail' }),
  rec('g2', '甲省', A, ['010', '100', '01-95', '002'], '事業費', 140, 150, 'j1'),
  rec('m2', '甲省', A, ['010', '100', '01-95', '002', '12345-1234-12-1234'], '庁費', 40, 50, 'g2', { aggregationFlag: 'detail' }),
  rec('m3', '甲省', A, ['010', '100', '01-95', '002', '12345-9999-16-0001'], '補助金', 100, 100, 'g2', { aggregationFlag: 'detail' }),
  rec('k2', '甲省', A, ['010', '200'], '特別会計へ繰入', 100, 0, 'o'),
  rec('j2', '甲省', A, ['010', '200', '05-95'], '繰入に必要な経費', 100, 0, 'k2'),
  rec('m4', '甲省', A, ['010', '200', '05-95', '12345-0000-22-0001'], '特別会計へ繰入', 100, 0, 'j2', { aggregationFlag: 'detail' }),
];
const data: BudgetRequestDataset = { schemaVersion: 1, requestedFY: 2027, generatedAt: '2026-12-09T00:00:00Z', indexUrl: 'https://www.mof.go.jp/', records,
  documents: [{ id: 'd-甲省', url: A, title: '要求書', ministry: '甲省', account: '一般会計', documentType: 'accounting_table', parentUrl: null, requestedFY: 2027, status: 'extracted', retrievedAt: null, lastAttemptAt: '', hash: 'h', revision: 1, revisions: [], contentType: null, recordCount: records.length, error: null, validation: [] }],
  coverage: { ministries: 1, discoveredDocuments: 1, fetchedDocuments: 1, extractedDocuments: 1, records: records.length, warnings: [] } };
const links = { schemaVersion: 1, requestedFY: 2027, sheetYear: 2025, generatedAt: '', crawledMinistries: ['甲省'], ministries: [], stats: { projects: 1, linked: 1, noMatch: 0, notCrawled: 0, keys: 1, matchedKeys: 1 },
  byPid: { '42': { coverage: 'linked', unmatched: [], items: [{ ministry: '甲省', organization: '本省', kou: '振興費', moku: '補助金', rsBudgetYen: 90, rsNextRequestYen: 95, requestYen: 100, previousYen: 100, rows: 1, url: A, page: 3, documentTitle: '要求書', matchedBy: 'kou-moku' }] } } } as unknown as BudgetRequestLinksFile;

test('項から見た事業の金額も記載分を合算し、すべて空欄ならnullを返す', () => {
  const sample = structuredClone(links);
  const item = sample.byPid['42'].items[0];
  item.rsBudgetYen = null;
  item.rsNextRequestYen = 0;
  sample.byPid['42'].items.push({ ...item, moku: '庁費', rsNextRequestYen: null });
  const index = buildRequestKouIndex(data, sample);
  const project = requestKouDetail(index, requestKouList(data, index).rows[0].id)!.projects[0];
  assert.equal(project.rsBudgetYen, null);
  assert.equal(project.rsNextRequestYen, 0);
});

test('項の額が空欄なら子の額で補い、目細とは二重に数えない', () => {
  const children = new Map<string, BudgetRequestRecord[]>();
  for (const r of records) if (r.parentId) children.set(r.parentId, [...(children.get(r.parentId) ?? []), r]);
  assert.equal(resolvedAmount(records[1], children, 'request'), 200);
  assert.equal(resolvedAmount(records[1], children, 'previous'), 200);
});

test('項の一覧: 事項・目の数、新規・繰入の判定、RS 事業の対応、一般会計の合計', () => {
  const index = buildRequestKouIndex(data, links, new Map([['42', { name: '振興事業', ministry: '甲省' }]]));
  const list = requestKouList(data, index);
  assert.equal(list.rows.length, 2);
  const [k1, k2] = list.rows;
  assert.equal(k1.kouName, '振興費');
  assert.equal(k1.requestYen, 200);
  assert.equal(k1.jikouCount, 1);
  assert.equal(k1.mokuCount, 2);
  assert.equal(k1.rsProjectCount, 1);
  assert.equal(k2.pattern, 'new');
  assert.equal(k2.transfer, true);
  assert.deepEqual(list.generalAccount, { requestYen: 300, previousYen: 200, organizations: 1 });
  const detail = requestKouDetail(index, k1.id)!;
  // 小区分をまたいだ同名の目（庁費）は合算
  assert.deepEqual(detail.jikou[0].moku.map(m => [m.name, m.requestYen, m.previousYen]), [['庁費', 100, 100], ['補助金', 100, 100]]);
  assert.deepEqual(detail.projects.map(p => [p.pid, p.name, p.moku]), [['42', '振興事業', ['補助金']]]);
});

test('絞り込みと合計: 会計が 1 つのときだけ合計する', () => {
  const index = buildRequestKouIndex(data, links);
  const includes = (haystack: string, needle: string) => haystack.includes(needle);
  assert.equal(filterRequestKouRows(index.rows, { ...EMPTY_REQUEST_KOU_FILTERS, excludeTransfer: true }, includes).length, 1);
  assert.equal(filterRequestKouRows(index.rows, { ...EMPTY_REQUEST_KOU_FILTERS, change: 'new' }, includes)[0].kouName, '特別会計へ繰入');
  assert.equal(filterRequestKouRows(index.rows, { ...EMPTY_REQUEST_KOU_FILTERS, rsOnly: true }, includes)[0].kouName, '振興費');
  assert.equal(filterRequestKouRows(index.rows, { ...EMPTY_REQUEST_KOU_FILTERS, query: '振興' }, includes).length, 1);
  assert.deepEqual(requestKouTotal(index.rows), { requestYen: 300, previousYen: 200 });
  assert.equal(requestKouTotal([...index.rows, { ...index.rows[0], account: '特許特別会計' }]), null);
});

test('項の詳細から引ける事業だけを重複なく数える', () => {
  const fixture = structuredClone(links);
  const entry = fixture.byPid['42'];
  entry.items.push({ ...entry.items[0], kou: '特別会計へ繰入' });
  fixture.byPid['43'] = { ...entry, items: [{ ...entry.items[0], matchedBy: 'moku-unique' }] };
  fixture.byPid['44'] = { ...entry, items: [{ ...entry.items[0], kou: '項が未収録' }] };
  assert.equal(buildRequestKouIndex(data, fixture).rsLinkedProjects, 1);
});
