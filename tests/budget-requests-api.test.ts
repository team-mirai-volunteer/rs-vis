import test from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { GET } from '../app/api/budget-requests/route';
import { loadBudgetRequests } from '../app/lib/api/budget-requests-loader';
import { compareRequestsByAmount, DEFAULT_REQUEST_FILTERS, filterBudgetRequests } from '../app/lib/budget-requests';
import type { BudgetRequestRecord } from '../types/budget-requests';
import { createClientToolExecutor } from '../client/lib/ai/client-tool-executor';
import { serverToolExecutor } from '../app/lib/ai/tool-executor-server';

const get = (query = '') => GET(new NextRequest(`http://localhost/api/budget-requests${query}`));

test('概算要求APIはデータ読み込み前に不正な条件を拒否する', async () => {
  for (const query of ['?fy=2026', '?fy=../2027', '?status=invalid', '?type=invalid', '?kind=invalid', '?sort=invalid', '?page=0', '?limit=500']) {
    const response = await get(query);
    assert.equal(response.status, 400, query);
    assert.equal(typeof (await response.json()).error, 'string');
  }
});

test('概算要求APIは実データの出典・集計範囲を返すか、未収録を明示する', async () => {
  const response = await get('?fy=2027&limit=1');
  const body = await response.json();
  if (response.status === 404) {
    assert.equal(body.code, 'DATA_NOT_AVAILABLE');
    assert.equal('records' in body, false, '未生成を0件の実データに見せない');
    return;
  }
  assert.equal(response.status, 200);
  assert.equal(body.requestedFY, 2027);
  assert.equal(body.metadata.stage, 'request');
  assert.equal(body.metadata.unit, 'JPY');
  assert.ok(body.metadata.notes.some((note: string) => note.includes('成立予算')));
  assert.ok(body.records.length <= 1 && body.documents.length <= 1);
  assert.ok(body.pagination.matchingRecords >= body.records.length);
  assert.ok(body.coverage.discoveredDocuments >= body.documents.length);
  assert.ok(response.headers.get('cache-control')?.includes('s-maxage'));
  assert.equal('totalAmount' in body, false);
});

test('概算要求の金額順は同額の掲載順を保ち、金額未定を末尾にする', () => {
  const data = [null, 0, 100, 100, -50, null].map((valueYen, i) =>
    ({ id: String(i), amounts: { request: { valueYen } } } as BudgetRequestRecord));
  assert.deepEqual(data.sort(compareRequestsByAmount).map(r => r.id), ['2', '3', '1', '4', '0', '5']);
});

test('教育の要求額順は全候補を並べてからページを切り、ブラウザとサーバーの上位10件を一致させる', async t => {
  const data = loadBudgetRequests();
  if (!data) return t.skip('概算要求データ未収録');
  const filtered = filterBudgetRequests(data, { ...DEFAULT_REQUEST_FILTERS, query: '教育' });
  const page = async (query = '') => {
    const res = await get(`?q=教育&limit=10${query}`);
    assert.equal(res.status, 200);
    return res.json();
  };
  const ordinary = await page();
  const sorted = await page('&sort=request');
  const next = await page('&sort=request&page=2');
  const ids = (rows: BudgetRequestRecord[]) => rows.map(r => r.id);
  const largest = [...filtered.records].sort((a, b) =>
    (b.amounts.request.valueYen ?? -Infinity) - (a.amounts.request.valueYen ?? -Infinity));
  assert.ok(largest.length > 20);
  assert.deepEqual(ids([...sorted.records, ...next.records]), ids(largest.slice(0, 20)));
  assert.deepEqual(sorted.pagination, ordinary.pagination);
  assert.deepEqual(sorted.headings, ordinary.headings);
  assert.deepEqual(ids((await page()).records), ids(filtered.records.slice(0, 10)), '通常の掲載順を変えない');
  t.mock.method(globalThis, 'fetch', (path: string) => GET(new NextRequest(new URL(path, 'http://localhost'))));
  const client = createClientToolExecutor(async () => { throw new Error('図は不要'); });
  const server = await serverToolExecutor.searchBudgetRequests('教育', '');
  assert.deepEqual(await client.searchBudgetRequests('教育', ''), server);
  assert.deepEqual(await client.searchBudgetRequests('ガバメントAI', ''),
    await serverToolExecutor.searchBudgetRequests('ガバメントAI', ''));
});
