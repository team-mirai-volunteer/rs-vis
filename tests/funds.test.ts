import test from 'node:test';
import assert from 'node:assert/strict';
import { fundSearchEntries, fundSignals, fundTotalsForYear, fundYearAt, fundsHeldBy, fundsOfProject, matchFundSearch, searchSnippet, spendingYears } from '../app/lib/funds';
import { shapeFundSearch } from '../app/lib/ai/tool-shaping-extra';
import type { Fund, FundYear } from '../types/funds';

const year = (over: Partial<FundYear>): FundYear => ({ sheetYear: 2026, balance: 1000, nationalBalance: null, granted: null, income: null, expense: 100,
  businessExpense: null, adminExpense: null, adminRate: null, returned: null, divergence: null, ownership: null, projectId: 'x', ...over });
const fund = (over: Partial<Fund>, y: Partial<FundYear> = {}): Fund => ({ key: 'k', name: '基金', sheetTitle: null, branchNumber: null, ministry: 'A省', owner: '株式会社テスト', ownerForm: null,
  sheetNumber: 1, operationForms: [], businessForms: [], createdYear: 2020, endDate: '2030-03-31', newApplicationEndDate: '2029-03-31', necessity: null,
  ownershipBasis: null, inspection: { noRecentResult: false, ceasedOperations: false, lostPurpose: false, ownershipFarAboveOne: false, unlikelyToBeUsed: false },
  inspectionNote: null, overviewUrl: null, compositions: [], relatedPids: ['12'], relatedProjects: [], years: [year(y)], ...over });

test('年度の集計では項目ごとに0円と未記載を区別し、他年度・出資状況表を除く', () => {
  const list = [
    fund({ years: [year({ sheetYear: 2025, returned: 30 }), year({ balance: null, returned: 0 })] }),
    fund({}, { sheetType: 'investment', returned: 60 }),
    fund({}, { balance: null, expense: null }),
  ];
  assert.deepEqual(fundTotalsForYear(list, 2026), { sheetYear: 2026, count: 2, balance: null, expense: 100, returned: 0 });
  assert.deepEqual(fundTotalsForYear(list, 2025), { sheetYear: 2025, count: 1, balance: 1000, expense: 100, returned: 30 });
  assert.deepEqual(fundTotalsForYear(list, 2024), { sheetYear: 2024, count: 0, balance: null, expense: null, returned: null });
});

test('残高が支出の何年分かと、10年分以上の判定', () => {
  assert.equal(spendingYears(year({})), 10);
  assert.deepEqual(fundSignals(fund({})), ['tenYears']);
  assert.equal(spendingYears(year({ expense: 0 })), null);
  assert.deepEqual(fundSignals(fund({}, { expense: 0 })), ['noSpending']);
  assert.deepEqual(fundSignals(fund({}, { expense: null })), ['noSpendingRecord'], '支出額の記載なしはゼロと区別する');
});

test('新規受付・終了予定の後の残高は、残高の時点（シート年度の4月1日）で判定する', () => {
  const s = fundSignals(fund({ newApplicationEndDate: '2025-03-31', endDate: '2026-03-31' }, { expense: 500 }));
  assert.ok(s.includes('newApplicationClosed') && s.includes('pastEnd'));
  assert.deepEqual(fundSignals(fund({ newApplicationEndDate: '2025-03-31' }, { balance: 0, expense: 500 })), []);
});

test('国庫返納・保有割合1超・点検の該当', () => {
  const s = fundSignals(fund({ inspection: { noRecentResult: true, ceasedOperations: false, lostPurpose: false, ownershipFarAboveOne: false, unlikelyToBeUsed: false } },
    { expense: 500, returned: 5, ownership: 1.2 }));
  assert.deepEqual(s, ['returned', 'ownershipOverOne', 'inspection']);
});

test('保有法人名・事業IDで基金を引く', () => {
  const funds = [fund({ key: 'a' }), fund({ key: 'b', owner: '別法人', relatedPids: [] })];
  assert.deepEqual(fundsHeldBy(funds, ['株式会社 テスト']).map(f => f.key), ['a']);
  assert.deepEqual(fundsOfProject(funds, '12').map(f => f.key), ['a']);
});

test('年度を指定した値は、その年版が無ければそれ以前で最後に載った年版', () => {
  const f = fund({}, {});
  f.years = [year({ sheetYear: 2024, balance: 1 }), year({ sheetYear: 2025, balance: 2 })];
  assert.equal(fundYearAt(f, 2026)?.balance, 2);
  assert.equal(fundYearAt(f, 2024)?.balance, 1);
  assert.equal(fundYearAt(f, 2023), null);
  assert.deepEqual(fundSignals(f, f.years[0]), [], '過去の年版の値で判定できる');
});

test('検索は通称・必要性の記載にも当たり、当たった欄を返す', () => {
  const cj = fund({ name: '株式会社海外需要開拓支援機構', owner: '株式会社海外需要開拓支援機構' });
  assert.equal(matchFundSearch(fundSearchEntries(cj), 'クールジャパン')?.field, '通称');
  assert.equal(matchFundSearch(fundSearchEntries(cj), 'ｸｰﾙｼﾞｬﾊﾟﾝ')?.field, '通称', '半角カナも同じ');
  const g = fund({ necessity: '半導体の 研究開発を複数年度で行うため' });
  assert.equal(matchFundSearch(fundSearchEntries(g), '研究開発')?.field, '基金で行う必要性');
  assert.equal(matchFundSearch(fundSearchEntries(g), '基金 研究開発')?.field, '基金で行う必要性', '空白区切りは AND、ヒントは後ろの欄');
  assert.equal(matchFundSearch(fundSearchEntries(g), '基金 宇宙'), null);
  assert.equal(matchFundSearch(fundSearchEntries(g), '  '), null);
  assert.match(searchSnippet('半導体の 研究開発を複数年度で行うため', '研究開発', 3, 3), /研究開発/);
  assert.equal(shapeFundSearch([cj, g], 'クールジャパン', null).totalHits, 1, 'AI の基金検索も同じ');
});
