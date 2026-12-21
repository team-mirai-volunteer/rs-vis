import { POLICY_CATEGORY_LABELS, RECOMMENDATION_ORDER, IMPROVEMENT_ACTION_ORDER } from '@/app/lib/policy-evaluation';
import { AMOUNT_FILTERS, type AmountFilter } from '@/app/lib/quality-amounts';
import type { RangeInputs } from '@/app/lib/quality-filter-range';
import type { SortField, SortDir } from '@/client/components/quality/score-meta';

const scores = ['overallScore', 'designClarityScore', 'evidenceScore', 'executionTransparency', 'proportionalityScore', 'necessityScore'] as const;
const metrics = [...scores, 'axisIdentify', 'axisPurpose', 'axisBudget'] as const;
const rangeKeys = [...scores, 'budgetAmount', 'execAmount', 'spendTotal', 'spendNetTotal', 'yearsRunning'] as const;
const sorts = [...rangeKeys, 'pid', 'name', 'recommendation', 'improvementAction', 'redelegationDepth', 'rowCount'] as const;
const bands = ['all', '0-9', '10-19', '20-29', '30-39', '40-49', '50-59', '60-69', '70-79', '80-89', '90-99', '100-100'] as const;
export type ScoreRange = typeof bands[number];
export type DistMetric = typeof metrics[number];
export type QualitySort = { field: SortField; dir: SortDir };
export const BUDGET_SORT: QualitySort = { field: 'budgetAmount', dir: 'desc' };
const LIST_SORT: QualitySort = { field: 'spendNetTotal', dir: 'desc' };

export type QualityListState = {
  searchQuery: string;
  includeDetails: boolean;
  selectedRecommendation: string[];
  selectedAction: string[];
  selectedCategory: string;
  scoreRange: ScoreRange;
  distMetric: DistMetric;
  rangeInputs: Partial<Record<typeof rangeKeys[number], RangeInputs>>;
  amountFilter: AmountFilter;
  listSort: QualitySort;
  topicSort: QualitySort;
  page: number;
};

function readSort(p: URLSearchParams, key: string, fallback: QualitySort): QualitySort {
  const field = sorts.find(v => v === p.get(key));
  return field ? { field, dir: p.get(key + 'Dir') === 'asc' ? 'asc' : 'desc' } : fallback;
}

export function readQualityList(p: URLSearchParams, request: boolean): QualityListState {
  const rangeInputs: QualityListState['rangeInputs'] = {};
  for (const key of rangeKeys) {
    if (key === 'execAmount' && request) continue;
    const min = p.get(key + 'Min')?.slice(0, 64) ?? '';
    const max = p.get(key + 'Max')?.slice(0, 64) ?? '';
    if (min || max) rangeInputs[key] = { min, max };
  }
  const category = p.get('category') ?? '';
  const page = Number(p.get('page'));
  const choices = (key: string, labels: Record<string, number>) =>
    [...new Set(p.getAll(key).filter(value => Object.hasOwn(labels, value)))];
  const searchQuery = (p.get('q') ?? p.get('pid') ?? '').slice(0, 200);
  return {
    searchQuery,
    includeDetails: !!searchQuery.trim() && p.get('scope') === 'details',
    selectedRecommendation: choices('recommendation', RECOMMENDATION_ORDER),
    selectedAction: choices('action', IMPROVEMENT_ACTION_ORDER),
    selectedCategory: Object.hasOwn(POLICY_CATEGORY_LABELS, category) ? category : '',
    scoreRange: bands.find(v => v === p.get('band')) ?? 'all',
    distMetric: metrics.find(v => v === p.get('metric')) ?? 'overallScore',
    rangeInputs,
    amountFilter: (Object.keys(AMOUNT_FILTERS) as AmountFilter[]).find(k =>
      k === p.get('amount') && (k === 'requestBlank') === request) ?? 'all',
    listSort: readSort(p, 'sort', LIST_SORT),
    topicSort: readSort(p, 'topicSort', BUDGET_SORT),
    page: Number.isSafeInteger(page) && page > 0 ? page : 1,
  };
}

/** 詳細の共有リンクには加えず、一覧の履歴にだけ条件を残す。 */
export function writeQualityList(p: URLSearchParams, state: QualityListState, request: boolean, topic: boolean) {
  function put(key: string, value?: string) {
    if (value) p.set(key, value);
    else p.delete(key);
  }
  function sort(key: string, current: QualitySort, fallback: QualitySort) {
    const changed = current.field !== fallback.field || current.dir !== fallback.dir;
    put(key, changed ? current.field : '');
    put(key + 'Dir', changed && current.dir === 'asc' ? 'asc' : '');
  }
  // 旧 pid= の URL は検索欄が変更された時点で q= に切り替える。
  if (state.searchQuery !== p.get('pid')) p.delete('pid');
  put('q', p.has('pid') ? '' : state.searchQuery);
  put('scope', state.searchQuery.trim() && state.includeDetails ? 'details' : '');
  put('category', state.selectedCategory);
  put('band', state.scoreRange !== 'all' ? state.scoreRange : '');
  put('metric', state.distMetric !== 'overallScore' ? state.distMetric : '');
  put('amount', state.amountFilter !== 'all' && (state.amountFilter === 'requestBlank') === request ? state.amountFilter : '');
  for (const [key, values] of [['recommendation', state.selectedRecommendation], ['action', state.selectedAction]] as const) {
    p.delete(key);
    for (const value of values) p.append(key, value);
  }
  for (const key of rangeKeys) {
    const input = request && key === 'execAmount' ? undefined : state.rangeInputs[key];
    put(key + 'Min', input?.min);
    put(key + 'Max', input?.max);
  }
  sort('sort', state.listSort, LIST_SORT);
  sort('topicSort', topic ? state.topicSort : BUDGET_SORT, BUDGET_SORT);
  put('page', state.page > 1 ? String(state.page) : '');
}
