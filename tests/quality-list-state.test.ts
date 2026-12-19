import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BUDGET_SORT, readQualityList, writeQualityList } from '../client/lib/quality-list-state';

test('評価一覧の条件、テーマと通常の並び、ページを同じURLから復元する', () => {
  const params = new URLSearchParams('fiscalYear=2024&topic=decarbonization&term=renewable');
  const state = readQualityList(params, false);
  state.searchQuery = 'ＧＸ ＆ 太陽光+実証';
  state.includeDetails = true;
  state.selectedRecommendation = ['継続', '要改善'];
  state.selectedAction = ['情報開示'];
  state.selectedCategory = 'road';
  state.scoreRange = '100-100';
  state.distMetric = 'axisPurpose';
  state.amountFilter = 'budgetBlank';
  state.rangeInputs = {
    budgetAmount: { min: '1億', max: '' }, execAmount: { min: '0', max: '150万円' },
    yearsRunning: { min: '2', max: '10' }, evidenceScore: { min: '', max: '3' },
  };
  state.listSort = { field: 'name', dir: 'desc' };
  state.topicSort = { field: 'pid', dir: 'asc' };
  state.page = 3;
  writeQualityList(params, state, false, true);
  assert.deepEqual(readQualityList(new URLSearchParams(params.toString()), false), state);
  assert.equal(params.get('term'), 'renewable');
  writeQualityList(params, state, false, false);
  assert.deepEqual(readQualityList(params, false).topicSort, BUDGET_SORT);
  assert.deepEqual(readQualityList(params, false).listSort, state.listSort);
});

test('旧pidの検索は変更時だけqへ移し、条件を消しても詳細と年度は壊さない', () => {
  const params = new URLSearchParams('fiscalYear=2024&pid=1158&detail=1158');
  const state = readQualityList(params, false);
  assert.equal(state.searchQuery, '1158');
  writeQualityList(params, state, false, false);
  assert.equal(params.toString(), 'fiscalYear=2024&pid=1158&detail=1158');
  writeQualityList(params, { ...state, searchQuery: '年金' }, false, false);
  assert.equal(params.has('pid'), false);
  assert.equal(params.get('q'), '年金');
  writeQualityList(params, { ...state, searchQuery: '' }, false, false);
  assert.equal(params.toString(), 'fiscalYear=2024&detail=1158');
});

test('要求年度は実績の執行範囲・記載状況を読み書きせず、実績は要求額の条件を持たない', () => {
  const p = new URLSearchParams('execAmountMin=0&execAmountMax=100&amount=executionBlank&budgetAmountMin=0');
  const actual = readQualityList(p, false);
  assert.equal(readQualityList(p, true).rangeInputs.execAmount, undefined);
  assert.equal(readQualityList(p, true).amountFilter, 'all');
  writeQualityList(p, actual, true, false);
  assert.equal(p.toString(), 'budgetAmountMin=0');
  p.set('amount', 'requestBlank');
  assert.equal(readQualityList(p, false).amountFilter, 'all');
  assert.equal(readQualityList(p, true).amountFilter, 'requestBlank');
});

test('不正な選択肢や重複した値を除き、未指定時の順序を維持する', () => {
  const p = new URLSearchParams('action=constructor&category=__proto__&amount=typo&metric=other&sort=other&band=99&topicSort=other');
  for (const page of ['-1', '0', '0.5', '9007199254740992', 'NaN']) {
    p.set('page', page);
    assert.deepEqual(readQualityList(p, false), readQualityList(new URLSearchParams(), false));
  }
  for (const value of ['未登録', '要改善', '要改善']) p.append('recommendation', value);
  assert.deepEqual(readQualityList(p, false).selectedRecommendation, ['要改善']);
});
