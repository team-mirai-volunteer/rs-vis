import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHistory, historyKey, type CurrentKou, type HistoryKou } from '../app/lib/budget-request-history';
import { convertIgomuniDocument } from '../scripts/import-budget-request-igomuni';
import { accountOf, attachRequestKouHistory, buildRequestKouIndex, patternOf, requestKouDetail } from '../app/lib/budget-request-kou';
import { trendRows } from '../client/components/budget-requests/RequestKouTrend';
import { trendGrowth } from '../client/components/budget-requests/RequestKouTable';
import type { BudgetRequestDataset, BudgetRequestDocument } from '../types/budget-requests';

const kou = (account: string, organization: string | null, kouName: string, requestYen: number | null, previousYen: number | null, ministry = '甲省', url = 'https://example.go.jp/a.pdf'): HistoryKou => {
  const row = { account, organization, kouName };
  return { ...row, key: historyKey(row), ministries: [ministry], requestYen, previousYen, url, page: 1 };
};
const current = (row: HistoryKou, id: string): CurrentKou => ({ ...row, id });

test('推移: 同じキーをさかのぼり、組織の印字が無い年度・名称変更・1 年度の欠けをつなぐ', () => {
  const now = [
    current(kou('一般会計', '本省', '振興費', 130, 120), 'a'),
    current(kou('一般会計', '本省', '新しい名前の調査費', 55, 50), 'b'),
    current(kou('一般会計', '本省', '新設費', 10, 0), 'c'),
    current(kou('一般会計', '本省', '欠け年度費', 40, 38), 'd'),
  ];
  const past = [
    { year: 2026, rows: [kou('一般会計', '本省', '振興費', 120, 110), kou('一般会計', '本省', '新い名前の調査費', 50, 45), kou('一般会計', '本省', '欠け年度費', 38, 36)] },
    // 2025: 組織の印字が無い分冊（組織が空）。欠け年度費は載っていない
    { year: 2025, rows: [kou('一般会計', null, '振興費', 110, 100), kou('一般会計', '本省', '新い名前の調査費', 45, 40)] },
    { year: 2024, rows: [kou('一般会計', '本省', '振興費', 100, 90), kou('一般会計', '本省', '欠け年度費', 30, 30)] },
  ];
  const { byKou, stats } = buildHistory(now, past, 2027);
  assert.deepEqual(byKou.a.map(p => [p.fy, p.requestYen]), [[2024, 100], [2025, 110], [2026, 120], [2027, 130]]);
  // 名称変更（編集距離 2 以内・前年度予算額が旧い要求額の ±30%）
  assert.deepEqual(byKou.b.map(p => [p.fy, p.kouName]), [[2025, '新い名前の調査費'], [2026, '新い名前の調査費'], [2027, '新しい名前の調査費']]);
  assert.deepEqual(byKou.c.map(p => p.fy), [2027]);
  // 2025 が欠けても 2024 を同じキーでたどる
  assert.deepEqual(byKou.d.map(p => p.fy), [2024, 2026, 2027]);
  assert.equal(stats.linkedRenames, 1);
  assert.equal(stats.linkedWithoutOrganization, 2); // 2025（組織なし）へ、そこから 2024（組織あり）へ
  assert.equal(stats.acrossGap, 1);
});

test('推移: 同じキーが複数（分冊の持ち分）なら、合計も含めて後の年度の当初予算に近いものを選ぶ', () => {
  const now = [current(kou('一般会計', null, '共通費', 300, 290), 'x')];
  const past = [{ year: 2026, rows: [kou('一般会計', null, '共通費', 100, 90, '甲省', 'https://example.go.jp/1.pdf'), kou('一般会計', null, '共通費', 180, 170, '甲省', 'https://example.go.jp/2.pdf')] }];
  assert.equal(buildHistory(now, past, 2027).byKou.x[0].requestYen, 280);
});

test('会計の補完: 「特別会計」だけの行は資料の会計名、空の行は組織コードから一般会計', () => {
  assert.equal(accountOf({ account: '特別会計', itemCodes: ['01'] }, '令和9年度子ども・子育て支援特別会計'), '子ども・子育て支援特別会計');
  assert.equal(accountOf({ account: null, itemCodes: ['010', '100'] }, null), '一般会計');
  assert.equal(accountOf({ account: null, itemCodes: ['05'] }, null), null);
  assert.equal(accountOf({ account: '年金特別会計', itemCodes: ['05'] }, null), '年金特別会計');
});

test('igomuni の変換: 1 書に複数の勘定、総表の無い分冊でも項を拾う', () => {
  const doc = { id: 'd', requestedFY: 2026, ministry: '乙省', account: '年金特別会計', url: 'https://example.go.jp/n.pdf', hash: 'h', retrievedAt: null, lastAttemptAt: '', validation: [] } as unknown as BudgetRequestDocument;
  const detail = `要求番号,事項,前年度予算額,８年度概算要求額,source_page,source_line_start,source_line_end,row_index,row_type,parse_status
,92 年金特別会計,,,1,1,1,1,CONTEXT,PARSED
,1 基礎年金勘定,"300","330",1,2,2,2,CODE1,PARSED
,010 基礎年金給付費,"300","330",1,3,3,3,CODE3,PARSED
1,01-95 給付に必要な経費,"300","330",1,4,4,4,DETAIL,PARSED
,12345-1234-12-1234 給付費,"300","330",1,5,5,5,CODE_5_4_2_4,PARSED
,2 国民年金勘定,"50","60",2,6,6,6,CODE1,PARSED
,010 保険給付費,"50","60",2,7,7,7,CODE3,PARSED
2,01-95 給付に必要な経費,"50","60",2,8,8,8,DETAIL,PARSED
,12345-1234-12-1234 給付費,"50","60",2,9,9,9,CODE_5_4_2_4,PARSED
`;
  const { records } = convertIgomuniDocument(doc, { cover: '', totalTable: '', detailTable: detail, plainText: '' });
  const data = { requestedFY: 2026, documents: [doc], records } as unknown as BudgetRequestDataset;
  const rows = buildRequestKouIndex(data, null).rows;
  assert.deepEqual(rows.map(row => [row.account, row.organization, row.kouName, row.requestYen]).sort(), [
    ['年金特別会計', '国民年金勘定', '保険給付費', 60000], ['年金特別会計', '基礎年金勘定', '基礎年金給付費', 330000],
  ]);
});

test('推移の付与: 過年度の一覧と当年度の項を読み込み時につなぐ。当初予算は翌年度の要求書の前年度予算額', () => {
  const A = 'https://example.go.jp/a.pdf';
  const doc = { id: 'd', url: A, title: '', ministry: '甲省', account: '一般会計', validation: [] };
  const rec = (id: string, codes: string[], name: string, request: number, previous: number, parentId: string | null) => ({ id, documentId: 'd', ministry: '甲省', department: '本省', account: '一般会計', subaccount: null,
    itemCodes: codes, requestNumber: null, projectName: name, amounts: { request: { valueYen: request, status: 'numeric', raw: '' } }, previousYear: { valueYen: previous, status: 'numeric', raw: '' }, parentId,
    provenance: { url: A, page: 1, validation: [] } });
  const data = { requestedFY: 2027, documents: [doc], records: [rec('o', ['010'], '本省', 130, 120, null), rec('k', ['010', '100'], '振興費', 130, 120, 'o'), rec('j', ['010', '100', '01-95'], '振興に必要な経費', 130, 120, 'k')] } as unknown as BudgetRequestDataset;
  const index = attachRequestKouHistory(buildRequestKouIndex(data, null), { schemaVersion: 2, requestedFY: 2027, years: [2025, 2026], generatedAt: '', source: 's', generalTotals: [], urls: [A],
    past: { 2026: [['一般会計', '本省', '振興費', ['甲省'], 125, 100, 0, 3]], 2025: [] } });
  const [row] = index.rows;
  assert.deepEqual(index.historyYears, [2025, 2026, 2027]);
  assert.deepEqual(row.trend, [null, 125, 130]);
  const history = requestKouDetail(index, row.id)!.history;
  assert.deepEqual(history.map(p => [p.fy, p.requestYen, p.page]), [[2026, 125, 3], [2027, 130, 1]]);
  assert.deepEqual(trendRows(history).map(r => [r.fy, r.budgetYen, r.requestYen]), [[2025, 100, null], [2026, 120, 125], [2027, null, 130]]);
  assert.equal(trendGrowth([null, 100, 130]), 0.30000000000000004);
  assert.equal(trendGrowth([null, null, 130]), null);
});

test('推移: 過年度の 1 行は当年度の 1 つの項にだけ割り当てる（分冊の持ち分・組織の印字の無い過年度）', () => {
  // 当年度: 本省 500 と スポーツ庁 3（同じ項名）。過年度は組織が空の 1 行（480）だけ
  const now = [current(kou('一般会計', '本省', '振興費', 500, 490), 'hq'), current(kou('一般会計', 'スポーツ庁', '振興費', 3, 3), 'sp')];
  const past = [{ year: 2026, rows: [kou('一般会計', null, '振興費', 480, 470)] }];
  const { byKou } = buildHistory(now, past, 2027);
  assert.deepEqual(byKou.hq.map(p => p.fy), [2026, 2027]);
  assert.deepEqual(byKou.sp.map(p => p.fy), [2027], 'スポーツ庁の小さな項が本省の過年度を借りない');
});

test('推移: 府省が重ならない候補は、その府省がその年度に 1 行も無いときだけ', () => {
  const now = [current(kou('東日本大震災復興特別会計', null, '機構関連事業費', 50, 40, '乙省'), 'share'), current(kou('一般会計', '衆議院', '衆議院施設費', 10, 9, '衆議院'), 'diet')];
  const past = [{ year: 2026, rows: [kou('東日本大震災復興特別会計', null, '機構関連事業費', 300, 200, '丙庁'), kou('一般会計', '本省', '別の費', 1, 1, '乙省'), kou('一般会計', '衆議院', '衆議院施設費', 9, 8, '国会')] }];
  const { byKou } = buildHistory(now, past, 2027);
  assert.deepEqual(byKou.share.map(p => p.fy), [2027], '乙省はその年度にいるので、丙庁の合計とはつながない');
  assert.deepEqual(byKou.diet.map(p => p.fy), [2026, 2027], '「衆議院」がその年度に無い（国会と呼ぶ）ので、つなぐ');
});

test('新規は前年度予算額が 0 のときだけ。読めない（null）ときは継続扱い', () => {
  assert.equal(patternOf(100, 0, false), 'new');
  assert.equal(patternOf(100, null, false), 'continuing');
  assert.equal(patternOf(0, 100, false), 'ended');
});

test('項の id は額を含めない（額が変わっても共有した URL が切れない）', () => {
  const A = 'https://example.go.jp/a.pdf';
  const doc = { id: 'd', url: A, title: '', ministry: '甲省', account: '一般会計', validation: [] };
  const make = (request: number) => {
    const rec = (id: string, codes: string[], name: string, parentId: string | null) => ({ id, documentId: 'd', ministry: '甲省', department: '本省', account: '一般会計', subaccount: null,
      itemCodes: codes, requestNumber: null, projectName: name, amounts: { request: { valueYen: request, status: 'numeric', raw: '' } }, previousYear: { valueYen: 100, status: 'numeric', raw: '' }, parentId,
      provenance: { url: A, page: 1, validation: [] } });
    return { requestedFY: 2027, documents: [doc], records: [rec('o', ['010'], '本省', null), rec('k', ['010', '100'], '振興費', 'o'), rec('j', ['010', '100', '01-95'], '経費', 'k')] } as unknown as BudgetRequestDataset;
  };
  assert.equal(buildRequestKouIndex(make(130), null).rows[0].id, buildRequestKouIndex(make(131), null).rows[0].id);
});
