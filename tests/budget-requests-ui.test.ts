import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { budgetRequestResponse, DEFAULT_REQUEST_FILTERS, filterBudgetRequests, formatRequestAmount, hasRequestAmount, parseBudgetRequestFilters, recordLocation, requestSourceUrl } from '../app/lib/budget-requests';
import type { RequestAmount } from '../types/budget-requests';

const blank = (): RequestAmount => ({ valueYen: null, status: 'blank', raw: '' });
import { requestDataset, requestDocument, requestRecord } from './fixtures/budget-requests-ui';
import { PAGES, PRIMARY_PAGES, SECONDARY_PAGES } from '../components/navigation/pages';

const filters = (overrides: Partial<typeof DEFAULT_REQUEST_FILTERS> = {}) => ({ ...DEFAULT_REQUEST_FILTERS, ...overrides });

test('金額のない事項を別掲し、同一資料の直下行だけを出す', () => {
  const data = requestDataset();
  const parent = requestRecord({
    id: 'parent', projectName: 'ガバメントAI', documentType: 'accounting_table', aggregationFlag: 'subtotal',
    itemCodes: ['010', '020', '01-95', '006', '122'],
    provenance: { ...requestRecord().provenance, extractionMethod: 'pdfjs-coordinate-standard-request-table-v1' },
    amounts: { ...requestRecord().amounts, request: blank() },
  });
  const direct = requestRecord({ ...parent, id: 'direct', parentId: parent.id, projectName: '通常分',
    itemCodes: [...parent.itemCodes, '01'], amounts: requestRecord().amounts });
  data.records.push(parent, direct,
    { ...direct, id: 'otherDoc', documentId: 'doc-unsupported' },
    { ...direct, id: 'wrongCode', itemCodes: ['010', '020', '01-95', '006', '124', '01'] },
    { ...direct, id: 'grandchild', parentId: direct.id, itemCodes: [...direct.itemCodes, '999'] },
    { ...direct, id: 'failed', amounts: data.records[2].amounts });
  const query = 'ガバメントＡＩ';
  const result = budgetRequestResponse(data, filters({ query }));
  assert.equal(result.pagination.matchingRecords, 0);
  assert.deepEqual(result.headings, [{ heading: parent, children: [direct] }]);
  assert.equal(result.headings[0].children[0].amounts.request.valueYen, 0);
  assert.equal(result.recordDocuments[0].id, parent.documentId);
  for (const opts of [{}, { query, ministry: '別省' }, { query, status: 'fetch_failed' as const }]) {
    assert.equal(budgetRequestResponse(data, filters(opts)).matchingHeadings, 0);
  }
  assert.equal(budgetRequestResponse(data, filters({ query, page: 2, pageSize: 1 })).headings.length, 0);
});

test('主要ナビは サンキー図 … 事業者、補助ビューは 概算要求 → 税優遇 の順に並ぶ', () => {
  assert.equal(PRIMARY_PAGES[0].href, '/budget-sankey');
  assert.equal(PRIMARY_PAGES[PRIMARY_PAGES.length - 1].href, '/funds');
  const at = (href: string) => (SECONDARY_PAGES as readonly { href: string }[]).findIndex(page => page.href === href);
  assert.ok(at('/budget-requests') >= 0 && at('/budget-requests') < at('/tax-expenditures'));
  assert.equal(PAGES.find(page => page.href === '/budget-requests')?.prototype, true);
  assert.ok(!PRIMARY_PAGES.some(page => (page.href as string) === '/budget-requests'), '概算要求は主要ナビに出さない');
});

test('無変更の再確認を公開データの更新や最新取得と誤表示しない', () => {
  const source = readFileSync(new URL('../app/budget-requests/view.tsx', import.meta.url), 'utf8');
  assert.match(source, /内容・状態の更新/);
  assert.match(source, /内容・状態が変わらない再確認では更新日時を変更しません/);
  assert.match(source, /記録時の最終試行/);
});

test('絞り込みの選択肢とは独立したアクセシブル名を付ける', () => {
  const source = readFileSync(new URL('../app/budget-requests/view.tsx', import.meta.url), 'utf8');
  const filter = source.slice(source.indexOf('function Select('), source.indexOf('function RecordRow('));
  const select = filter.match(/<select\b[^>]*>/)?.[0];
  assert.ok(select, '共通Selectにselectがある');
  assert.match(select, /\baria-label=\{label\}/, '選択中の値や選択肢をラベルに混ぜない');
});

test('要求額は金額0・事項要求・空欄・抽出失敗を分けて表示する', () => {
  assert.equal(formatRequestAmount({ valueYen: 0, status: 'numeric', raw: '0' }), '0円');
  assert.equal(formatRequestAmount({ valueYen: 120000000, status: 'numeric', raw: '120' }), '120,000,000円');
  assert.equal(formatRequestAmount({ valueYen: null, status: '事項要求', raw: '事項要求' }), '事項要求（金額未定）');
  assert.equal(formatRequestAmount({ valueYen: null, status: 'blank', raw: '' }), '記載なし');
  assert.equal(formatRequestAmount({ valueYen: null, status: 'extraction_failed', raw: '?' }), '抽出できず');
  assert.equal(formatRequestAmount({ valueYen: null, status: 'numeric', raw: '?' }), '抽出できず');
  assert.equal(formatRequestAmount({ valueYen: NaN, status: 'numeric', raw: '?' }), '抽出できず');
});

test('府省庁・資料種別・取得状況を組み合わせ、未抽出の資料も残す', () => {
  const result = filterBudgetRequests(requestDataset(), filters({ ministry: '別省', status: 'fetch_failed', documentType: 'demand_list' }));
  assert.equal(result.records.length, 0);
  assert.deepEqual(result.documents.map(document => document.id), ['doc-fail']);
  assert.equal(filterBudgetRequests(requestDataset(), filters({ status: 'unsupported' })).documents.length, 1);
});

test('事業名・資料名・科目コード検索は全角英数/大小文字を正規化する', () => {
  const data = requestDataset();
  assert.deepEqual(filterBudgetRequests(data, filters({ query: '研究' })).records.map(record => record.id), ['row-test']);
  assert.equal(filterBudgetRequests(data, filters({ query: '概算要求概要' })).records.length, 2);
  assert.equal(filterBudgetRequests(data, filters({ query: 'ａ００１' })).records.length, 2);
  assert.equal(filterBudgetRequests(data, filters({ query: '別省の未取得資料' })).documents.length, 1);
});

test('要求額を読み取れた行だけを出す。0円・事項要求は残し、空欄・抽出失敗は出さない', () => {
  const data = requestDataset();
  assert.deepEqual(filterBudgetRequests(data, filters()).records.map(record => record.id), ['row-test', 'row-test-2']);
  assert.equal(hasRequestAmount({ amounts: { request: { valueYen: null, status: '事項要求', raw: '事項要求' }, demand: blank(), specialInvestment: blank() } }), true);
  assert.equal(hasRequestAmount({ amounts: { request: blank(), demand: { valueYen: 1, status: 'numeric', raw: '1' }, specialInvestment: blank() } }), false, '要望額だけの行は要求額の一覧に出さない');
  // 金額区分のパラメータは受け付けない（要望額・特別投資枠は項目として出さない）
  assert.equal('amountType' in parseBudgetRequestFilters(new URLSearchParams('amount=demand')), false);
});

test('ページングは全体の取得範囲と一致件数を保持し、合計額を捏造しない', () => {
  const data = requestDataset();
  const response = budgetRequestResponse(data, filters({ pageSize: 1, page: 2 }));
  assert.equal(response.records.length, 1);
  assert.equal(response.records[0].id, 'row-test-2');
  assert.equal(response.pagination.matchingRecords, 2);
  assert.equal(response.pagination.matchingDocuments, 3);
  assert.deepEqual(response.coverage, data.coverage);
  assert.equal(response.recordDocuments[0].id, 'doc-test', '別ページの資料も行の取得状況を説明できる');
  assert.equal(response.statusCounts.fetch_failed, 1);
  assert.equal(response.metadata.stage, 'request');
  assert.equal('totalAmount' in response, false);
  assert.equal('score' in response.records[0], false);
  assert.equal(budgetRequestResponse(data, filters({ page: 99 })).records.length, 0);
});

test('失敗後に保持した過去の行は、その資料の失敗状況を一緒に返す', () => {
  const data = requestDataset();
  data.documents[0] = requestDocument({ status: 'fetch_failed', lastAttemptAt: '2026-10-02T00:00:00Z' });
  const response = budgetRequestResponse(data, filters());
  assert.equal(response.recordDocuments[0].status, 'fetch_failed');
  assert.equal(response.records[0].provenance.retrievedAt, '2026-10-01T00:00:00Z');
});

test('対象年度・列挙値・ページ指定を厳密に検証する', () => {
  assert.deepEqual(parseBudgetRequestFilters(new URLSearchParams()), filters());
  assert.equal(parseBudgetRequestFilters(new URLSearchParams('fy=2027&q=%20test%20&limit=100')).query, 'test');
  for (const query of ['fy=2026', 'fy=2027x', 'page=0', 'page=-1', 'page=1.5', 'page=1e2', 'limit=101', 'limit=0', 'status=toString', 'type=__proto__', 'kind=invalid', `q=${'a'.repeat(201)}`]) {
    assert.throws(() => parseBudgetRequestFilters(new URLSearchParams(query)), query);
  }
});

test('出典は安全なURLだけにリンクし、PDFページとセルを明示する', () => {
  assert.equal(requestSourceUrl('https://example.go.jp/test.pdf', 3), 'https://example.go.jp/test.pdf#page=3');
  assert.equal(requestSourceUrl('https://example.go.jp/test.html', 3), 'https://example.go.jp/test.html');
  assert.equal(requestSourceUrl('javascript:alert(1)'), null);
  assert.equal(requestSourceUrl('not a url'), null);
  assert.equal(recordLocation(requestRecord()), 'PDF 3ページ');
  const record = requestRecord(); record.provenance.page = null; record.provenance.cell = 'Sheet1!B4';
  assert.equal(recordLocation(record), 'Sheet1!B4');
});
