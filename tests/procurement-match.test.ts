import test from 'node:test';
import assert from 'node:assert/strict';
import { bigrams, matchContract, titleYear, type MatchableAward } from '../app/lib/procurement-match';
import { collapseColumns } from '../app/lib/unified-budget/transform';
import type { UnifiedViewGraph, UnifiedViewNode } from '../types/unified-budget-view';

const award = (id: string, year: number, yen: number, name = '庁舎清掃業務'): MatchableAward => ({ id, year, yen, grams: bigrams(name) });
const contract = (amount: number, overview = '庁舎清掃業務') => ({ amount, grams: bigrams(overview) });

test('税込額が 1 円単位で一致すれば一致', () => {
  const m = matchContract(contract(1_100_000), [award('a', 2025, 1_000_000)], 2025);
  assert.deepEqual(m, { tier: 'exact', rule: 'tax', awards: [{ id: 'a', amount: 1_100_000 }] });
});

test('落札決定が執行年度の前年度でも一致を探す。2 年前は一致にしない', () => {
  assert.equal(matchContract(contract(1_100_000), [award('a', 2024, 1_000_000)], 2025)?.tier, 'exact');
  // 2 年前は一致の対象外。件名が似ていても金額が同じ（RS が小さくない）なので推定にもならない
  assert.equal(matchContract(contract(1_100_000), [award('a', 2023, 1_000_000)], 2025), null);
});

test('税込で 0.1% 以内は一致（端数処理の差）', () => {
  const m = matchContract(contract(1_100_500, '全く別の件名'), [award('a', 2025, 1_000_000)], 2025);
  assert.equal(m?.rule, 'tax-near');
});

test('2〜3 件の落札の税込の合計が一致すれば、落札ごとの税込額に分ける', () => {
  const m = matchContract(contract(3_300_000, '別件'), [award('a', 2025, 1_000_000), award('b', 2025, 2_000_000), award('c', 2025, 5_000_000)], 2025);
  assert.equal(m?.rule, 'sum');
  assert.deepEqual(m?.awards, [{ id: 'a', amount: 1_100_000 }, { id: 'b', amount: 2_200_000 }]);
});

test('件名が似ていて RS が小さい（複数年契約の当年度払い）は推定。3 年前まで', () => {
  const m = matchContract(contract(500_000, '庁舎清掃業務'), [award('a', 2022, 3_000_000, '04-0049-0001　令和４年度 庁舎清掃業務')], 2025);
  assert.deepEqual(m, { tier: 'estimated', rule: 'name-partial', awards: [{ id: 'a', amount: 500_000 }] });
  assert.equal(matchContract(contract(500_000), [award('a', 2021, 3_000_000)], 2025), null);
});

test('件名の頭の年度が両方にあって違えば、毎年の同名契約の別年度分なので推定にしない', () => {
  const withYear = (s: string) => ({ grams: bigrams(s), titleYear: titleYear(s) });
  const c = { amount: 500_000, ...withYear('令和７年度庁舎清掃業務') };
  assert.equal(titleYear('08-0049-0002　令和８年度庁舎清掃業務'), 2026);
  assert.equal(matchContract(c, [{ id: 'a', year: 2025, yen: 3_000_000, ...withYear('08-0049-0002　令和８年度庁舎清掃業務') }], 2025), null);
  assert.equal(matchContract(c, [{ id: 'a', year: 2025, yen: 3_000_000, ...withYear('令和７年度 庁舎清掃業務') }], 2025)?.tier, 'estimated');
});

test('件名が似ていても RS の方が大きければ推定にしない。件名が違えば推定にしない', () => {
  assert.equal(matchContract(contract(5_000_000), [award('a', 2025, 3_000_000)], 2025), null);
  assert.equal(matchContract(contract(500_000, 'システム運用保守'), [award('a', 2025, 3_000_000)], 2025), null);
});

const node = (id: string, column: UnifiedViewNode['details']['column'], value: number): UnifiedViewNode => ({ id, name: id, value, type: column, details: { column } });

test('支出先の列を畳んでも、落札へは照合できた分だけが流れる（支出先の流入を落札へ膨らませない）', () => {
  const view: UnifiedViewGraph = {
    nodes: [node('ps-1', 'program-spending', 100), node('r-1', 'recipient', 100), node('aw-1', 'award', 30)],
    links: [
      { source: 'ps-1', target: 'r-1', value: 100 },
      { source: 'r-1', target: 'aw-1', value: 30, inferred: 'procurement' },
    ],
  };
  const collapsed = collapseColumns(view, ['program-spending', 'award']);
  const link = collapsed.links.find(l => l.source === 'ps-1' && l.target === 'aw-1');
  assert.equal(link?.value, 30);
  assert.equal(link?.inferred, 'procurement');
});
